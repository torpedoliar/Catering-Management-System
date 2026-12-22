import { Router, Response } from 'express';
import ExcelJS from 'exceljs';
import { prisma } from '../lib/prisma';
import { AuthRequest, authMiddleware, vendorMiddleware } from '../middleware/auth.middleware';
import {
    getNow,
    isPastCutoffForDate,
    getWeekStart,
    getWeeklyCutoffTime,
} from '../services/time.service';
import { getCachedSettings } from '../services/cache.service';
import {
    calculateShiftStartDateTime,
    calculateShiftEndDateTime,
    resolveBreakTimeForDay,
    calculateBreakWindow,
    isOvernightShift,
    parseShiftTime,
    ShiftWithBreakTime,
} from '../utils/shift-utils';

const router = Router();

/**
 * Get the US week number for a date (Sunday = first day of week)
 * Week 1 is the week containing Jan 1st
 */
function getWeekNumber(date: Date): number {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    // Get Jan 1st of the same year
    const jan1 = new Date(d.getFullYear(), 0, 1);

    // Get the Sunday of the week containing Jan 1st
    const jan1Day = jan1.getDay(); // 0=Sunday
    const week1Start = new Date(jan1);
    week1Start.setDate(jan1.getDate() - jan1Day);

    // Calculate the difference in days
    const diffDays = Math.floor((d.getTime() - week1Start.getTime()) / 86400000);

    // Calculate week number (1-based)
    return Math.floor(diffDays / 7) + 1;
}

/**
 * Get start and end dates for a specific week of a year (US: Sunday to Saturday)
 */
function getWeekDates(week: number, year: number): { start: Date; end: Date; dates: Date[] } {
    // Get Jan 1st
    const jan1 = new Date(year, 0, 1);
    const jan1Day = jan1.getDay(); // 0=Sunday

    // Find Sunday of week 1 (the week containing Jan 1st)
    const week1Sunday = new Date(jan1);
    week1Sunday.setDate(jan1.getDate() - jan1Day);

    // Calculate Sunday of the requested week
    const start = new Date(week1Sunday);
    start.setDate(week1Sunday.getDate() + (week - 1) * 7);
    start.setHours(0, 0, 0, 0);

    // Calculate Saturday of the requested week
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);

    // Generate all 7 dates (Sunday to Saturday)
    const dates: Date[] = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        dates.push(d);
    }

    return { start, end, dates };
}

const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export type VendorShiftCellStatus = 'open' | 'fixed' | 'passed';

/**
 * Determine the operational status of a (date, shift) cell for the vendor recap:
 * - 'passed': meal pickup/break window (or shift end if no break time) has already passed
 * - 'fixed': cutoff has passed (order count is locked/final), meal pickup has not finished yet
 * - 'open': cutoff has not passed yet (employees can still order/cancel)
 */
export function getVendorShiftCellStatus(
    orderDate: Date,
    shift: ShiftWithBreakTime,
    now: Date,
    settings: {
        cutoffMode?: string | null;
        cutoffDays?: number | null;
        cutoffHours?: number | null;
        weeklyCutoffDay?: number | null;
        weeklyCutoffHour?: number | null;
        weeklyCutoffMinute?: number | null;
    } | null
): VendorShiftCellStatus {
    const dayStart = new Date(orderDate);
    dayStart.setHours(0, 0, 0, 0);

    const shiftStart = calculateShiftStartDateTime(dayStart, shift);
    const shiftEnd = calculateShiftEndDateTime(dayStart, shift);

    const overnight = isOvernightShift(shift.startTime, shift.endTime);
    const breakStartsNextDay =
        overnight &&
        !!shift.breakStartTime &&
        parseShiftTime(shift.breakStartTime).hours < parseShiftTime(shift.startTime).hours;
    const breakRefDate = breakStartsNextDay ? new Date(dayStart.getTime() + 86_400_000) : dayStart;
    const resolvedBreak = resolveBreakTimeForDay(shift, breakRefDate);
    const breakWindow = calculateBreakWindow(
        dayStart,
        {
            ...shift,
            breakStartTime: resolvedBreak.breakStartTime,
            breakEndTime: resolvedBreak.breakEndTime,
        },
        shiftStart,
        shiftEnd
    );

    const effectiveEnd = breakWindow ? breakWindow.breakEnd : shiftEnd;
    if (now > effectiveEnd) {
        return 'passed';
    }

    const cutoffMode = settings?.cutoffMode || 'per-shift';
    let isPastCutoff = false;
    if (cutoffMode === 'weekly') {
        const targetWeekStart = getWeekStart(dayStart);
        const prevWeekStart = new Date(targetWeekStart);
        prevWeekStart.setDate(prevWeekStart.getDate() - 7);
        const cutoffTime = getWeeklyCutoffTime(
            prevWeekStart,
            settings?.weeklyCutoffDay ?? 5,
            settings?.weeklyCutoffHour ?? 17,
            settings?.weeklyCutoffMinute ?? 0
        );
        isPastCutoff = now >= cutoffTime;
    } else {
        const cutoffDays = settings?.cutoffDays ?? 0;
        const cutoffHours = settings?.cutoffHours ?? 6;
        isPastCutoff = isPastCutoffForDate(dayStart, shift.startTime, cutoffDays, cutoffHours).isPast;
    }

    return isPastCutoff ? 'fixed' : 'open';
}

/**
 * GET /api/vendor/weekly-summary
 * Get weekly order summary for vendor dashboard
 */
router.get('/weekly-summary', authMiddleware, vendorMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const now = getNow();
        const currentWeek = getWeekNumber(now);
        const currentYear = now.getFullYear();

        // Parse query params
        const week = parseInt(req.query.week as string) || currentWeek;
        const year = parseInt(req.query.year as string) || currentYear;

        // Get week date range
        const { start, end, dates } = getWeekDates(week, year);

        // Joint-fulfillment model: vendors share realtime order visibility
        // regardless of which vendor actually carries the meal. A vendor
        // needs the full breakdown (per shift, per canteen, per break time)
        // to know how much food to bring on-site. Per-vendor filtering is
        // intentionally NOT applied here — see commit log for the
        // 2026-06-15 scope-removal change.
        const isVendor = req.user?.role === 'VENDOR';
        const vendorId = req.user?.vendorId;
        if (isVendor && !vendorId) {
            // Vendor user without a vendorId binding: deny rather than leak.
            return res.status(403).json({ error: 'FORBIDDEN', message: 'Vendor account is not bound to a vendor' });
        }
        const canteenWhere = { isActive: true };

        // Fetch all required data in parallel. Canteen list is unscoped —
        // admin operations spread orders across all canteens and the
        // vendor needs the full list for the breakdown.
        const [shifts, canteens, holidays, settings, weeklyMenus] = await Promise.all([
            prisma.shift.findMany({
                where: { isActive: true },
                orderBy: { startTime: 'asc' },
                select: { id: true, name: true, startTime: true, endTime: true, mealPrice: true, breakStartTime: true, breakEndTime: true, hasSpecialDayBreaks: true, dayBreaks: { select: { dayOfWeek: true, breakStartTime: true, breakEndTime: true } } }
            }),
            prisma.canteen.findMany({
                where: canteenWhere,
                orderBy: { name: 'asc' },
                select: { id: true, name: true, location: true }
            }),
            prisma.holiday.findMany({
                where: {
                    date: { gte: start, lte: end },
                    isActive: true
                },
                select: { date: true, name: true, shiftId: true }
            }),
            getCachedSettings(),
            prisma.weeklyMenu.findMany({
                where: { weekNumber: week, year },
                include: {
                    menuItem: { select: { name: true } }
                }
            })
        ]);

        // Unscoped order fetch. VENDOR sees all orders for the requested
        // week (joint-fulfillment). Previously this was filtered through
        // a WeeklyMenu slot set keyed by (weekNumber, dayOfWeek, shiftId)
        // with menuItem.vendorId = self; that filter dropped any order
        // whose slot the admin had not pinned to a menu of the calling
        // vendor, producing empty vendor dashboards when admin had not
        // fully populated the week.
        const orders = await prisma.order.findMany({
            where: {
                orderDate: { gte: start, lte: end },
            },
            select: {
                id: true,
                orderDate: true,
                shiftId: true,
                canteenId: true,
                status: true,
                shift: { select: { mealPrice: true } }
            }
        });

        // Create holiday map
        const holidayMap: Record<string, string> = {};
        holidays.forEach(h => {
            const dateStr = h.date.toISOString().split('T')[0];
            holidayMap[dateStr] = h.name;
        });

        // Process orders by day
        const dailyData = dates.map(date => {
            const dateStr = date.toISOString().split('T')[0];
            const dayOrders = orders.filter(o =>
                o.orderDate.toISOString().split('T')[0] === dateStr
            );

            // Group by shift + compute operational status & menu names per shift
            const dayOfWeek = date.getDay();
            const dayWeeklyMenus = weeklyMenus.filter(m => m.dayOfWeek === dayOfWeek);
            const byShift: Record<string, { ordered: number; pickedUp: number; noShow: number; cancelled: number }> = {};
            const shiftStatus: Record<string, VendorShiftCellStatus> = {};
            const menuByShift: Record<string, string[]> = {};
            shifts.forEach(s => {
                const shiftOrders = dayOrders.filter(o => o.shiftId === s.id);
                byShift[s.id] = {
                    ordered: shiftOrders.filter(o => o.status !== 'CANCELLED').length,
                    pickedUp: shiftOrders.filter(o => o.status === 'PICKED_UP').length,
                    noShow: shiftOrders.filter(o => o.status === 'NO_SHOW').length,
                    cancelled: shiftOrders.filter(o => o.status === 'CANCELLED').length
                };
                shiftStatus[s.id] = getVendorShiftCellStatus(date, s, now, settings);
                const specific = dayWeeklyMenus.filter(m => m.shiftId === s.id);
                const matched = specific.length > 0
                    ? specific
                    : dayWeeklyMenus.filter(m => m.shiftId === null);
                menuByShift[s.id] = Array.from(new Set(matched.map(m => m.menuItem.name)));
            });

            // Group by canteen
            const byCanteen: Record<string, { ordered: number; location: string | null }> = {};
            canteens.forEach(c => {
                const canteenOrders = dayOrders.filter(o => o.canteenId === c.id && o.status !== 'CANCELLED');
                byCanteen[c.id] = {
                    ordered: canteenOrders.length,
                    location: c.location
                };
            });

            // Count without canteen
            const noCanteenOrders = dayOrders.filter(o => !o.canteenId && o.status !== 'CANCELLED');
            if (noCanteenOrders.length > 0) {
                byCanteen['_none'] = {
                    ordered: noCanteenOrders.length,
                    location: null
                };
            }

            // Group by canteen AND shift for detailed breakdown
            const byCanteenShift: Record<string, Record<string, number>> = {};
            canteens.forEach(c => {
                byCanteenShift[c.id] = {};
                shifts.forEach(s => {
                    const count = dayOrders.filter(o =>
                        o.canteenId === c.id &&
                        o.shiftId === s.id &&
                        o.status !== 'CANCELLED'
                    ).length;
                    byCanteenShift[c.id][s.id] = count;
                });
            });

            const total = dayOrders.filter(o => o.status !== 'CANCELLED').length;

            return {
                date: dateStr,
                dayName: dayNames[date.getDay()],
                dayOfWeek: date.getDay(),
                isHoliday: !!holidayMap[dateStr],
                holidayName: holidayMap[dateStr] || null,
                isPast: date < now,
                byShift,
                shiftStatus,
                menuByShift,
                byCanteen,
                byCanteenShift,
                total
            };
        });

        // Calculate summary
        const allActiveOrders = orders.filter(o => o.status !== 'CANCELLED');
        const totalOrders = allActiveOrders.length;
        const totalPickedUp = orders.filter(o => o.status === 'PICKED_UP').length;
        const totalNoShow = orders.filter(o => o.status === 'NO_SHOW').length;
        const totalCancelled = orders.filter(o => o.status === 'CANCELLED').length;

        // Calculate total cost based on meal prices
        const totalCost = allActiveOrders.reduce((sum, o) => sum + Number(o.shift?.mealPrice || 0), 0);

        res.json({
            week,
            year,
            weekStart: start.toISOString().split('T')[0],
            weekEnd: end.toISOString().split('T')[0],
            shifts: shifts.map(s => ({
                id: s.id,
                name: s.name,
                startTime: s.startTime,
                endTime: s.endTime,
                mealPrice: s.mealPrice,
                breakStartTime: s.breakStartTime,
                breakEndTime: s.breakEndTime,
                hasSpecialDayBreaks: s.hasSpecialDayBreaks,
                dayBreaks: s.dayBreaks
            })),
            canteens: canteens.map(c => ({
                id: c.id,
                name: c.name,
                location: c.location
            })),
            dailyData,
            summary: {
                totalOrders,
                totalPickedUp,
                totalNoShow,
                totalCancelled,
                totalCost,
                avgPerDay: totalOrders > 0 ? Math.round(totalOrders / 7) : 0
            }
        });
    } catch (error) {
        console.error('Vendor weekly summary error:', error);
        res.status(500).json({ error: 'Failed to get weekly summary' });
    }
});

/**
 * GET /api/vendor/weekly-summary/export
 * Export weekly vendor order summary as formatted Excel (.xlsx) with status colors and menu names
 */
router.get('/weekly-summary/export', authMiddleware, vendorMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const isVendor = req.user?.role === 'VENDOR';
        const vendorId = req.user?.vendorId;
        if (isVendor && !vendorId) {
            return res.status(403).json({ error: 'FORBIDDEN', message: 'Vendor account is not bound to a vendor' });
        }

        const now = getNow();
        const week = parseInt(req.query.week as string) || getWeekNumber(now);
        const year = parseInt(req.query.year as string) || now.getFullYear();
        const canteenId = typeof req.query.canteenId === 'string' && req.query.canteenId !== 'all'
            ? req.query.canteenId
            : undefined;

        const { start, end, dates } = getWeekDates(week, year);

        const [shifts, canteens, holidays, settings, weeklyMenus, orders] = await Promise.all([
            prisma.shift.findMany({
                where: { isActive: true },
                orderBy: { startTime: 'asc' },
                select: { id: true, name: true, startTime: true, endTime: true, breakStartTime: true, breakEndTime: true, hasSpecialDayBreaks: true, dayBreaks: { select: { dayOfWeek: true, breakStartTime: true, breakEndTime: true } } }
            }),
            prisma.canteen.findMany({
                where: { isActive: true },
                orderBy: { name: 'asc' },
                select: { id: true, name: true }
            }),
            prisma.holiday.findMany({
                where: { date: { gte: start, lte: end }, isActive: true },
                select: { date: true, name: true }
            }),
            getCachedSettings(),
            prisma.weeklyMenu.findMany({
                where: { weekNumber: week, year },
                include: { menuItem: { select: { name: true } } }
            }),
            prisma.order.findMany({
                where: {
                    orderDate: { gte: start, lte: end },
                    status: { not: 'CANCELLED' },
                    ...(canteenId ? { canteenId } : {})
                },
                select: { orderDate: true, shiftId: true }
            })
        ]);

        // Group shifts by break window (matches VendorDashboardPage)
        const groupMap = new Map<string, typeof shifts>();
        shifts.forEach(s => {
            const key = s.breakStartTime && s.breakEndTime ? `${s.breakStartTime}–${s.breakEndTime}` : `_shift_${s.id}`;
            const list = groupMap.get(key) || [];
            list.push(s);
            groupMap.set(key, list);
        });
        const shiftGroups = Array.from(groupMap.entries())
            .map(([key, list]) => ({
                key,
                label: key.startsWith('_shift_') ? list[0].name : `${key} (${list.map(s => s.name).join(' / ')})`,
                shifts: list
            }))
            .sort((a, b) => a.shifts[0].startTime.localeCompare(b.shifts[0].startTime));

        const holidayMap: Record<string, string> = {};
        holidays.forEach(h => {
            holidayMap[h.date.toISOString().split('T')[0]] = h.name;
        });

        const canteenLabel = canteenId
            ? (canteens.find(c => c.id === canteenId)?.name || 'Kantin Terpilih')
            : 'Semua Kantin';

        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet(`Rekap Minggu ${week}`);

        // Title rows
        sheet.addRow([`Rekap Order Makanan — Minggu ${week}, ${year}`]);
        sheet.getRow(1).font = { bold: true, size: 14 };
        sheet.addRow([`Periode: ${start.toISOString().split('T')[0]} s/d ${end.toISOString().split('T')[0]} · Kantin: ${canteenLabel}`]);
        sheet.getRow(2).font = { italic: true, color: { argb: 'FF57534E' } };
        sheet.addRow([]);

        // Header row
        const headers = ['Hari', 'Tanggal', ...shiftGroups.map(g => g.label), 'Total'];
        const headerRow = sheet.addRow(headers);
        headerRow.font = { bold: true, color: { argb: 'FF1C1917' } };
        headerRow.eachCell(cell => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F4' } };
            cell.border = {
                top: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                bottom: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                left: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                right: { style: 'thin', color: { argb: 'FFE7E5E4' } },
            };
            cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        });

        const statusStyle: Record<VendorShiftCellStatus, { fill: string; font: string; text: string }> = {
            fixed: { fill: 'FFDCFCE7', font: 'FF15803D', text: 'Fix order' },
            open: { fill: 'FFFFFBEB', font: 'FFB45309', text: 'Belum cut-off' },
            passed: { fill: 'FFE2E8F0', font: 'FF475569', text: 'Sudah lewat' },
        };

        const groupTotals = shiftGroups.map(() => 0);
        let grandTotal = 0;

        dates.forEach(date => {
            const dateStr = date.toISOString().split('T')[0];
            const dow = date.getDay();
            const holidayName = holidayMap[dateStr];
            const dayOrders = orders.filter(o => o.orderDate.toISOString().split('T')[0] === dateStr);
            const dayMenus = weeklyMenus.filter(m => m.dayOfWeek === dow);

            const rowValues: (string | number)[] = [
                holidayName ? `${dayNames[dow]} (Libur: ${holidayName})` : dayNames[dow],
                dateStr,
            ];
            const cellStatuses: Array<VendorShiftCellStatus | 'holiday'> = [];
            let rowTotal = 0;

            shiftGroups.forEach((g, gIdx) => {
                const count = dayOrders.filter(o => g.shifts.some(s => s.id === o.shiftId)).length;
                groupTotals[gIdx] += count;
                rowTotal += count;

                const statuses = g.shifts.map(s => getVendorShiftCellStatus(date, s, now, settings));
                const cellStatus: VendorShiftCellStatus | 'holiday' = holidayName
                    ? 'holiday'
                    : statuses.every(s => s === 'passed')
                        ? 'passed'
                        : statuses.every(s => s !== 'open')
                            ? 'fixed'
                            : 'open';
                cellStatuses.push(cellStatus);

                const menusSet = new Set<string>();
                g.shifts.forEach(s => {
                    const spec = dayMenus.filter(m => m.shiftId === s.id);
                    const matched = spec.length > 0 ? spec : dayMenus.filter(m => m.shiftId === null);
                    matched.forEach(m => menusSet.add(m.menuItem.name));
                });
                const menuText = menusSet.size > 0 ? ` — ${Array.from(menusSet).join(', ')}` : '';
                const statusTag = cellStatus === 'holiday' ? 'Libur' : statusStyle[cellStatus].text;
                rowValues.push(`${count} (${statusTag})${menuText}`);
            });

            grandTotal += rowTotal;
            rowValues.push(rowTotal);

            const dataRow = sheet.addRow(rowValues);
            dataRow.eachCell((cell, colNumber) => {
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                    bottom: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                    left: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                    right: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                };
                cell.alignment = { vertical: 'middle', wrapText: true };
                if (colNumber >= 3 && colNumber <= 2 + shiftGroups.length) {
                    const st = cellStatuses[colNumber - 3];
                    if (st !== 'holiday') {
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusStyle[st].fill } };
                        cell.font = { bold: true, color: { argb: statusStyle[st].font } };
                    } else {
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        cell.font = { color: { argb: 'FF991B1B' } };
                    }
                } else if (colNumber === 3 + shiftGroups.length) {
                    cell.font = { bold: true };
                    cell.alignment = { horizontal: 'right', vertical: 'middle' };
                }
            });
        });

        // Total row
        const totalRow = sheet.addRow(['Total Minggu', '', ...groupTotals, grandTotal]);
        totalRow.font = { bold: true };
        totalRow.eachCell(cell => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAFAF9' } };
            cell.border = {
                top: { style: 'medium', color: { argb: 'FFD6D3D1' } },
                bottom: { style: 'medium', color: { argb: 'FFD6D3D1' } },
                left: { style: 'thin', color: { argb: 'FFE7E5E4' } },
                right: { style: 'thin', color: { argb: 'FFE7E5E4' } },
            };
        });

        sheet.addRow([]);
        sheet.addRow(['Keterangan Warna:']);
        const leg1 = sheet.addRow(['Hijau = Fix order (sudah cut-off, jumlah porsi final untuk dimasak)']);
        leg1.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
        leg1.getCell(1).font = { color: { argb: 'FF15803D' }, bold: true };
        const leg2 = sheet.addRow(['Kuning = Belum cut-off (batas waktu pesan belum lewat, jumlah masih bisa berubah)']);
        leg2.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
        leg2.getCell(1).font = { color: { argb: 'FFB45309' }, bold: true };
        const leg3 = sheet.addRow(['Abu-abu = Shift sudah lewat (waktu pengambilan makan / istirahat telah selesai)']);
        leg3.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        leg3.getCell(1).font = { color: { argb: 'FF475569' }, bold: true };

        sheet.columns.forEach((col, i) => {
            col.width = i === 0 ? 24 : i === 1 ? 14 : i === headers.length - 1 ? 12 : 30;
        });

        const safeCanteenSlug = canteenLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="rekap-vendor-minggu-${week}-${year}-${safeCanteenSlug}.xlsx"`);
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error('Vendor export excel error:', error);
        res.status(500).json({ error: 'Failed to export weekly summary' });
    }
});

/**
 * GET /api/vendor/available-weeks
 * Get list of available weeks for dropdown
 */
router.get('/available-weeks', authMiddleware, vendorMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const now = getNow();
        const currentWeek = getWeekNumber(now);
        const currentYear = now.getFullYear();

        // Get oldest order date
        const oldestOrder = await prisma.order.findFirst({
            orderBy: { orderDate: 'asc' },
            select: { orderDate: true }
        });

        const weeks: { week: number; year: number; label: string }[] = [];

        // Add future weeks (up to 4 weeks ahead)
        let futureDate = new Date(now);
        for (let i = 4; i >= 1; i--) {
            futureDate = new Date(now);
            futureDate.setDate(now.getDate() + (i * 7));

            const w = getWeekNumber(futureDate);
            const y = futureDate.getFullYear();

            weeks.push({
                week: w,
                year: y,
                label: `Week ${w}, ${y}`
            });
        }

        // Current week
        weeks.push({
            week: currentWeek,
            year: currentYear,
            label: `Week ${currentWeek} (Saat ini)`
        });

        // Add past weeks (up to 12 weeks back or oldest order)
        let checkDate = new Date(now);
        for (let i = 1; i <= 12; i++) {
            checkDate.setDate(checkDate.getDate() - 7);

            if (oldestOrder && checkDate < oldestOrder.orderDate) break;

            const w = getWeekNumber(checkDate);
            const y = checkDate.getFullYear();

            weeks.push({
                week: w,
                year: y,
                label: `Week ${w}, ${y}`
            });
        }

        res.json({ weeks, currentWeek, currentYear });
    } catch (error) {
        console.error('Available weeks error:', error);
        res.status(500).json({ error: 'Failed to get available weeks' });
    }
});

/**
 * Get shift status based on current time
 */
function getShiftStatus(
    shiftStart: string,
    shiftEnd: string,
    orderDate: Date,
    now: Date
): 'completed' | 'in_progress' | 'upcoming' {
    const dateStr = orderDate.toISOString().split('T')[0];
    const todayStr = now.toISOString().split('T')[0];

    // Parse shift times
    const [startH, startM] = shiftStart.split(':').map(Number);
    const [endH, endM] = shiftEnd.split(':').map(Number);

    const shiftStartDate = new Date(orderDate);
    shiftStartDate.setHours(startH, startM, 0, 0);

    const shiftEndDate = new Date(orderDate);
    // Handle overnight shift (end < start means next day)
    if (endH < startH || (endH === startH && endM < startM)) {
        shiftEndDate.setDate(shiftEndDate.getDate() + 1);
    }
    shiftEndDate.setHours(endH, endM, 0, 0);

    // If order date is in the past (before today), it's completed
    if (dateStr < todayStr) {
        return 'completed';
    }

    // If order date is in the future, it's upcoming
    if (dateStr > todayStr) {
        return 'upcoming';
    }

    // Order is today - check time
    if (now > shiftEndDate) return 'completed';
    if (now >= shiftStartDate && now <= shiftEndDate) return 'in_progress';
    return 'upcoming';
}

/**
 * GET /api/vendor/pickup-stats
 * Get pickup statistics with shift status for date range
 */
router.get('/pickup-stats', authMiddleware, vendorMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const now = getNow();
        const { startDate, endDate, canteenId } = req.query;
        const activeCanteenId = typeof canteenId === 'string' && canteenId && canteenId !== 'all' ? canteenId : undefined;

        // Joint-fulfillment model: VENDOR sees the full pickup-stats
        // breakdown for the requested date range regardless of which
        // vendor actually carries the meal. The previous implementation
        // filtered orders through a WeeklyMenu slot set keyed by
        // (weekNumber, dayOfWeek, shiftId) with menuItem.vendorId = self;
        // that filter dropped orders whose slot was not pinned to the
        // calling vendor's menu, which is the wrong model for joint
        // fulfillment. See commit log for the 2026-06-15 scope-removal.
        const isVendor = req.user?.role === 'VENDOR';
        const vendorId = req.user?.vendorId;
        if (isVendor && !vendorId) {
            return res.status(403).json({ error: 'FORBIDDEN', message: 'Vendor account is not bound to a vendor' });
        }

        // Default to today if not provided
        const start = startDate
            ? new Date(startDate as string)
            : new Date(now.getFullYear(), now.getMonth(), now.getDate());
        start.setHours(0, 0, 0, 0);

        let end = endDate
            ? new Date(endDate as string)
            : new Date(now.getFullYear(), now.getMonth(), now.getDate());
        end.setHours(23, 59, 59, 999);

        // Unscoped fetch: VENDOR and ADMIN both see all orders in the
        // date range, broken down by shift.
        const [shifts, canteens, orders] = await Promise.all([
            prisma.shift.findMany({
                where: { isActive: true },
                orderBy: { startTime: 'asc' },
                select: { id: true, name: true, startTime: true, endTime: true, mealPrice: true, breakStartTime: true, breakEndTime: true, hasSpecialDayBreaks: true, dayBreaks: { select: { dayOfWeek: true, breakStartTime: true, breakEndTime: true } } }
            }),
            prisma.canteen.findMany({
                where: { isActive: true },
                orderBy: { name: 'asc' },
                select: { id: true, name: true, location: true }
            }),
            prisma.order.findMany({
                where: {
                    orderDate: { gte: start, lte: end },
                    ...(activeCanteenId ? { canteenId: activeCanteenId } : {}),
                },
                select: {
                    id: true,
                    orderDate: true,
                    shiftId: true,
                    status: true
                }
            })
        ]);

        // Generate all dates in range
        const dates: Date[] = [];
        const currentDate = new Date(start);
        while (currentDate <= end) {
            dates.push(new Date(currentDate));
            currentDate.setDate(currentDate.getDate() + 1);
        }

        // Process each date
        const result = dates.map(date => {
            const dateStr = date.toISOString().split('T')[0];
            const dayOrders = orders.filter(o =>
                o.orderDate.toISOString().split('T')[0] === dateStr
            );

            // Process each shift
            const shiftsData = shifts.map(shift => {
                const shiftOrders = dayOrders.filter(o => o.shiftId === shift.id);
                const ordered = shiftOrders.filter(o => o.status !== 'CANCELLED').length;
                const pickedUp = shiftOrders.filter(o => o.status === 'PICKED_UP').length;
                const noShow = shiftOrders.filter(o => o.status === 'NO_SHOW').length;
                const cancelled = shiftOrders.filter(o => o.status === 'CANCELLED').length;
                const pickupRate = ordered > 0 ? Math.round((pickedUp / ordered) * 10000) / 100 : 0;

                return {
                    shiftId: shift.id,
                    shiftName: shift.name,
                    startTime: shift.startTime,
                    endTime: shift.endTime,
                    breakStartTime: shift.breakStartTime,
                    breakEndTime: shift.breakEndTime,
                    hasSpecialDayBreaks: shift.hasSpecialDayBreaks,
                    dayBreaks: shift.dayBreaks,
                    status: getShiftStatus(shift.startTime, shift.endTime, date, now),
                    stats: {
                        ordered,
                        pickedUp,
                        noShow,
                        cancelled,
                        pickupRate
                    }
                };
            });

            return {
                date: dateStr,
                dayName: dayNames[date.getDay()],
                shifts: shiftsData
            };
        });

        // Calculate summary
        const allStats = result.flatMap(d => d.shifts.map(s => s.stats));
        const summary = {
            totalOrdered: allStats.reduce((sum, s) => sum + s.ordered, 0),
            totalPickedUp: allStats.reduce((sum, s) => sum + s.pickedUp, 0),
            totalNoShow: allStats.reduce((sum, s) => sum + s.noShow, 0),
            totalCancelled: allStats.reduce((sum, s) => sum + s.cancelled, 0),
            overallPickupRate: 0
        };
        summary.overallPickupRate = summary.totalOrdered > 0
            ? Math.round((summary.totalPickedUp / summary.totalOrdered) * 10000) / 100
            : 0;

        res.json({ dates: result, canteens, summary });
    } catch (error) {
        console.error('Pickup stats error:', error);
        res.status(500).json({ error: 'Failed to get pickup statistics' });
    }
});

export default router;
