import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Star,
    Store,
    UtensilsCrossed,
    ZoomIn,
    ShoppingBag,
    Clock,
    Calendar,
    Check,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { api, useAuth } from '../contexts/AuthContext';
import {
    useSSERefresh,
    MENU_EVENTS,
    ORDER_EVENTS,
    HOLIDAY_EVENTS,
    SHIFT_EVENTS,
    SETTINGS_EVENTS,
} from '../contexts/SSEContext';
import { getLocalDateString, formatOrderDate } from '../utils/dateHelpers';
import { Button, Card, PageHeader, Badge, EmptyState, SkeletonCard } from '../components/ui';
import {
    MenuDetailModal,
    MenuDetailDay,
    MenuDetailShiftOption,
    MenuDetailCanteenOption,
} from '../components/order/MenuDetailModal';

interface Vendor {
    id: string;
    name: string;
    logoUrl: string | null;
}

interface MenuItem {
    id: string;
    name: string;
    description: string | null;
    imageUrl: string | null;
    category: string | null;
    avgRating?: number | null;
    ratingCount?: number;
    vendor: Vendor;
}

interface DayMenu {
    id: string;
    menuMode: string;
    shiftId: string | null;
    shiftName: string | null;
    notes: string | null;
    menuItem: MenuItem;
}

interface DailyMenuData {
    date: string;
    dayOfWeek: number;
    dayName: string;
    menus: DayMenu[];
}

interface Shift {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    breakStartTime?: string | null;
    breakEndTime?: string | null;
}

interface OrderableShift extends Shift {
    canOrder: boolean;
    holiday?: {
        name: string;
        isFullday: boolean;
    } | null;
}

interface Canteen {
    id: string;
    name: string;
    location?: string | null;
    capacity?: number | null;
    canteenShifts?: { shift: { id: string; name: string } }[];
}

interface MenuGroup {
    key: string;
    label: string;
    shiftNames: string[];
    shiftIds: string[];
    menus: DayMenu[];
    isGrouped: boolean;
}

const MONTH_LONG = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
const DOW_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function formatIndoDate(dateStr: string): string {
    const key = formatOrderDate(dateStr);
    const [, m, d] = key.split('-').map(Number);
    if (!m || !d) return key;
    return `${d} ${MONTH_LONG[m - 1] || ''}`;
}

function formatShortDate(dateStr: string): { formatted: string; chipLabel: string } {
    const key = formatOrderDate(dateStr);
    const [y, m, d] = key.split('-').map(Number);
    const localDt = new Date(y, (m || 1) - 1, d || 1);
    const dow = DOW_SHORT[localDt.getDay()] || '';
    const mon = MONTH_SHORT[(m || 1) - 1] || '';
    return {
        formatted: `${d} ${mon} ${y}`,
        chipLabel: `${dow} ${d} ${mon}`,
    };
}

function getDayNumber(dateStr: string): string {
    const key = formatOrderDate(dateStr);
    const [, , d] = key.split('-').map(Number);
    return d ? String(d) : '-';
}

function getUSWeeksInYear(year: number): number {
    const dec31 = new Date(year, 11, 31);
    const jan1 = new Date(year, 0, 1);
    const week1Start = new Date(year, 0, 1 - jan1.getDay());
    const diffDays = Math.floor((dec31.getTime() - week1Start.getTime()) / 86_400_000);
    return Math.floor(diffDays / 7) + 1;
}

const groupMenusByBreakTime = (menus: DayMenu[], shifts: Shift[]): MenuGroup[] => {
    const groups: Map<string, DayMenu[]> = new Map();
    const shiftMap = new Map(shifts.map((s) => [s.id, s]));

    menus.forEach((menu) => {
        const shift = menu.shiftId ? shiftMap.get(menu.shiftId) : null;
        const key =
            shift?.breakStartTime && shift?.breakEndTime
                ? `${shift.breakStartTime}–${shift.breakEndTime}`
                : menu.shiftId
                    ? `_shift_${menu.shiftId}`
                    : '_no_shift';

        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(menu);
    });

    return Array.from(groups.entries())
        .map(([key, menusInGroup]) => {
            const shiftNames = [...new Set(menusInGroup.map((m) => m.shiftName).filter(Boolean))] as string[];
            const shiftIds = [...new Set(menusInGroup.map((m) => m.shiftId).filter(Boolean))] as string[];
            return {
                key,
                label: key.startsWith('_') ? shiftNames[0] || 'Menu' : key,
                shiftNames,
                shiftIds,
                menus: menusInGroup,
                isGrouped: !key.startsWith('_'),
            };
        })
        .sort((a, b) => {
            const timeA = a.key.startsWith('_') ? '99:99' : a.key;
            const timeB = b.key.startsWith('_') ? '99:99' : b.key;
            return timeA.localeCompare(timeB);
        });
};

export default function FoodMenuPage() {
    const navigate = useNavigate();
    const { user, isLoading: authLoading } = useAuth();
    const [weekData, setWeekData] = useState<{
        week: number;
        year: number;
        weekStart: string;
        weekEnd: string;
        shifts: Shift[];
        dailyMenus: DailyMenuData[];
    } | null>(null);
    const [loading, setLoading] = useState(true);
    const [selectedWeek, setSelectedWeek] = useState<{ week: number; year: number } | null>(null);
    const [selectedDayFilter, setSelectedDayFilter] = useState<string>('all');

    // Direct ordering state
    const canOrder = user?.role !== 'VENDOR';
    const [shiftsByDate, setShiftsByDate] = useState<Record<string, OrderableShift[]>>({});
    const [orderedDates, setOrderedDates] = useState<Set<string>>(new Set());
    const [canteens, setCanteens] = useState<Canteen[]>([]);
    const [selectedShift, setSelectedShift] = useState<string>('');
    const [selectedCanteen, setSelectedCanteen] = useState<string>('');
    const [selectedDates, setSelectedDates] = useState<string[]>([]);
    const [isOrdering, setIsOrdering] = useState(false);
    const [activeDetailDate, setActiveDetailDate] = useState<string | null>(null);
    const canteenInitializedRef = useRef(false);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const weekParam = selectedWeek ? `?week=${selectedWeek.week}&year=${selectedWeek.year}` : '';
            const res = await api.get(`/api/weekly-menu${weekParam}`);
            if (res.data) {
                setWeekData(res.data);
                if (!selectedWeek) {
                    setSelectedWeek({ week: res.data.week, year: res.data.year });
                }
            }
        } catch (error) {
            console.error('Load menu error:', error);
        } finally {
            setLoading(false);
        }
    }, [selectedWeek]);

    const loadOrderAvailability = useCallback(async () => {
        if (!canOrder) return;
        try {
            const [rangeRes, canteensRes] = await Promise.all([
                api.get('/api/shifts/for-user-range'),
                api.get('/api/canteens'),
            ]);
            const byDate: Record<string, OrderableShift[]> = rangeRes.data?.byDate || {};
            setShiftsByDate(byDate);
            setCanteens(canteensRes.data?.canteens || []);

            // Pick a sensible default shift if none selected yet
            setSelectedShift((prev) => {
                if (prev) return prev;
                for (const list of Object.values(byDate)) {
                    const avail = list.find((s) => s.canOrder);
                    if (avail) return avail.id;
                }
                const firstList = Object.values(byDate)[0];
                return firstList?.[0]?.id || '';
            });
        } catch {
            // Non-blocking: menu viewing still works even if availability fetch fails
        }
    }, [canOrder]);

    const loadWeekOrders = useCallback(async () => {
        if (!canOrder || !weekData) return;
        try {
            const startDate = formatOrderDate(weekData.weekStart);
            const endDate = formatOrderDate(weekData.weekEnd);
            const res = await api.get('/api/orders/my-orders', {
                params: { startDate, endDate, limit: 100 },
            });
            const next = new Set<string>();
            for (const o of res.data?.orders || []) {
                if (o.status !== 'CANCELLED') {
                    next.add(formatOrderDate(o.orderDate));
                }
            }
            setOrderedDates(next);
        } catch {
            // Non-blocking
        }
    }, [canOrder, weekData]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        loadOrderAvailability();
    }, [loadOrderAvailability]);

    useEffect(() => {
        loadWeekOrders();
    }, [loadWeekOrders]);

    // Initialize default canteen (respecting preferredCanteenId lock)
    useEffect(() => {
        if (canteens.length > 0 && !authLoading && !canteenInitializedRef.current) {
            canteenInitializedRef.current = true;
            if (user?.preferredCanteenId) {
                const preferred = canteens.find((c) => c.id === user.preferredCanteenId);
                if (preferred) {
                    setSelectedCanteen(preferred.id);
                    return;
                }
            }
            setSelectedCanteen(canteens[0].id);
        }
    }, [canteens, authLoading, user?.preferredCanteenId]);

    const handleAvailabilityRefresh = useCallback(() => {
        loadOrderAvailability();
        loadWeekOrders();
    }, [loadOrderAvailability, loadWeekOrders]);

    useSSERefresh(MENU_EVENTS, loadData);
    useSSERefresh([...ORDER_EVENTS, ...HOLIDAY_EVENTS, ...SHIFT_EVENTS, ...SETTINGS_EVENTS], handleAvailabilityRefresh);

    const navigateWeek = (direction: number) => {
        if (!selectedWeek) return;
        let newWeek = selectedWeek.week + direction;
        let newYear = selectedWeek.year;
        const maxWeeksCurrent = getUSWeeksInYear(newYear);
        if (newWeek < 1) {
            newYear--;
            newWeek = getUSWeeksInYear(newYear);
        } else if (newWeek > maxWeeksCurrent) {
            newWeek = 1;
            newYear++;
        }
        setSelectedWeek({ week: newWeek, year: newYear });
        setSelectedDayFilter('all');
    };

    const todayKey = getLocalDateString();

    const isDateBlacklistedFor = useCallback(
        (dateStr: string) => {
            if (!user?.isBlacklisted) return false;
            if (!user.blacklistEndDate) return true;
            const endKey = formatOrderDate(user.blacklistEndDate);
            if (endKey > todayKey) return true;
            return dateStr <= endKey;
        },
        [user?.isBlacklisted, user?.blacklistEndDate, todayKey]
    );

    const toggleDateSelection = useCallback((dateStr: string) => {
        setSelectedDates((prev) =>
            prev.includes(dateStr) ? prev.filter((d) => d !== dateStr) : [...prev, dateStr].sort()
        );
    }, []);

    const isCanteenDisabled = useCallback(
        (canteen: Canteen): { disabled: boolean; note: string } => {
            if (user?.preferredCanteenId && user.preferredCanteenId !== canteen.id) {
                return { disabled: true, note: 'Terkunci sesuai lokasi kerja' };
            }
            if (
                selectedShift &&
                canteen.canteenShifts &&
                canteen.canteenShifts.length > 0 &&
                !canteen.canteenShifts.some((cs) => cs.shift.id === selectedShift)
            ) {
                return { disabled: true, note: 'Tidak melayani shift ini' };
            }
            if (canteen.capacity) {
                return { disabled: false, note: `Kuota ${canteen.capacity} porsi` };
            }
            return { disabled: false, note: canteen.location || 'Tersedia' };
        },
        [selectedShift, user?.preferredCanteenId]
    );

    const canteenOptions: MenuDetailCanteenOption[] = useMemo(
        () =>
            canteens.map((c) => {
                const status = isCanteenDisabled(c);
                return {
                    id: c.id,
                    name: c.name,
                    disabled: status.disabled,
                    note: status.note,
                };
            }),
        [canteens, isCanteenDisabled]
    );

    const activeDayShifts: MenuDetailShiftOption[] = useMemo(() => {
        if (!activeDetailDate) return [];
        const dayShifts = shiftsByDate[activeDetailDate];
        if (!dayShifts || dayShifts.length === 0) return [];
        if (dayShifts.every((s) => !!s.holiday)) return [];
        return dayShifts.map((s) => ({
            id: s.id,
            name: s.name,
            startTime: s.startTime,
            endTime: s.endTime,
            breakStartTime: s.breakStartTime,
            breakEndTime: s.breakEndTime,
            canOrder: s.canOrder,
        }));
    }, [activeDetailDate, shiftsByDate]);

    const activeCanteenObj = useMemo(
        () => canteens.find((c) => c.id === selectedCanteen),
        [canteens, selectedCanteen]
    );
    const canteenValidation = activeCanteenObj ? isCanteenDisabled(activeCanteenObj) : { disabled: true, note: '' };
    const canSubmitFromCart =
        !!selectedShift &&
        !(canteens.length > 0 && (!selectedCanteen || canteenValidation.disabled));

    const activeShiftName = useMemo(() => {
        for (const list of Object.values(shiftsByDate)) {
            const match = list.find((s) => s.id === selectedShift);
            if (match) return match.name;
        }
        return weekData?.shifts.find((s) => s.id === selectedShift)?.name || '';
    }, [shiftsByDate, selectedShift, weekData?.shifts]);

    const handleDirectOrder = async () => {
        if (!selectedShift) {
            toast.error('Pilih shift terlebih dahulu');
            return;
        }
        if (selectedDates.length === 0) {
            toast.error('Pilih minimal satu tanggal');
            return;
        }
        setIsOrdering(true);
        try {
            const orders = selectedDates.map((date) => ({ date, shiftId: selectedShift }));
            const res = await api.post('/api/orders/bulk', {
                orders,
                canteenId: selectedCanteen || null,
            });
            const { successCount = 0, failedCount = 0 } = res.data?.summary || {};
            if (successCount > 0) {
                toast.success(`Berhasil membuat ${successCount} pesanan!`);
            }
            if (failedCount > 0) {
                toast.error(`${failedCount} pesanan gagal dibuat`);
            }
            setSelectedDates([]);
            setActiveDetailDate(null);
            loadOrderAvailability();
            loadWeekOrders();
        } catch (error: unknown) {
            const err = error as { response?: { data?: { error?: string } } };
            toast.error(err.response?.data?.error || 'Gagal membuat pesanan');
        } finally {
            setIsOrdering(false);
        }
    };

    // Auto-switch canteen when switching shift if current canteen does not serve it (and isn't locked)
    useEffect(() => {
        if (authLoading || user?.preferredCanteenId || canteens.length === 0 || !selectedShift) return;
        const current = canteens.find((c) => c.id === selectedCanteen);
        const isCurrentInvalid =
            !current ||
            (current.canteenShifts &&
                current.canteenShifts.length > 0 &&
                !current.canteenShifts.some((cs) => cs.shift.id === selectedShift));
        if (!isCurrentInvalid) return;
        const firstValid = canteens.find(
            (c) =>
                !c.canteenShifts ||
                c.canteenShifts.length === 0 ||
                c.canteenShifts.some((cs) => cs.shift.id === selectedShift)
        );
        if (firstValid && firstValid.id !== selectedCanteen) {
            setSelectedCanteen(firstValid.id);
        }
    }, [authLoading, canteens, selectedShift, selectedCanteen, user?.preferredCanteenId]);

    // Prune selected dates that became invalid after SSE/cutoff/holiday/order refresh
    useEffect(() => {
        if (Object.keys(shiftsByDate).length === 0 || selectedDates.length === 0) return;
        const next = selectedDates.filter((dateStr) => {
            if (orderedDates.has(dateStr) || isDateBlacklistedFor(dateStr)) return false;
            const dayShifts = shiftsByDate[dateStr];
            if (!dayShifts) return false;
            if (!selectedShift) return dayShifts.some((s) => s.canOrder);
            return !!dayShifts.find((s) => s.id === selectedShift)?.canOrder;
        });
        if (next.length !== selectedDates.length) {
            setSelectedDates(next);
        }
    }, [shiftsByDate, orderedDates, selectedDates, selectedShift, isDateBlacklistedFor]);

    const openMenuModalForDate = (dateKey: string, preferredShiftIds?: string[]) => {
        const dayShifts = shiftsByDate[dateKey] || [];
        if (selectedDates.length === 0 && dayShifts.length > 0) {
            const currentOpen = dayShifts.some((s) => s.id === selectedShift && s.canOrder);
            if (!currentOpen) {
                const matchingAvail =
                    preferredShiftIds && preferredShiftIds.length > 0
                        ? dayShifts.find((s) => s.canOrder && preferredShiftIds.includes(s.id))
                        : undefined;
                const fallbackAvail = dayShifts.find((s) => s.canOrder) || dayShifts[0];
                const nextShift = matchingAvail || fallbackAvail;
                if (nextShift) setSelectedShift(nextShift.id);
            } else if (preferredShiftIds && preferredShiftIds.length > 0) {
                const matchingAvail = dayShifts.find(
                    (s) => s.canOrder && preferredShiftIds.includes(s.id)
                );
                if (matchingAvail) setSelectedShift(matchingAvail.id);
            }
        } else if (!selectedShift && dayShifts.length > 0) {
            const firstAvail = dayShifts.find((s) => s.canOrder) || dayShifts[0];
            if (firstAvail) setSelectedShift(firstAvail.id);
        }
        setActiveDetailDate(dateKey);
    };

    const allowedShiftIds = useMemo(() => {
        if (!canOrder) return null;
        const ids = new Set<string>();
        for (const list of Object.values(shiftsByDate)) {
            for (const s of list) {
                ids.add(s.id);
            }
        }
        return ids.size > 0 ? ids : null;
    }, [canOrder, shiftsByDate]);

    const allowedShiftLabels = useMemo(() => {
        if (!allowedShiftIds || !weekData) return '';
        const matched = weekData.shifts.filter((s) => allowedShiftIds.has(s.id));
        if (matched.length === 0 || matched.length === weekData.shifts.length) return '';
        return matched.map((s) => `${s.name} (${s.startTime}–${s.endTime})`).join(', ');
    }, [allowedShiftIds, weekData]);

    const filteredDailyMenus = useMemo(() => {
        if (!weekData) return [];
        if (!allowedShiftIds) return weekData.dailyMenus;
        return weekData.dailyMenus.map((day) => ({
            ...day,
            menus: day.menus.filter((m) => !m.shiftId || allowedShiftIds.has(m.shiftId)),
        }));
    }, [weekData, allowedShiftIds]);

    const visibleDays = useMemo(() => {
        if (selectedDayFilter === 'all') return filteredDailyMenus;
        return filteredDailyMenus.filter((d) => formatOrderDate(d.date) === selectedDayFilter);
    }, [filteredDailyMenus, selectedDayFilter]);

    const handleSelectShift = useCallback(
        (shiftId: string) => {
            setSelectedShift(shiftId);
            if (selectedDates.length === 0) return;
            const next = selectedDates.filter((dateStr) => {
                const dayShifts = shiftsByDate[dateStr] || [];
                const shiftInfo = dayShifts.find((s) => s.id === shiftId);
                return !!shiftInfo?.canOrder;
            });
            const removedCount = selectedDates.length - next.length;
            if (removedCount > 0) {
                setSelectedDates(next);
                let shiftName = 'shift terpilih';
                for (const list of Object.values(shiftsByDate)) {
                    const match = list.find((s) => s.id === shiftId);
                    if (match) {
                        shiftName = match.name;
                        break;
                    }
                }
                toast(`${removedCount} tanggal dihapus karena lewat batas waktu/libur untuk ${shiftName}`);
            }
        },
        [selectedDates, shiftsByDate]
    );

    const detailDays: MenuDetailDay[] = useMemo(() => {
        return filteredDailyMenus.map((day) => {
            const dateKey = formatOrderDate(day.date);
            const dayShifts = shiftsByDate[dateKey] || [];
            const hasOrder = orderedDates.has(dateKey);
            const shiftInfo = selectedShift ? dayShifts.find((s) => s.id === selectedShift) : undefined;
            const fulldayHoliday = dayShifts.find((s) => s.holiday?.isFullday)?.holiday;
            const canOrderForShift = selectedShift
                ? !!shiftInfo?.canOrder
                : dayShifts.some((s) => s.canOrder);
            const holidayName = shiftInfo?.holiday?.name || fulldayHoliday?.name || null;
            const { formatted, chipLabel } = formatShortDate(day.date);

            return {
                date: dateKey,
                dayName: day.dayName,
                formatted,
                chipLabel,
                isToday: dateKey === todayKey,
                hasOrder,
                canOrder: canOrderForShift,
                isBlocked: isDateBlacklistedFor(dateKey),
                holidayName,
                menus: day.menus,
            };
        });
    }, [filteredDailyMenus, shiftsByDate, orderedDates, todayKey, isDateBlacklistedFor, selectedShift]);

    const totalMenusThisWeek = useMemo(
        () => filteredDailyMenus.reduce((sum, d) => sum + d.menus.length, 0),
        [filteredDailyMenus]
    );

    if (loading && !weekData) {
        return (
            <div className="w-full space-y-4">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={4} />
                <SkeletonCard lines={4} />
            </div>
        );
    }

    return (
        <div className={`w-full space-y-[18px] ${canOrder && selectedDates.length > 0 ? 'pb-24' : ''}`}>
            <PageHeader
                title="Lihat menu"
                subtitle={
                    weekData
                        ? `Minggu ${weekData.week}, ${weekData.year} · ${formatIndoDate(weekData.weekStart)}–${formatIndoDate(weekData.weekEnd)}${allowedShiftLabels ? ` · Shift: ${allowedShiftLabels}` : ''}`
                        : 'Jadwal menu mingguan'
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="inline-flex items-center border border-[#e7e5e4] bg-[#fff] rounded-[10px] h-[38px]">
                            <button
                                type="button"
                                aria-label="Minggu sebelumnya"
                                onClick={() => navigateWeek(-1)}
                                className="w-[38px] h-9 border-0 bg-transparent cursor-pointer text-[16px] text-[#44403c] hover:bg-[#fafaf9] rounded-l-[10px]"
                            >
                                ‹
                            </button>
                            <span className="px-3 text-[13px] font-semibold text-[#1c1917] border-x border-[#f0efed] leading-9 tabular-nums">
                                Minggu {selectedWeek?.week || '-'}
                            </span>
                            <button
                                type="button"
                                aria-label="Minggu berikutnya"
                                onClick={() => navigateWeek(1)}
                                className="w-[38px] h-9 border-0 bg-transparent cursor-pointer text-[16px] text-[#44403c] hover:bg-[#fafaf9] rounded-r-[10px]"
                            >
                                ›
                            </button>
                        </div>

                        {canOrder && (
                            <Button
                                variant="secondary"
                                onClick={() => navigate('/')}
                                leftIcon={<ShoppingBag className="w-4 h-4" aria-hidden="true" />}
                            >
                                Halaman pesan
                            </Button>
                        )}
                    </div>
                }
            />

            {/* Day Filter Strip */}
            {weekData && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    <button
                        type="button"
                        onClick={() => setSelectedDayFilter('all')}
                        className={[
                            'flex-shrink-0 px-3.5 py-2 rounded-[11px] text-[12.5px] font-bold transition-colors cursor-pointer flex items-center gap-1.5',
                            selectedDayFilter === 'all'
                                ? 'bg-[#1c1917] text-[#fff] border border-[#1c1917]'
                                : 'bg-[#fff] text-[#57534e] border border-[#e7e5e4] hover:border-[#d6d3d1]',
                        ].join(' ')}
                    >
                        <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Semua hari</span>
                        <span
                            className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
                                selectedDayFilter === 'all'
                                    ? 'bg-white/20 text-white'
                                    : 'bg-[#f5f5f4] text-[#78716c]'
                            }`}
                        >
                            {totalMenusThisWeek}
                        </span>
                    </button>

                    {filteredDailyMenus.map((day) => {
                        const dateKey = formatOrderDate(day.date);
                        const isToday = dateKey === todayKey;
                        const active = selectedDayFilter === dateKey;
                        const hasMenu = day.menus.length > 0;
                        const inCart = selectedDates.includes(dateKey);

                        return (
                            <button
                                key={day.date}
                                type="button"
                                onClick={() => setSelectedDayFilter(dateKey)}
                                className={[
                                    'flex-shrink-0 px-3 py-1.5 rounded-[11px] transition-colors cursor-pointer flex items-center gap-2',
                                    active
                                        ? 'bg-[#fffbeb] text-[#92400e] border-2 border-[#f59e0b]'
                                        : isToday
                                            ? 'bg-[#fffbeb]/60 text-[#1c1917] border border-[#fde68a] hover:border-[#f59e0b]'
                                            : 'bg-[#fff] text-[#44403c] border border-[#e7e5e4] hover:border-[#d6d3d1]',
                                ].join(' ')}
                            >
                                <span className="text-[11.5px] font-semibold">
                                    {DOW_SHORT[day.dayOfWeek] || day.dayName.slice(0, 3)}
                                </span>
                                <span className="text-[13px] font-extrabold tabular-nums">
                                    {getDayNumber(day.date)}
                                </span>
                                <span
                                    aria-label={
                                        inCart
                                            ? 'Di keranjang'
                                            : hasMenu
                                                ? `${day.menus.length} menu`
                                                : 'Belum ada menu'
                                    }
                                    className={`w-2 h-2 rounded-full ${
                                        inCart
                                            ? 'bg-[#f59e0b]'
                                            : hasMenu
                                                ? 'bg-[#16a34a]'
                                                : 'bg-[#d6d3d1]'
                                    }`}
                                />
                            </button>
                        );
                    })}
                </div>
            )}

            {weekData && (
                <div className="space-y-3.5">
                    {visibleDays.map((day) => {
                        const dateKey = formatOrderDate(day.date);
                        const isToday = dateKey === todayKey;
                        const dayShifts = shiftsByDate[dateKey] || [];
                        const hasOrder = orderedDates.has(dateKey);
                        const hasAvail = dayShifts.some((s) => s.canOrder);
                        const blocked = isDateBlacklistedFor(dateKey);
                        const holidayName = dayShifts[0]?.holiday?.name;
                        const inCart = selectedDates.includes(dateKey);
                        const groups = groupMenusByBreakTime(day.menus, weekData.shifts);

                        const statusBadge = !canOrder
                            ? null
                            : inCart
                                ? { label: 'Dipilih', cls: 'bg-[#f59e0b] text-[#1c1917]' }
                                : hasOrder
                                    ? { label: 'Sudah dipesan', cls: 'bg-[#dcfce7] text-[#15803d]' }
                                    : blocked
                                        ? { label: 'Diblokir', cls: 'bg-[#fee2e2] text-[#991b1b]' }
                                        : holidayName
                                            ? { label: 'Libur', cls: 'bg-[#fee2e2] text-[#991b1b]' }
                                            : hasAvail
                                                ? { label: 'Tersedia', cls: 'bg-[#f5f5f4] text-[#57534e]' }
                                                : { label: 'Lewat batas', cls: 'bg-[#f5f5f4] text-[#78716c]' };

                        return (
                            <Card
                                key={day.date}
                                padding="none"
                                className={`overflow-hidden ${
                                    inCart
                                        ? 'border-2 border-[#f59e0b]'
                                        : isToday
                                            ? 'border-2 border-[#fde68a]'
                                            : ''
                                }`}
                            >
                                <div
                                    className={`px-4 md:px-5 py-3 flex flex-wrap items-center justify-between gap-2 border-b ${
                                        inCart
                                            ? 'bg-[#fef3c7]/60 border-[#fde68a]'
                                            : isToday
                                                ? 'bg-[#fffbeb] border-[#fef3c7]'
                                                : 'bg-[#fafaf9] border-[#f0efed]'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-[14.5px] text-[#1c1917]">
                                            {day.dayName}
                                        </span>
                                        <span className="text-[13px] text-[#78716c] font-medium">
                                            · {formatIndoDate(day.date)}
                                        </span>
                                        {isToday && <Badge variant="warning">Hari ini</Badge>}
                                        {statusBadge && (
                                            <span
                                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadge.cls}`}
                                            >
                                                {inCart && <Check className="w-3 h-3" aria-hidden="true" />}
                                                {statusBadge.label}
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {groups.length > 0 && (
                                            <span className="text-[11.5px] font-semibold text-[#57534e] bg-[#fff] border border-[#e7e5e4] rounded-full px-2.5 py-0.5 tabular-nums">
                                                {day.menus.length} menu
                                            </span>
                                        )}
                                        {canOrder && !hasOrder && hasAvail && !blocked && (
                                            <Button
                                                variant={inCart ? 'secondary' : 'primary'}
                                                size="sm"
                                                onClick={() => openMenuModalForDate(dateKey)}
                                                leftIcon={
                                                    inCart ? (
                                                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                                    ) : (
                                                        <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                                                    )
                                                }
                                            >
                                                {inCart ? 'Di keranjang' : 'Pesan'}
                                            </Button>
                                        )}
                                    </div>
                                </div>

                                {groups.length > 0 ? (
                                    <div className="p-4 md:p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                                        {groups.map((group) => {
                                            const displayMenu = group.menus[0];
                                            return (
                                                <div
                                                    key={group.key}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => openMenuModalForDate(dateKey, group.shiftIds)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            openMenuModalForDate(dateKey, group.shiftIds);
                                                        }
                                                    }}
                                                    className={[
                                                        'group flex flex-col rounded-[13px] bg-[#fff] overflow-hidden text-left cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]',
                                                        inCart
                                                            ? 'border-2 border-[#f59e0b] shadow-sm'
                                                            : 'border border-[#e7e5e4] hover:border-[#f59e0b]/70 hover:shadow-sm',
                                                    ].join(' ')}
                                                >
                                                    {/* Visual Food Header */}
                                                    <div className="relative h-44 bg-[#fafaf9] overflow-hidden border-b border-[#f0efed]">
                                                        {displayMenu.menuItem.imageUrl ? (
                                                            <>
                                                                <img
                                                                    src={displayMenu.menuItem.imageUrl}
                                                                    alt={displayMenu.menuItem.name}
                                                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                                                />
                                                                <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-semibold backdrop-blur-sm">
                                                                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                                                                    Lihat detail
                                                                </span>
                                                            </>
                                                        ) : (
                                                            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#fffbeb] to-[#fef3c7]/50 text-[#d97706]">
                                                                <UtensilsCrossed className="w-8 h-8 opacity-75" aria-hidden="true" />
                                                                <span className="text-[11px] font-medium text-[#b45309]/80">
                                                                    Foto belum tersedia
                                                                </span>
                                                            </div>
                                                        )}

                                                        {displayMenu.menuItem.category && (
                                                            <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-white/95 text-[#1c1917] text-[11px] font-bold shadow-sm">
                                                                {displayMenu.menuItem.category}
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Menu Details */}
                                                    <div className="p-3.5 flex-1 flex flex-col gap-2">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#fef3c7] text-[#92400e] text-[11px] rounded-full font-bold tabular-nums">
                                                                <Clock className="w-3 h-3" aria-hidden="true" />
                                                                {group.label}
                                                            </span>
                                                            {group.isGrouped && group.shiftNames.length > 0 && (
                                                                <span className="inline-block px-2 py-0.5 bg-[#f5f5f4] text-[#57534e] text-[11px] rounded-full font-medium">
                                                                    {group.shiftNames.join(' · ')}
                                                                </span>
                                                            )}
                                                        </div>

                                                        <h3 className="m-0 font-bold text-[15px] text-[#1c1917] leading-snug">
                                                            {displayMenu.menuItem.name}
                                                        </h3>

                                                        <div className="flex items-center gap-1.5">
                                                            {displayMenu.menuItem.ratingCount &&
                                                            displayMenu.menuItem.ratingCount > 0 &&
                                                            displayMenu.menuItem.avgRating !== null &&
                                                            displayMenu.menuItem.avgRating !== undefined ? (
                                                                <span
                                                                    title={`Rata-rata ${displayMenu.menuItem.avgRating} dari ${displayMenu.menuItem.ratingCount} ulasan`}
                                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#fffbeb] border border-[#fde68a] text-[#92400e] text-[11px] font-bold tabular-nums"
                                                                >
                                                                    <Star className="w-3 h-3 fill-[#f59e0b] text-[#f59e0b]" aria-hidden="true" />
                                                                    <span>{displayMenu.menuItem.avgRating.toFixed(1)}</span>
                                                                    <span className="font-medium text-[#b45309]">({displayMenu.menuItem.ratingCount})</span>
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center gap-1 text-[11px] text-[#a8a29e]">
                                                                    <Star className="w-3 h-3" aria-hidden="true" />
                                                                    <span>Belum ada rating</span>
                                                                </span>
                                                            )}
                                                        </div>

                                                        {displayMenu.menuItem.description && (
                                                            <p className="m-0 text-[12.5px] text-[#57534e] leading-relaxed line-clamp-3">
                                                                {displayMenu.menuItem.description}
                                                            </p>
                                                        )}

                                                        {displayMenu.notes && (
                                                            <p className="m-0 text-[11.5px] text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded-[8px] px-2.5 py-1.5">
                                                                {displayMenu.notes}
                                                            </p>
                                                        )}

                                                        <div className="mt-auto pt-2 border-t border-[#f5f5f4] flex items-center justify-between gap-2 text-[12px] text-[#78716c]">
                                                            <span className="inline-flex items-center gap-1.5 min-w-0">
                                                                <Store className="w-3.5 h-3.5 flex-shrink-0 text-[#a8a29e]" aria-hidden="true" />
                                                                <span className="truncate font-medium">
                                                                    {displayMenu.menuItem.vendor.name}
                                                                </span>
                                                            </span>
                                                            {canOrder && !hasOrder && hasAvail && !blocked && (
                                                                <span className="text-[11.5px] font-bold text-[#b45309] flex-shrink-0">
                                                                    {inCart ? 'Dipilih ✓' : 'Pilih →'}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="px-4 md:px-5 py-3 flex items-center gap-2 text-[12.5px] text-[#a8a29e]">
                                        <UtensilsCrossed className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                        <span>Belum ada menu yang dijadwalkan untuk hari ini.</span>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}

            {weekData && totalMenusThisWeek === 0 && (
                <Card>
                    <EmptyState
                        title="Belum ada menu untuk minggu ini"
                        description="Menu akan ditampilkan setelah diatur oleh admin."
                    />
                </Card>
            )}

            {/* Floating Bottom Cart Bar when dates are selected on Lihat Menu */}
            {canOrder && selectedDates.length > 0 && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-[680px] bg-[#1c1917] text-[#fff] rounded-[14px] px-4 py-3 shadow-[0_14px_36px_rgba(28,25,23,0.32)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-[10px] bg-[#f59e0b] text-[#1c1917] flex items-center justify-center flex-shrink-0">
                            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                            <div className="text-[13.5px] font-extrabold leading-tight tabular-nums">
                                {selectedDates.length} pesanan dipilih
                            </div>
                            <div className="text-[11.5px] text-[#d6d3d1] truncate">
                                {[activeShiftName, activeCanteenObj?.name].filter(Boolean).join(' · ') || 'Siap dipesan'}
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                        <button
                            type="button"
                            aria-label="Hapus semua pilihan"
                            onClick={() => setSelectedDates([])}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] border border-white/15 bg-transparent text-[#d6d3d1] hover:text-white hover:bg-white/10 text-[12px] font-semibold cursor-pointer"
                        >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            Hapus
                        </button>
                        <Button
                            variant="primary"
                            size="sm"
                            disabled={!canSubmitFromCart || isOrdering}
                            loading={isOrdering}
                            loadingText="Memproses…"
                            onClick={handleDirectOrder}
                        >
                            Pesan {selectedDates.length} hari
                        </Button>
                    </div>
                </div>
            )}

            {/* Shared E-Commerce Menu Detail & Direct Order Modal */}
            <MenuDetailModal
                days={detailDays}
                activeDate={activeDetailDate}
                onChangeDate={setActiveDetailDate}
                onClose={() => setActiveDetailDate(null)}
                selectedDates={selectedDates}
                onToggleDate={toggleDateSelection}
                onSubmitOrder={handleDirectOrder}
                isOrdering={isOrdering}
                canUserOrder={canOrder}
                canSubmitOrder={canSubmitFromCart}
                activeShiftLabel={activeShiftName || undefined}
                activeCanteenLabel={activeCanteenObj?.name}
                allowShiftCanteenEdit={true}
                shifts={activeDayShifts}
                selectedShiftId={selectedShift}
                onSelectShift={handleSelectShift}
                canteens={canteenOptions}
                selectedCanteenId={selectedCanteen}
                onSelectCanteen={setSelectedCanteen}
            />
        </div>
    );
}
