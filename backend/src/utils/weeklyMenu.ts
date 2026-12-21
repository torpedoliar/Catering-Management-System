import { prisma } from '../lib/prisma';

export interface AttachedOrderMenu {
    id: string;
    menuMode: string;
    shiftId: string | null;
    shiftName: string | null;
    notes: string | null;
    menuItem: {
        id: string;
        name: string;
        description: string | null;
        imageUrl: string | null;
        category: string | null;
        avgRating: number | null;
        ratingCount: number;
        vendor: {
            id: string;
            name: string;
            logoUrl: string | null;
        };
    };
}

export interface MenuRatingSummary {
    avgRating: number | null;
    ratingCount: number;
}

/**
 * Batch-load average rating and review count for a set of menu item IDs.
 */
export async function getMenuRatingMap(menuItemIds: string[]): Promise<Map<string, MenuRatingSummary>> {
    const uniqueIds = [...new Set(menuItemIds.filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();

    const groups = await prisma.menuRating.groupBy({
        by: ['menuItemId'],
        where: { menuItemId: { in: uniqueIds } },
        _avg: { rating: true },
        _count: { _all: true },
    });

    return new Map(
        groups.map((r) => [
            r.menuItemId,
            {
                avgRating: r._avg.rating ? Math.round(r._avg.rating * 10) / 10 : null,
                ratingCount: r._count._all,
            },
        ])
    );
}

/**
 * Get the US week number for a date (Sunday = first day of week).
 * Matches the formula used in weekly-menu.routes.ts and vendor.routes.ts.
 * Uses UTC components because backend runs with TZ=UTC and Fake-UTC dates.
 */
export function getUSWeekNumber(date: Date): number {
    const year = date.getUTCFullYear();
    const d = Date.UTC(year, date.getUTCMonth(), date.getUTCDate());
    const jan1 = new Date(Date.UTC(year, 0, 1));
    const jan1Day = jan1.getUTCDay(); // 0=Sunday
    const week1Start = Date.UTC(year, 0, 1 - jan1Day);
    const diffDays = Math.floor((d - week1Start) / 86_400_000);
    return Math.floor(diffDays / 7) + 1;
}

/**
 * Batch-attach matching WeeklyMenu items to a list of orders in a single DB query.
 * Matches by (weekNumber, year, dayOfWeek), preferring shift-specific menus
 * (`shiftId === order.shiftId`) and falling back to `SAME_ALL_SHIFTS` (`shiftId === null`).
 */
export async function attachMenusToOrders<T extends { orderDate: Date; shiftId: string }>(
    orders: T[]
): Promise<Array<T & { menu: AttachedOrderMenu | null; menus: AttachedOrderMenu[] }>> {
    if (orders.length === 0) {
        return [];
    }

    const weekYearMap = new Map<string, { weekNumber: number; year: number }>();
    const orderCoords = orders.map((order) => {
        const dt = order.orderDate instanceof Date ? order.orderDate : new Date(order.orderDate);
        const year = dt.getUTCFullYear();
        const weekNumber = getUSWeekNumber(dt);
        const dayOfWeek = dt.getUTCDay();
        const key = `${year}-${weekNumber}`;
        if (!weekYearMap.has(key)) {
            weekYearMap.set(key, { weekNumber, year });
        }
        return { year, weekNumber, dayOfWeek };
    });

    const weeklyMenus = await prisma.weeklyMenu.findMany({
        where: {
            OR: Array.from(weekYearMap.values()),
        },
        include: {
            menuItem: {
                include: {
                    vendor: {
                        select: { id: true, name: true, logoUrl: true },
                    },
                },
            },
            shift: {
                select: { id: true, name: true },
            },
        },
    });

    const ratingMap = await getMenuRatingMap(weeklyMenus.map((m) => m.menuItem.id));

    // Index by "year-weekNumber-dayOfWeek"
    const menuBucket = new Map<string, AttachedOrderMenu[]>();
    for (const m of weeklyMenus) {
        const bucketKey = `${m.year}-${m.weekNumber}-${m.dayOfWeek}`;
        const list = menuBucket.get(bucketKey) || [];
        const rating = ratingMap.get(m.menuItem.id);
        list.push({
            id: m.id,
            menuMode: m.menuMode,
            shiftId: m.shiftId,
            shiftName: m.shift?.name || null,
            notes: m.notes,
            menuItem: {
                id: m.menuItem.id,
                name: m.menuItem.name,
                description: m.menuItem.description,
                imageUrl: m.menuItem.imageUrl,
                category: m.menuItem.category,
                avgRating: rating?.avgRating ?? null,
                ratingCount: rating?.ratingCount ?? 0,
                vendor: m.menuItem.vendor,
            },
        });
        menuBucket.set(bucketKey, list);
    }

    return orders.map((order, idx) => {
        const { year, weekNumber, dayOfWeek } = orderCoords[idx];
        const dayMenus = menuBucket.get(`${year}-${weekNumber}-${dayOfWeek}`) || [];
        const shiftSpecific = dayMenus.filter((m) => m.shiftId === order.shiftId);
        const matched = shiftSpecific.length > 0
            ? shiftSpecific
            : dayMenus.filter((m) => m.shiftId === null);

        return {
            ...order,
            menu: matched[0] || null,
            menus: matched,
        };
    });
}
