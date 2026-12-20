/**
 * Order Update Route
 * - PATCH /:id - Update shift and/or canteen of an ORDERED order before cutoff
 */

import { Prisma } from '@prisma/client';
import {
    Router,
    Response,
    prisma,
    AuthRequest,
    authMiddleware,
    blockVendorMiddleware,
    blacklistMiddleware,
    sseManager,
    getNow,
    isDateOrderableWeekly,
    isPastCutoffForDate,
    getCachedSettings,
    getRequestContext,
    ErrorMessages,
} from './shared';
import { createAuditLog } from '../../services/audit.service';
import { toOrderDateKey } from '../../utils/orderDate';
import { parseDateToCateringTime } from '../../services/time.service';
import { attachMenusToOrders } from '../../utils/weeklyMenu';

const router = Router();

router.patch('/:id', authMiddleware, blockVendorMiddleware, blacklistMiddleware, async (req: AuthRequest, res: Response) => {
    const context = getRequestContext(req);

    try {
        const { shiftId, canteenId } = req.body as { shiftId?: string; canteenId?: string | null };

        if (!shiftId && canteenId === undefined) {
            return res.status(400).json({ error: 'Pilih shift atau kantin baru untuk diperbarui' });
        }

        const order = await prisma.order.findUnique({
            where: { id: req.params.id },
            include: { shift: true, canteen: true },
        });

        if (!order) {
            return res.status(404).json({ error: ErrorMessages.ORDER_NOT_FOUND });
        }

        if (order.userId !== req.user?.id && req.user?.role !== 'ADMIN') {
            return res.status(403).json({ error: ErrorMessages.FORBIDDEN });
        }

        if (order.status !== 'ORDERED') {
            return res.status(400).json({ error: 'Hanya pesanan berstatus Menunggu yang dapat diubah' });
        }

        const targetShiftId = shiftId || order.shiftId;
        const targetCanteenId = canteenId !== undefined ? (canteenId || null) : order.canteenId;

        if (targetShiftId === order.shiftId && targetCanteenId === order.canteenId) {
            const [orderWithMenu] = await attachMenusToOrders([order]);
            return res.json({ message: 'Tidak ada perubahan', order: orderWithMenu });
        }

        const [targetShift, ownerUser, settings] = await Promise.all([
            prisma.shift.findUnique({ where: { id: targetShiftId } }),
            prisma.user.findUnique({
                where: { id: order.userId },
                include: {
                    departmentRef: {
                        include: { allowedShifts: { select: { shiftId: true } } },
                    },
                },
            }),
            getCachedSettings(),
        ]);

        if (!targetShift || !targetShift.isActive) {
            return res.status(400).json({ error: 'Shift yang dipilih tidak tersedia' });
        }

        // Verify shift is allowed for user's department (if department restricts shifts)
        if (
            ownerUser?.departmentRef?.allowedShifts &&
            ownerUser.departmentRef.allowedShifts.length > 0 &&
            !ownerUser.departmentRef.allowedShifts.some((as) => as.shiftId === targetShiftId)
        ) {
            return res.status(403).json({ error: 'Shift ini tidak tersedia untuk departemen Anda' });
        }

        // Verify preferred canteen lock
        if (ownerUser?.preferredCanteenId && targetCanteenId && targetCanteenId !== ownerUser.preferredCanteenId) {
            return res.status(403).json({ error: 'Kantin terkunci sesuai lokasi kerja Anda' });
        }

        // Check cutoff for both current shift and new shift
        const cutoffMode = settings?.cutoffMode || 'per-shift';
        const cutoffDays = settings?.cutoffDays || 0;
        const cutoffHours = settings?.cutoffHours || 6;

        if (cutoffMode === 'weekly') {
            const weeklyCheck = isDateOrderableWeekly(order.orderDate, {
                weeklyCutoffDay: settings?.weeklyCutoffDay || 5,
                weeklyCutoffHour: settings?.weeklyCutoffHour || 17,
                weeklyCutoffMinute: settings?.weeklyCutoffMinute || 0,
                orderableDays: settings?.orderableDays || '1,2,3,4,5,6',
                maxWeeksAhead: settings?.maxWeeksAhead || 1,
            });
            if (!weeklyCheck.canOrder) {
                return res.status(400).json({
                    error: weeklyCheck.reason || 'Batas waktu ubah pesanan (cut-off mingguan) sudah lewat',
                });
            }
        } else {
            const oldCutoff = isPastCutoffForDate(order.orderDate, order.shift.startTime, cutoffDays, cutoffHours);
            if (oldCutoff.isPast) {
                return res.status(400).json({
                    error: `Batas waktu ubah pesanan untuk ${order.shift.name} sudah lewat`,
                });
            }
            const newCutoff = isPastCutoffForDate(order.orderDate, targetShift.startTime, cutoffDays, cutoffHours);
            if (newCutoff.isPast) {
                return res.status(400).json({
                    error: `Batas waktu pesan untuk ${targetShift.name} sudah lewat`,
                });
            }
        }

        // Block editing if order is today and either old or new shift has started
        const now = getNow();
        const orderDateKey = toOrderDateKey(order.orderDate);
        const orderDateObj = parseDateToCateringTime(orderDateKey);
        const todayNormalized = parseDateToCateringTime(toOrderDateKey(now));
        if (orderDateObj.getTime() < todayNormalized.getTime()) {
            return res.status(400).json({ error: 'Pesanan pada tanggal lampau tidak dapat diubah' });
        }
        if (orderDateObj.getTime() === todayNormalized.getTime()) {
            const [oldH, oldM] = order.shift.startTime.split(':').map(Number);
            const oldStart = new Date(now);
            oldStart.setHours(oldH, oldM, 0, 0);
            if (now.getTime() >= oldStart.getTime()) {
                return res.status(400).json({ error: `Shift ${order.shift.name} sudah berjalan` });
            }
        }

        // Check holiday for target shift
        const holidayStart = new Date(orderDateObj);
        holidayStart.setHours(0, 0, 0, 0);
        const holidayEnd = new Date(orderDateObj);
        holidayEnd.setHours(23, 59, 59, 999);
        const holiday = await prisma.holiday.findFirst({
            where: {
                date: { gte: holidayStart, lte: holidayEnd },
                isActive: true,
                OR: [{ shiftId: null }, { shiftId: targetShiftId }],
            },
        });
        if (holiday) {
            return res.status(400).json({ error: `Tidak dapat pindah ke shift ini karena libur: ${holiday.name}` });
        }

        // Validate canteen availability & capacity in a SERIALIZABLE transaction
        const updatedOrder = await prisma.$transaction(
            async (tx) => {
                if (targetCanteenId) {
                    const canteen = await tx.canteen.findUnique({
                        where: { id: targetCanteenId },
                        include: { canteenShifts: { where: { isActive: true } } },
                    });
                    if (!canteen || !canteen.isActive) {
                        throw Object.assign(new Error('Kantin yang dipilih tidak tersedia'), { statusCode: 400 });
                    }
                    if (
                        canteen.canteenShifts.length > 0 &&
                        !canteen.canteenShifts.some((cs) => cs.shiftId === targetShiftId)
                    ) {
                        throw Object.assign(new Error(`Kantin ${canteen.name} tidak melayani shift ${targetShift.name}`), { statusCode: 400 });
                    }

                    const shiftCfg = canteen.canteenShifts.find((cs) => cs.shiftId === targetShiftId);
                    const cap = shiftCfg?.capacity ?? canteen.capacity;
                    if (cap && cap > 0) {
                        const nextDay = new Date(orderDateObj);
                        nextDay.setDate(nextDay.getDate() + 1);
                        const currentCount = await tx.order.count({
                            where: {
                                id: { not: order.id },
                                canteenId: targetCanteenId,
                                shiftId: targetShiftId,
                                orderDate: { gte: orderDateObj, lt: nextDay },
                                status: { not: 'CANCELLED' },
                            },
                        });
                        if (currentCount >= cap) {
                            throw Object.assign(new Error(`Kuota kantin ${canteen.name} untuk shift ${targetShift.name} sudah penuh`), { statusCode: 409 });
                        }
                    }
                }

                const resUpdate = await tx.order.updateMany({
                    where: { id: order.id, status: 'ORDERED' },
                    data: {
                        shiftId: targetShiftId,
                        canteenId: targetCanteenId,
                        mealPrice: targetShift.mealPrice,
                    },
                });
                if (resUpdate.count === 0) {
                    throw Object.assign(new Error('Pesanan sudah diproses dan tidak dapat diubah'), { statusCode: 409 });
                }

                return tx.order.findUniqueOrThrow({
                    where: { id: order.id },
                    include: {
                        shift: true,
                        canteen: { select: { id: true, name: true, location: true } },
                    },
                });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );

        await createAuditLog(
            req.user || null,
            {
                action: 'UPDATE',
                entity: 'Order',
                entityId: updatedOrder.id,
                entityName: `${updatedOrder.shift.name} (${toOrderDateKey(updatedOrder.orderDate)})`,
                oldValue: { shiftId: order.shiftId, canteenId: order.canteenId },
                newValue: { shiftId: updatedOrder.shiftId, canteenId: updatedOrder.canteenId },
                description: `Mengubah pesanan ke shift ${updatedOrder.shift.name}`,
            },
            context
        );

        sseManager.broadcast('order:updated', {
            order: updatedOrder,
            timestamp: getNow().toISOString(),
        });

        const [orderWithMenu] = await attachMenusToOrders([updatedOrder]);
        res.json({ message: 'Pesanan berhasil diperbarui', order: orderWithMenu });
    } catch (error: unknown) {
        const err = error as { statusCode?: number; message?: string };
        if (err.statusCode) {
            return res.status(err.statusCode).json({ error: err.message });
        }
        console.error('Update order error:', error);
        res.status(500).json({ error: 'Gagal mengubah pesanan' });
    }
});

// Rate meal menu for a picked-up order (1..5 stars + optional comment)
router.post('/:id/rating', authMiddleware, blockVendorMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const { rating, comment, menuItemId } = req.body as {
            rating?: number;
            comment?: string;
            menuItemId?: string;
        };

        const parsedRating = Number(rating);
        if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
            return res.status(400).json({ error: 'Rating harus berupa angka bulat antara 1 sampai 5' });
        }

        const order = await prisma.order.findUnique({
            where: { id: req.params.id },
            include: { shift: true },
        });

        if (!order) {
            return res.status(404).json({ error: ErrorMessages.ORDER_NOT_FOUND });
        }

        if (order.userId !== req.user?.id) {
            return res.status(403).json({ error: ErrorMessages.FORBIDDEN });
        }

        if (order.status !== 'PICKED_UP') {
            return res.status(400).json({ error: 'Rating hanya dapat diberikan untuk pesanan yang sudah diambil' });
        }

        let resolvedMenuItemId = menuItemId;
        if (!resolvedMenuItemId) {
            const [orderWithMenu] = await attachMenusToOrders([order]);
            resolvedMenuItemId = orderWithMenu?.menu?.menuItem?.id;
        }

        if (!resolvedMenuItemId) {
            return res.status(400).json({ error: 'Menu belum dijadwalkan untuk pesanan ini' });
        }

        const trimmedComment = typeof comment === 'string' && comment.trim().length > 0
            ? comment.trim().slice(0, 500)
            : null;

        const saved = await prisma.menuRating.upsert({
            where: { orderId: order.id },
            create: {
                orderId: order.id,
                userId: order.userId,
                menuItemId: resolvedMenuItemId,
                rating: parsedRating,
                comment: trimmedComment,
            },
            update: {
                rating: parsedRating,
                comment: trimmedComment,
                menuItemId: resolvedMenuItemId,
            },
        });

        res.json({ message: 'Rating berhasil disimpan', rating: saved });
    } catch (error) {
        console.error('Rate order menu error:', error);
        res.status(500).json({ error: 'Gagal menyimpan rating menu' });
    }
});

export default router;
