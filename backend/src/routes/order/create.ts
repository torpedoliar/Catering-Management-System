/**
 * Single Order Creation Route
 * - POST / - Create a single order with validation
 */

import {
    Router,
    Response,
    prisma,
    QRCode,
    uuidv4,
    AuthRequest,
    authMiddleware,
    blacklistMiddleware,
    blockVendorMiddleware,
    sseManager,
    getNow,
    getToday,
    logOrder,
    getRequestContext,
    ErrorMessages,
    validate,
    createOrderSchema,
    apiRateLimitMiddleware,
    cutoffMiddleware,
    getAllowedShiftIdsForUser,
    parseDateToCateringTime,
} from './shared';
import { parseOrderDate, toOrderDateKey } from '../../utils/orderDate';
import { getCachedSettings } from '../../services/cache.service';
import { createOrderWithCapacityCheck, runSerializable } from '../../services/order.service';

const router = Router();

// Create order (with blacklist validation, rate limiting, cutoff validated per selected date inside)
router.post('/', authMiddleware, blockVendorMiddleware, blacklistMiddleware, apiRateLimitMiddleware('default'), validate(createOrderSchema), cutoffMiddleware, async (req: AuthRequest, res: Response) => {
    const context = getRequestContext(req);

    try {
        const { shiftId, orderDate: orderDateParam, canteenId } = req.body;
        const userId = req.user?.id;

        if (!userId || !shiftId) {
            return res.status(400).json({ error: ErrorMessages.MISSING_REQUIRED_FIELDS });
        }

        // Parse and validate orderDate (Fake UTC midnight)
        let orderDate: Date;
        if (orderDateParam) {
            const parsed = parseOrderDate(orderDateParam);
            if (!parsed) {
                return res.status(400).json({ error: ErrorMessages.INVALID_ORDER_DATE });
            }
            orderDate = parsed;
        } else {
            orderDate = getToday();
        }

        // Check if date is in the past
        const today = getToday();
        if (orderDate < today) {
            return res.status(400).json({ error: ErrorMessages.PAST_DATE });
        }

        // Get settings to check cutoff mode and limits
        const settings = await getCachedSettings();
        const cutoffMode = settings?.cutoffMode || 'per-shift';
        const maxOrderDaysAhead = settings?.maxOrderDaysAhead || 7;

        if (cutoffMode !== 'weekly') {
            const maxDate = new Date(today);
            maxDate.setDate(maxDate.getDate() + maxOrderDaysAhead);
            if (orderDate > maxDate) {
                return res.status(400).json({ error: `Maksimal pemesanan ${maxOrderDaysAhead} hari ke depan` });
            }
        }

        const allowedShiftIds = await getAllowedShiftIdsForUser(userId);
        if (allowedShiftIds && !allowedShiftIds.has(shiftId)) {
            return res.status(403).json({ error: 'Shift ini tidak tersedia untuk departemen Anda' });
        }

        // Check if user already has an order for this date
        // Use +/- 24h window + toOrderDateKey matching to be completely immune to timezone shifts
        const targetDateKey = orderDateParam || toOrderDateKey(orderDate);
        const windowStart = new Date(orderDate.getTime() - 24 * 3600 * 1000);
        const windowEnd = new Date(orderDate.getTime() + 48 * 3600 * 1000);

        const candidateOrders = await prisma.order.findMany({
            where: {
                userId,
                status: { not: 'CANCELLED' },
                orderDate: { gte: windowStart, lt: windowEnd },
            },
            select: { id: true, orderDate: true, status: true }
        });

        const existingOrder = candidateOrders.find(o => toOrderDateKey(o.orderDate) === targetDateKey);

        if (existingOrder) {
            return res.status(400).json({ error: ErrorMessages.ORDER_ALREADY_EXISTS });
        }

        // Check if the order date is a holiday
        const holidayDateStart = new Date(orderDate);
        holidayDateStart.setHours(0, 0, 0, 0);
        const holidayDateEnd = new Date(orderDate);
        holidayDateEnd.setHours(23, 59, 59, 999);

        const holiday = await prisma.holiday.findFirst({
            where: {
                date: { gte: holidayDateStart, lte: holidayDateEnd },
                isActive: true,
                OR: [
                    { shiftId: null },
                    { shiftId: shiftId }
                ]
            },
            include: { shift: true }
        });

        if (holiday) {
            const message = holiday.shiftId
                ? `Tidak dapat memesan untuk ${holiday.shift?.name}: ${holiday.name}`
                : `Tidak dapat memesan makanan pada tanggal ini: ${holiday.name}`;
            return res.status(400).json({
                error: message,
                isHoliday: true,
                holidayName: holiday.name,
                isShiftSpecific: !!holiday.shiftId
            });
        }

        // FIX-L3: Use shift already fetched by cutoffMiddleware (avoids double DB query)
        const shift = (req as any).shift;
        if (!shift) {
            return res.status(404).json({ error: ErrorMessages.SHIFT_NOT_FOUND });
        }

        // Calculate cutoff time for the selected date
        // Calculate cutoff time for the selected date
        // Logic removed in favor of cutoffMiddleware
        // const [hours, minutes] = shift.startTime.split(':').map(Number);
        // ...

        // Generate unique QR code
        const qrCodeData = `ORDER-${uuidv4()}`;
        const qrCodeImage = await QRCode.toDataURL(qrCodeData, {
            width: 300,
            margin: 2,
            color: { dark: '#000000', light: '#ffffff' },
        });

        // C-R1: capacity check + create inside SERIALIZABLE transaction. The
        // old TOCTOU pattern (count + create as separate calls) allowed
        // concurrent requests for the last slot to both pass.
        //
        // Note: `canteenId` is a scalar column (not a relation) on Order.
        // Prisma rejects `{ canteen: { connect: { id } }` payloads with
        // "Unknown argument `canteen`. Did you mean `canteenId`?" because the
        // relation field is not exposed on the OrderCreateInput for this
        // particular model setup. Pass the FK directly.
        const orderData: any = {
            userId,
            shiftId,
            qrCode: qrCodeData,
            mealPrice: shift.mealPrice,
            canteenId: canteenId || null,
        };

        let order;
        try {
            order = await runSerializable(
                (tx) => createOrderWithCapacityCheck(tx, canteenId, shiftId, orderDate, orderData)
            );
        } catch (e: any) {
            if (e?.name === 'CapacityError') {
                return res.status(409).json({ error: e.message, code: 'CAPACITY_FULL' });
            }
            if (e?.name === 'DuplicateOrderError') {
                return res.status(400).json({ error: ErrorMessages.ORDER_ALREADY_EXISTS });
            }
            if (e?.name === 'CanteenShiftError') {
                return res.status(400).json({ error: e.message });
            }
            throw e;
        }

        // Reload with includes for the response shape
        const orderWithIncludes = await prisma.order.findUnique({
            where: { id: order.id },
            include: {
                user: { select: { id: true, name: true, externalId: true, company: true, division: true, department: true, photo: true } },
                shift: true,
                canteen: { select: { id: true, name: true, location: true } },
            },
        });

        await logOrder('ORDER_CREATED', req.user || null, orderWithIncludes, context);

        sseManager.broadcast('order:created', {
            order: orderWithIncludes,
            timestamp: getNow().toISOString(),
        });

        res.status(201).json({
            ...orderWithIncludes,
            qrCodeImage,
        });
    } catch (error) {
        console.error('Create order error:', error);
        res.status(500).json({ error: ErrorMessages.SERVER_ERROR });
    }
});

export default router;
