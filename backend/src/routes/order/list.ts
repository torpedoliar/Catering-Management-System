/**
 * Order List Routes
 * - GET /my-orders - Get user's orders with pagination
 * - GET /today - Get order for specific date (defaults to today)
 */

import {
    Router,
    Response,
    prisma,
    AuthRequest,
    authMiddleware,
    getNow,
    getToday,
    ErrorMessages,
    OrderWhereFilter,
} from './shared';
import { attachMenusToOrders } from '../../utils/weeklyMenu';
import { addDaysToKey, parseOrderDate, toOrderDateKey } from '../../utils/orderDate';
import { calculateShiftEndDateTime, isOvernightShift } from '../../utils/shift-utils';

const router = Router();

// Get user's orders
router.get('/my-orders', authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        const { status, startDate, endDate, page = '1', limit = '20' } = req.query;

        const baseWhere: OrderWhereFilter = { userId: req.user?.id };
        if (startDate || endDate) {
            baseWhere.orderDate = {};
            if (startDate) baseWhere.orderDate.gte = parseOrderDate(startDate as string) ?? new Date(startDate as string);
            if (endDate) {
                const parsedEnd = parseOrderDate(endDate as string);
                if (parsedEnd) {
                    baseWhere.orderDate.lt = parseOrderDate(addDaysToKey(endDate as string, 1)) ?? parsedEnd;
                } else {
                    baseWhere.orderDate.lte = new Date(endDate as string);
                }
            }
        }

        const where: OrderWhereFilter = { ...baseWhere };
        if (status) where.status = status as import('@prisma/client').OrderStatus;

        const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

        const [orders, total, groupedCounts] = await Promise.all([
            prisma.order.findMany({
                where,
                include: {
                    shift: true,
                    canteen: { select: { id: true, name: true, location: true } },
                    messages: {
                        where: { type: 'APPEAL' },
                        select: { id: true, status: true, content: true, createdAt: true, resolvedAt: true, resolvedBy: true }
                    },
                    rating: {
                        select: { id: true, rating: true, comment: true, menuItemId: true, createdAt: true }
                    }
                },
                orderBy: { orderDate: 'desc' },
                skip,
                take: parseInt(limit as string),
            }),
            prisma.order.count({ where }),
            prisma.order.groupBy({
                by: ['status'],
                where: baseWhere,
                _count: { _all: true },
            }),
        ]);

        const statusCounts: Record<string, number> = {
            '': 0,
            ORDERED: 0,
            PICKED_UP: 0,
            NO_SHOW: 0,
            CANCELLED: 0,
        };
        for (const row of groupedCounts) {
            statusCounts[row.status] = row._count._all;
            statusCounts[''] += row._count._all;
        }

        const ordersWithMenus = await attachMenusToOrders(orders);

        res.json({
            orders: ordersWithMenus,
            statusCounts,
            pagination: {
                page: parseInt(page as string),
                limit: parseInt(limit as string),
                total,
                totalPages: Math.ceil(total / parseInt(limit as string)),
            },
        });
    } catch (error) {
        console.error('Get orders error:', error);
        res.status(500).json({ error: ErrorMessages.SERVER_ERROR });
    }
});

// Get order for specific date (defaults to today) for current user
router.get('/today', authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
        let queryDate: Date;

        // Check if date parameter is provided
        if (req.query.date) {
            queryDate = new Date(req.query.date as string);
            if (isNaN(queryDate.getTime())) {
                return res.status(400).json({ error: ErrorMessages.INVALID_ORDER_DATE });
            }
            queryDate.setHours(0, 0, 0, 0);
        } else {
            queryDate = getToday();
        }

        const nextDay = new Date(queryDate);
        nextDay.setDate(nextDay.getDate() + 1);

        let order = await prisma.order.findFirst({
            where: {
                userId: req.user?.id,
                orderDate: {
                    gte: queryDate,
                    lt: nextDay,
                },
                status: { not: 'CANCELLED' },
            },
            include: {
                shift: true,
                canteen: { select: { id: true, name: true, location: true } },
            },
        });

        // For today only: surface yesterday's overnight shift (e.g. 19:00-07:00)
        // while it is still running after midnight so employees can view their QR.
        const now = getNow();
        const today = getToday();
        if (toOrderDateKey(queryDate) === toOrderDateKey(today)) {
            const yesterday = parseOrderDate(addDaysToKey(toOrderDateKey(today), -1));
            if (yesterday) {
                const yesterdayOrder = await prisma.order.findFirst({
                    where: {
                        userId: req.user?.id,
                        orderDate: { gte: yesterday, lt: queryDate },
                        status: { not: 'CANCELLED' },
                    },
                    include: {
                        shift: true,
                        canteen: { select: { id: true, name: true, location: true } },
                    },
                });
                const isRunningOvernight =
                    yesterdayOrder &&
                    isOvernightShift(yesterdayOrder.shift.startTime, yesterdayOrder.shift.endTime) &&
                    now <= calculateShiftEndDateTime(yesterday, yesterdayOrder.shift);

                if (isRunningOvernight && (!order || (yesterdayOrder.status === 'ORDERED' && order.status === 'ORDERED'))) {
                    order = yesterdayOrder;
                }
            }
        }

        const orderWithMenu = order ? (await attachMenusToOrders([order]))[0] : null;

        res.json({ order: orderWithMenu });
    } catch (error) {
        console.error('Get order error:', error);
        res.status(500).json({ error: ErrorMessages.SERVER_ERROR });
    }
});

export default router;
