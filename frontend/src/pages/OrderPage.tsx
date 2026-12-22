import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import OrderBarcode from '../components/OrderBarcode';
import { useAuth, api } from '../contexts/AuthContext';
import {
    useSSERefresh,
    ORDER_EVENTS,
    USER_EVENTS,
    HOLIDAY_EVENTS,
    SHIFT_EVENTS,
    SETTINGS_EVENTS,
    MENU_EVENTS,
} from '../contexts/SSEContext';
import {
    AlertTriangle,
    CheckCircle2,
    Clock,
    Download,
    XCircle,
    Check,
    X,
    Ban,
    QrCode,
    Star,
    UtensilsCrossed,
    Store,
    ZoomIn,
    CalendarDays,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { getLocalDateString, addDays, formatOrderDate } from '../utils/dateHelpers';
import { Button, Card, PageHeader, Badge, Modal, SkeletonCard, Textarea } from '../components/ui';
import { MenuDetailModal, MenuDetailDay } from '../components/order/MenuDetailModal';

interface Shift {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    breakStartTime?: string | null;
    breakEndTime?: string | null;
    canOrder: boolean;
    cutoffTime: string;
    minutesUntilCutoff: number;
    holiday?: {
        name: string;
        isFullday: boolean;
    } | null;
}

interface Order {
    id: string;
    qrCode: string;
    status: string;
    shift: Shift;
    orderDate: string;
    qrCodeImage?: string;
    canteen?: {
        id: string;
        name: string;
        location?: string | null;
    } | null;
    menu?: DailyMenuPreview | null;
    menus?: DailyMenuPreview[];
}

interface DateInfo {
    date: string;
    dowShort: string;
    dayNum: string;
    monthShort: string;
    formatted: string;
    dayName: string;
    isToday: boolean;
    shifts: Shift[];
    hasOrder: boolean;
    existingOrder?: Order | null;
}

interface BulkOrderResult {
    success: Array<{ date: string; order: Order }>;
    failed: Array<{ date: string; shiftId: string; reason: string }>;
    summary: { total: number; successCount: number; failedCount: number };
}

interface Canteen {
    id: string;
    name: string;
    location: string | null;
    capacity?: number | null;
    canteenShifts?: Array<{
        capacity?: number | null;
        shift: { id: string; name: string };
    }>;
}

interface DailyMenuPreview {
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
        avgRating?: number | null;
        ratingCount?: number;
        vendor?: {
            id: string;
            name: string;
            logoUrl?: string | null;
        } | null;
    };
}

const DOW_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DOW_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];

function parseDateParts(dateStr: string) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const localDt = new Date(y, m - 1, d);
    const dowIdx = localDt.getDay();
    return {
        dowShort: DOW_SHORT[dowIdx],
        dayName: DOW_LONG[dowIdx],
        dayNum: String(d),
        monthShort: MONTH_SHORT[m - 1] || '',
        formatted: `${d} ${MONTH_SHORT[m - 1] || ''} ${y}`,
        chipLabel: `${DOW_SHORT[dowIdx]} ${d} ${MONTH_SHORT[m - 1] || ''}`,
    };
}

function getGreeting(): string {
    const hr = new Date().getHours();
    if (hr < 11) return 'Selamat pagi,';
    if (hr < 15) return 'Selamat siang,';
    if (hr < 18) return 'Selamat sore,';
    return 'Selamat malam,';
}

function getInitials(name?: string): string {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
}

export default function OrderPage() {
    const { user, refreshUser, isLoading: authLoading } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const preselectDateRef = useRef<string | null>(searchParams.get('date'));
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [selectedShift, setSelectedShift] = useState<string>('');
    const [canteens, setCanteens] = useState<Canteen[]>([]);
    const [selectedCanteen, setSelectedCanteen] = useState<string>('');

    const [selectedDate, setSelectedDate] = useState<string>(getLocalDateString());
    const [maxOrderDaysAhead, setMaxOrderDaysAhead] = useState(7);
    const [todayOrder, setTodayOrder] = useState<Order | null>(null);
    const serverTimeRef = useRef<{ serverMs: number; clientMs: number } | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isOrdering, setIsOrdering] = useState(false);

    const [selectedDates, setSelectedDates] = useState<string[]>([]);
    const [availableDates, setAvailableDates] = useState<DateInfo[]>([]);
    const [bulkResult, setBulkResult] = useState<BulkOrderResult | null>(null);
    const [menusByDate, setMenusByDate] = useState<Record<string, DailyMenuPreview[]>>({});
    const [menusLoading, setMenusLoading] = useState(false);
    const [activeDetailDate, setActiveDetailDate] = useState<string | null>(null);
    const fetchedMenuDatesRef = useRef<Set<string>>(new Set());

    // Cancel & QR modals
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [cancelReason, setCancelReason] = useState('');
    const [isCancelling, setIsCancelling] = useState(false);
    const [showQrModal, setShowQrModal] = useState(false);

    const canteenInitializedRef = useRef(false);
    const maxOrderDaysAheadRef = useRef(maxOrderDaysAhead);
    useEffect(() => {
        maxOrderDaysAheadRef.current = maxOrderDaysAhead;
    }, [maxOrderDaysAhead]);

    const loadData = useCallback(async () => {
        try {
            const [shiftsRes, orderRes, settingsRes, canteensRes] = await Promise.all([
                api.get(`/api/shifts/for-user?date=${selectedDate}`),
                api.get(`/api/orders/today?date=${selectedDate}`),
                api.get('/api/settings'),
                api.get('/api/canteens'),
            ]);
            const loadedShifts: Shift[] = shiftsRes.data.shifts || [];
            if (shiftsRes.data.serverTime) {
                const iso = String(shiftsRes.data.serverTime);
                const wallMs = Date.parse(iso.endsWith('Z') ? iso : `${iso}Z`);
                if (!Number.isNaN(wallMs)) {
                    serverTimeRef.current = { serverMs: wallMs, clientMs: Date.now() };
                }
            }
            setShifts(loadedShifts);
            setTodayOrder(orderRes.data.order || null);
            setMaxOrderDaysAhead(settingsRes.data.maxOrderDaysAhead || 7);
            setCanteens(canteensRes.data.canteens || []);
        } catch (error) {
            console.error('Failed to load data:', error);
        } finally {
            setIsLoading(false);
        }
    }, [selectedDate]);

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

    const loadBulkData = useCallback(async () => {
        try {
            const todayStr = getLocalDateString();
            const rangeRes = await api.get('/api/shifts/for-user-range');
            const cutoffMode = rangeRes.data.cutoffMode || 'per-shift';
            const apiOrderableDates: string[] = rangeRes.data.orderableDates || [];
            const currentMaxDays = rangeRes.data.maxOrderDaysAhead ?? maxOrderDaysAheadRef.current;
            const byDate: Record<string, Shift[]> = rangeRes.data.byDate || {};

            let datesToProcess: string[] = Array.isArray(rangeRes.data.dates) && rangeRes.data.dates.length > 0
                ? rangeRes.data.dates
                : [];
            if (datesToProcess.length === 0) {
                if (cutoffMode === 'weekly' && apiOrderableDates.length > 0) {
                    datesToProcess = apiOrderableDates;
                } else {
                    for (let i = 0; i <= currentMaxDays; i++) {
                        datesToProcess.push(addDays(todayStr, i));
                    }
                }
            }

            const startDateStr = datesToProcess.length > 0 ? datesToProcess[0] : todayStr;
            const endDateStr = datesToProcess.length > 0 ? datesToProcess[datesToProcess.length - 1] : todayStr;

            const ordersRes = await api.get('/api/orders/my-orders', {
                params: { startDate: startDateStr, endDate: endDateStr, limit: 100 },
            });

            const dates: DateInfo[] = datesToProcess.map((dateStr) => {
                const dateShifts: Shift[] = byDate[dateStr] || [];
                const existingOrder = (ordersRes.data.orders || []).find(
                    (o: Order) => formatOrderDate(o.orderDate) === dateStr && o.status !== 'CANCELLED'
                );

                const parts = parseDateParts(dateStr);
                return {
                    date: dateStr,
                    dowShort: parts.dowShort,
                    dayNum: parts.dayNum,
                    monthShort: parts.monthShort,
                    formatted: parts.formatted,
                    dayName: parts.dayName,
                    isToday: dateStr === todayStr,
                    shifts: dateShifts,
                    hasOrder: !!existingOrder,
                    existingOrder,
                };
            });

            setAvailableDates(dates);
        } catch (error) {
            console.error('Failed to load bulk data:', error);
        }
    }, []);

    const loadUpcomingMenus = useCallback(async () => {
        setMenusLoading(true);
        try {
            const res = await api.get('/api/weekly-menu/upcoming?days=14');
            const days: Array<{ date: string; menus: DailyMenuPreview[] }> = res.data?.days || [];
            const nextMap: Record<string, DailyMenuPreview[]> = {};
            const seen = new Set<string>();
            for (const day of days) {
                nextMap[day.date] = day.menus || [];
                seen.add(day.date);
            }
            fetchedMenuDatesRef.current = seen;
            setMenusByDate(nextMap);
        } catch {
            // Non-blocking: menu preview stays optional if endpoint fails
        } finally {
            setMenusLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
        refreshUser();
    }, [loadData, refreshUser]);

    useEffect(() => {
        loadBulkData();
    }, [loadBulkData]);

    useEffect(() => {
        loadUpcomingMenus();
    }, [loadUpcomingMenus]);

    // Roll over selectedDate automatically when a tab stays open past midnight (24h operations)
    useEffect(() => {
        const id = window.setInterval(() => {
            const currentDay = getLocalDateString();
            if (currentDay !== selectedDate) {
                setSelectedDate(currentDay);
                loadBulkData();
                loadUpcomingMenus();
            }
        }, 60_000);
        return () => window.clearInterval(id);
    }, [selectedDate, loadBulkData, loadUpcomingMenus]);

    useEffect(() => {
        const allDateKeys = availableDates.map((d) => d.date);
        const missing = allDateKeys.filter((d) => !fetchedMenuDatesRef.current.has(d));
        if (missing.length === 0) return;
        missing.forEach((d) => fetchedMenuDatesRef.current.add(d));
        Promise.all(
            missing.map((d) =>
                api
                    .get(`/api/weekly-menu/day?date=${encodeURIComponent(d)}`)
                    .then((res) => ({ date: d, menus: (res.data?.menus || []) as DailyMenuPreview[] }))
                    .catch(() => ({ date: d, menus: [] as DailyMenuPreview[] }))
            )
        ).then((results) => {
            setMenusByDate((prev) => {
                const updated = { ...prev };
                for (const item of results) {
                    updated[item.date] = item.menus;
                }
                return updated;
            });
        });
    }, [availableDates]);

    const getShiftStatusForDate = useCallback(
        (d: DateInfo, shiftId: string) => {
            if (!shiftId) {
                const holiday = d.shifts.find((s) => s.holiday?.isFullday)?.holiday || null;
                return {
                    shiftInfo: undefined,
                    holiday,
                    canOrder: d.shifts.some((s) => s.canOrder),
                };
            }
            const shiftInfo = d.shifts.find((s) => s.id === shiftId);
            const fulldayHoliday = d.shifts.find((s) => s.holiday?.isFullday)?.holiday;
            const holiday = shiftInfo?.holiday || fulldayHoliday || null;
            return {
                shiftInfo,
                holiday,
                canOrder: shiftInfo ? shiftInfo.canOrder : false,
            };
        },
        []
    );

    // Pre-select date when navigated from FoodMenuPage via /?date=YYYY-MM-DD
    useEffect(() => {
        const target = preselectDateRef.current;
        if (!target || availableDates.length === 0) return;
        preselectDateRef.current = null;
        const match = availableDates.find((d) => d.date === target);
        if (match) {
            const openShift = selectedShift
                ? match.shifts.find((s) => s.id === selectedShift && s.canOrder) ||
                  match.shifts.find((s) => s.canOrder)
                : match.shifts.find((s) => s.canOrder);
            const blocked = user?.isBlacklisted
                ? !user.blacklistEndDate || target <= formatOrderDate(user.blacklistEndDate)
                : false;
            if (!match.hasOrder && openShift && !blocked) {
                if (openShift.id !== selectedShift) {
                    setSelectedShift(openShift.id);
                }
                setSelectedDates((prev) => (prev.includes(target) ? prev : [...prev, target].sort()));
            }
        }
        if (searchParams.has('date')) {
            const next = new URLSearchParams(searchParams);
            next.delete('date');
            setSearchParams(next, { replace: true });
        }
    }, [availableDates, selectedShift, user?.isBlacklisted, user?.blacklistEndDate, searchParams, setSearchParams]);

    const handleSSERefresh = useCallback(() => {
        loadData();
        loadBulkData();
    }, [loadData, loadBulkData]);

    useSSERefresh([...ORDER_EVENTS, ...HOLIDAY_EVENTS, ...SHIFT_EVENTS, ...SETTINGS_EVENTS], handleSSERefresh);
    useSSERefresh(MENU_EVENTS, loadUpcomingMenus);
    useSSERefresh(USER_EVENTS, () => {
        refreshUser();
        loadData();
    });

    const availableShiftsForBulk = useMemo(() => {
        const map = new Map<string, Shift>();
        for (const s of shifts) {
            if (!map.has(s.id)) map.set(s.id, s);
        }
        for (const info of availableDates) {
            for (const s of info.shifts) {
                if (!map.has(s.id)) map.set(s.id, s);
            }
        }
        const todayInfo = availableDates.find((d) => d.date === selectedDate);
        return Array.from(map.values()).map((base) => {
            const todayShift = todayInfo?.shifts.find((ds) => ds.id === base.id) || base;
            const hasOrderableDate = availableDates.some((d) =>
                d.shifts.some((ds) => ds.id === base.id && ds.canOrder)
            );
            return {
                ...base,
                canOrderToday: todayShift.canOrder,
                todayHoliday: todayShift.holiday || null,
                hasOrderableDate: availableDates.length > 0 ? hasOrderableDate : true,
            };
        });
    }, [shifts, availableDates, selectedDate]);

    // Auto-select first valid shift if current selection is empty, missing, or has no orderable dates
    useEffect(() => {
        const list = availableShiftsForBulk;
        if (list.length === 0) return;
        const current = list.find((s) => s.id === selectedShift);
        const hasAnyOrderable = list.some((s) => s.hasOrderableDate);
        if (!current || (!current.hasOrderableDate && hasAnyOrderable)) {
            const first =
                list.find((s) => s.canOrderToday) ||
                list.find((s) => s.hasOrderableDate) ||
                list[0];
            if (first && first.id !== selectedShift) setSelectedShift(first.id);
        }
    }, [availableShiftsForBulk, selectedShift]);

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

    // Prune selected dates that became invalid after SSE/cutoff/holiday refresh
    useEffect(() => {
        if (availableDates.length === 0 || selectedDates.length === 0) return;
        const next = selectedDates.filter((dateStr) => {
            const info = availableDates.find((d) => d.date === dateStr);
            if (!info || info.hasOrder) return false;
            const blocked = user?.isBlacklisted
                ? !user.blacklistEndDate || dateStr <= formatOrderDate(user.blacklistEndDate)
                : false;
            if (blocked) return false;
            return getShiftStatusForDate(info, selectedShift).canOrder;
        });
        if (next.length !== selectedDates.length) {
            setSelectedDates(next);
        }
    }, [availableDates, selectedDates, selectedShift, user?.isBlacklisted, user?.blacklistEndDate, getShiftStatusForDate]);

    const handleSelectShift = useCallback(
        (shiftId: string) => {
            setSelectedShift(shiftId);
            if (selectedDates.length === 0) return;
            const next = selectedDates.filter((dateStr) => {
                const info = availableDates.find((d) => d.date === dateStr);
                if (!info) return false;
                return getShiftStatusForDate(info, shiftId).canOrder;
            });
            const removedCount = selectedDates.length - next.length;
            if (removedCount > 0) {
                setSelectedDates(next);
                const shiftName =
                    availableShiftsForBulk.find((s) => s.id === shiftId)?.name || 'shift terpilih';
                toast(
                    `${removedCount} tanggal dihapus karena lewat batas waktu/libur untuk ${shiftName}`
                );
            }
        },
        [availableDates, availableShiftsForBulk, getShiftStatusForDate, selectedDates]
    );

    const toggleDateSelection = (dateStr: string) => {
        setSelectedDates((prev) =>
            prev.includes(dateStr) ? prev.filter((d) => d !== dateStr) : [...prev, dateStr].sort()
        );
    };

    const isDateBlacklistedFor = useCallback(
        (dateStr: string) => {
            if (!user?.isBlacklisted) return false;
            if (!user.blacklistEndDate) return true;
            const endKey = formatOrderDate(user.blacklistEndDate);
            // Matches backend blacklistMiddleware: while a blacklist is active, all orders are blocked.
            if (endKey > selectedDate) return true;
            return dateStr <= endKey;
        },
        [user?.isBlacklisted, user?.blacklistEndDate, selectedDate]
    );

    const selectAllAvailableDates = () => {
        const selectable = availableDates
            .filter(
                (d) =>
                    !d.hasOrder &&
                    getShiftStatusForDate(d, selectedShift).canOrder &&
                    !isDateBlacklistedFor(d.date)
            )
            .map((d) => d.date);
        setSelectedDates(selectable);
    };

    const clearSelection = () => setSelectedDates([]);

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

    const handleBulkOrder = async () => {
        if (!selectedShift) {
            toast.error('Pilih shift terlebih dahulu');
            return;
        }
        if (selectedDates.length === 0) {
            toast.error('Pilih minimal satu tanggal');
            return;
        }
        setIsOrdering(true);
        setBulkResult(null);
        try {
            const orders = selectedDates.map((date) => ({ date, shiftId: selectedShift }));
            const res = await api.post('/api/orders/bulk', {
                orders,
                canteenId: selectedCanteen || null,
            });
            setBulkResult(res.data);
            if (res.data.summary.successCount > 0) {
                toast.success(`Berhasil membuat ${res.data.summary.successCount} pesanan!`);
            }
            if (res.data.summary.failedCount > 0) {
                toast.error(`${res.data.summary.failedCount} pesanan gagal dibuat`);
            }
            loadData();
            loadBulkData();
            setSelectedDates([]);
            setActiveDetailDate(null);
        } catch (error: unknown) {
            const err = error as { response?: { data?: { error?: string } } };
            toast.error(err.response?.data?.error || 'Gagal membuat pesanan');
        } finally {
            setIsOrdering(false);
        }
    };

    const handleCancel = async () => {
        if (!todayOrder) return;
        if (!cancelReason.trim()) {
            toast.error('Alasan pembatalan harus diisi');
            return;
        }
        setIsCancelling(true);
        try {
            await api.post(`/api/orders/${todayOrder.id}/cancel`, { reason: cancelReason.trim() });
            setTodayOrder(null);
            setShowCancelModal(false);
            setShowQrModal(false);
            setCancelReason('');
            loadBulkData();
            toast.success('Pesanan dibatalkan');
        } catch (error: unknown) {
            const err = error as { response?: { data?: { error?: string } } };
            toast.error(err.response?.data?.error || 'Gagal membatalkan pesanan');
        } finally {
            setIsCancelling(false);
        }
    };

    const downloadBarcode = () => {
        if (!todayOrder) return;
        const svg = document.getElementById('order-barcode-svg');
        if (!svg) return;
        const svgData = new XMLSerializer().serializeToString(svg);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();
        img.onload = () => {
            canvas.width = img.width;
            canvas.height = img.height;
            ctx?.drawImage(img, 0, 0);
            const link = document.createElement('a');
            link.download = `catering-barcode-${todayOrder.qrCode}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        img.src = 'data:image/svg+xml;base64,' + btoa(svgData);
    };

    const isCancelLocked = useCallback((order: Order) => {
        const orderKey = formatOrderDate(order.orderDate);
        // Use server Fake-UTC clock (aligned with backend) when available
        const wallNowMs = serverTimeRef.current
            ? serverTimeRef.current.serverMs + (Date.now() - serverTimeRef.current.clientMs)
            : Date.now() - new Date().getTimezoneOffset() * 60_000;
        const wallNow = new Date(wallNowMs);
        const todayKey = wallNow.toISOString().slice(0, 10);
        if (orderKey < todayKey) return true;
        if (orderKey === todayKey) {
            const shiftInfo = shifts.find((s) => s.id === order.shift.id);
            if (shiftInfo && !shiftInfo.canOrder) return true;
            const [startHour, startMin] = order.shift.startTime.split(':').map(Number);
            const shiftStartMs = Date.UTC(
                wallNow.getUTCFullYear(),
                wallNow.getUTCMonth(),
                wallNow.getUTCDate(),
                startHour,
                startMin,
                0,
                0
            );
            return wallNowMs >= shiftStartMs;
        }
        return false;
    }, [shifts]);

    const getMenusForDate = useCallback(
        (dateStr: string, shiftId?: string): DailyMenuPreview[] => {
            const raw = menusByDate[dateStr] || [];
            if (!shiftId) return raw;
            const exact = raw.filter((m) => m.shiftId === shiftId);
            if (exact.length > 0) return exact;
            return raw.filter((m) => !m.shiftId);
        },
        [menusByDate]
    );

    const activeShiftObj = useMemo(
        () => availableShiftsForBulk.find((s) => s.id === selectedShift) || shifts.find((s) => s.id === selectedShift),
        [availableShiftsForBulk, shifts, selectedShift]
    );
    const activeCanteenObj = useMemo(
        () => canteens.find((c) => c.id === selectedCanteen),
        [canteens, selectedCanteen]
    );
    const canteenValidation = activeCanteenObj ? isCanteenDisabled(activeCanteenObj) : { disabled: true, note: '' };
    const canSubmitFromCart =
        !!selectedShift &&
        !(canteens.length > 0 && (!selectedCanteen || canteenValidation.disabled));
    const cantOrder =
        selectedDates.length === 0 ||
        isOrdering ||
        !canSubmitFromCart;

    const detailDays: MenuDetailDay[] = useMemo(
        () =>
            availableDates.map((d) => {
                const shiftForMenus =
                    d.hasOrder && d.existingOrder?.shift?.id
                        ? d.existingOrder.shift.id
                        : selectedShift;
                const { canOrder: canOrderForShift, holiday } = getShiftStatusForDate(d, selectedShift);
                const blocked = isDateBlacklistedFor(d.date);
                return {
                    date: d.date,
                    dayName: d.dayName,
                    formatted: d.formatted,
                    chipLabel: parseDateParts(d.date).chipLabel,
                    isToday: d.isToday,
                    hasOrder: d.hasOrder,
                    canOrder: canOrderForShift,
                    isBlocked: blocked,
                    holidayName: holiday?.name || null,
                    menus: getMenusForDate(d.date, shiftForMenus),
                };
            }),
        [availableDates, selectedShift, isDateBlacklistedFor, getMenusForDate, getShiftStatusForDate]
    );

    if (isLoading) {
        return (
            <div className="w-full space-y-4">
                <SkeletonCard lines={3} />
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-4">
                        <SkeletonCard lines={4} />
                        <SkeletonCard lines={4} />
                    </div>
                    <SkeletonCard lines={5} />
                </div>
            </div>
        );
    }

    if (bulkResult) {
        return (
            <div className="w-full space-y-5">
                <PageHeader
                    title="Hasil pemesanan"
                    subtitle={`${bulkResult.summary.successCount} berhasil, ${bulkResult.summary.failedCount} gagal`}
                />
                <Card className="space-y-5">
                    {bulkResult.success.length > 0 && (
                        <div>
                            <h2 className="m-0 mb-3 text-[14px] font-bold text-[#15803d] flex items-center gap-2">
                                <Check className="w-4 h-4" aria-hidden="true" /> Berhasil ({bulkResult.success.length})
                            </h2>
                            <div className="space-y-2">
                                {bulkResult.success.map((item) => {
                                    const p = parseDateParts(formatOrderDate(item.date));
                                    return (
                                        <div
                                            key={item.date}
                                            className="flex items-center justify-between px-3.5 py-2.5 rounded-[10px] bg-[#dcfce7] text-[#166534] text-[13.5px]"
                                        >
                                            <span className="font-semibold">
                                                {p.dayName}, {p.formatted}
                                            </span>
                                            <span className="font-bold">{item.order.shift.name}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {bulkResult.failed.length > 0 && (
                        <div>
                            <h2 className="m-0 mb-3 text-[14px] font-bold text-[#b91c1c] flex items-center gap-2">
                                <X className="w-4 h-4" aria-hidden="true" /> Gagal ({bulkResult.failed.length})
                            </h2>
                            <div className="space-y-2">
                                {bulkResult.failed.map((item, idx) => {
                                    const p = parseDateParts(formatOrderDate(item.date));
                                    return (
                                        <div
                                            key={idx}
                                            className="px-3.5 py-2.5 rounded-[10px] bg-[#fee2e2] text-[#991b1b] text-[13.5px]"
                                        >
                                            <div className="font-semibold">
                                                {p.dayName}, {p.formatted}
                                            </div>
                                            <div className="text-[12.5px] mt-0.5">{item.reason}</div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <Button
                        variant="primary"
                        size="lg"
                        className="w-full"
                        onClick={() => setBulkResult(null)}
                    >
                        Kembali ke Pemesanan
                    </Button>
                </Card>
            </div>
        );
    }

    return (
        <div className="w-full">
            {/* MOBILE HEADER BANNER (< 768px) — PesanMobile.dc.html */}
            <div className="md:hidden -mx-4 -mt-4 mb-4 bg-[#0f172a] text-[#fff] px-[18px] pt-[18px] pb-[22px]">
                <div className="flex items-center justify-between">
                    <div>
                        <div className="text-[12px] text-[#94a3b8]">{getGreeting()}</div>
                        <div className="text-[18px] font-extrabold">{user?.name}</div>
                    </div>
                    <div className="w-[38px] h-[38px] rounded-full bg-[#f59e0b] text-[#1c1917] flex items-center justify-center font-extrabold text-[14px]">
                        {getInitials(user?.name)}
                    </div>
                </div>

                {todayOrder && (() => {
                    const todayMenu =
                        todayOrder.menu || getMenusForDate(selectedDate, todayOrder.shift.id)[0] || null;
                    return (
                        <div className="mt-3.5 bg-[rgba(255,255,255,0.08)] rounded-[12px] px-3.5 py-3 flex items-center gap-3">
                            <div className="flex-1 min-w-0">
                                <div className="text-[12px] text-[#94a3b8] truncate">
                                    {formatOrderDate(todayOrder.orderDate) < selectedDate ? 'Shift malam aktif' : 'Makan hari ini'} · {todayOrder.shift.name}
                                </div>
                                <div className="text-[15px] font-bold mt-0.5 truncate">
                                    {todayOrder.shift.breakStartTime && todayOrder.shift.breakEndTime
                                        ? `${todayOrder.shift.breakStartTime}–${todayOrder.shift.breakEndTime}`
                                        : `${todayOrder.shift.startTime}–${todayOrder.shift.endTime}`}
                                    {todayOrder.canteen ? ` · Kantin ${todayOrder.canteen.name}` : ''}
                                </div>
                                {todayMenu && (
                                    <div className="text-[12px] text-[#fde68a] mt-1 flex items-center gap-1.5 truncate">
                                        <UtensilsCrossed className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                                        <span className="truncate">{todayMenu.menuItem.name}</span>
                                    </div>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowQrModal(true)}
                                className="text-[12px] font-bold text-[#1c1917] bg-[#f59e0b] rounded-full px-3 py-[7px] border-0 cursor-pointer whitespace-nowrap"
                            >
                                Lihat QR
                            </button>
                        </div>
                    );
                })()}
            </div>

            {/* Strike / Blacklist Warning Banner */}
            {user && (user.noShowCount > 0 || user.isBlacklisted) && (
                <div
                    role="alert"
                    className="mb-4 bg-[#fff7ed] border border-[#fed7aa] rounded-[14px] px-[18px] py-4 flex gap-3.5 items-start"
                >
                    <AlertTriangle className="w-[22px] h-[22px] text-[#b45309] flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="text-[13.5px] leading-relaxed text-[#1c1917]">
                        {user.isBlacklisted ? (
                            <>
                                <b>Akun sedang dibatasi.</b> Anda tidak dapat membuat atau mengubah pesanan selama masa blokir aktif{user.blacklistEndDate ? ` hingga ${formatOrderDate(user.blacklistEndDate)}` : ''}.
                            </>
                        ) : (
                            <>
                                <b>Peringatan: {user.noShowCount} strike aktif.</b> Pastikan mengambil makanan yang dipesan pada jam istirahat. Akun akan diblokir otomatis setelah mencapai batas strike.
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Desktop Today Order Card */}
            {todayOrder && (
                <Card className="hidden md:block mb-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-4">
                            {todayOrder.status === 'ORDERED' ? (
                                <div className="bg-[#fff] border border-[#e7e5e4] rounded-[10px] p-2">
                                    <OrderBarcode id="order-barcode-svg" value={todayOrder.qrCode} />
                                </div>
                            ) : (
                                <div className="w-12 h-12 rounded-[12px] bg-[#dcfce7] text-[#166534] flex items-center justify-center">
                                    <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                                </div>
                            )}
                            <div>
                                <div className="flex items-center gap-2">
                                    <h2 className="m-0 text-[15px] font-bold text-[#1c1917]">
                                        {formatOrderDate(todayOrder.orderDate) < selectedDate ? 'Shift malam aktif' : 'Pesanan hari ini'} · {todayOrder.shift.name}
                                    </h2>
                                    <Badge variant={todayOrder.status === 'PICKED_UP' ? 'success' : 'info'}>
                                        {todayOrder.status === 'PICKED_UP' ? 'Sudah diambil' : 'Menunggu'}
                                    </Badge>
                                </div>
                                <p className="m-0 mt-1 text-[13px] text-[#78716c]">
                                    Jam kerja {todayOrder.shift.startTime}–{todayOrder.shift.endTime}
                                    {todayOrder.shift.breakStartTime && todayOrder.shift.breakEndTime
                                        ? ` · istirahat ${todayOrder.shift.breakStartTime}–${todayOrder.shift.breakEndTime}`
                                        : ''}
                                    {todayOrder.canteen ? ` · Kantin ${todayOrder.canteen.name}` : ''}
                                </p>
                                {(() => {
                                    const todayMenu =
                                        todayOrder.menu || getMenusForDate(selectedDate, todayOrder.shift.id)[0] || null;
                                    if (!todayMenu) return null;
                                    return (
                                        <p className="m-0 mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded-full px-2.5 py-0.5">
                                            <UtensilsCrossed className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                                            <span>{todayMenu.menuItem.name}</span>
                                        </p>
                                    );
                                })()}
                            </div>
                        </div>

                        {todayOrder.status === 'ORDERED' && (
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={downloadBarcode}
                                    leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                                >
                                    Simpan barcode
                                </Button>
                                {!isCancelLocked(todayOrder) ? (
                                    <Button
                                        variant="danger"
                                        size="sm"
                                        onClick={() => {
                                            setCancelReason('');
                                            setShowCancelModal(true);
                                        }}
                                        leftIcon={<XCircle className="w-4 h-4" aria-hidden="true" />}
                                    >
                                        Batalkan
                                    </Button>
                                ) : (
                                    <span className="inline-flex items-center gap-1.5 text-[12px] text-[#78716c] bg-[#f5f5f4] rounded-[8px] px-3 py-1.5">
                                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                        Shift sedang berjalan
                                    </span>
                                )}
                            </div>
                        )}
                    </div>
                </Card>
            )}

            {/* Main 2-column layout (Desktop) / Single stream (Mobile) */}
            <div className="flex flex-wrap gap-6 items-start">
                <div className="flex-[999_1_520px] min-w-0 flex flex-col gap-[18px]">
                    <div className="hidden md:block">
                        <PageHeader
                            title="Pesan makanan"
                            subtitle={`Lihat menu langsung di tiap tanggal dan pilih hari yang ingin dipesan (hingga ${maxOrderDaysAhead + 1} hari ke depan).`}
                        />
                    </div>

                    {/* Step 1: Shift & Canteen (compact, drives menu filtering per shift) */}
                    <Card className="p-4 md:p-5">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div>
                                <h2 className="m-0 mb-2.5 text-[14.5px] font-bold text-[#1c1917]">
                                    <span className="text-[#b45309] mr-1">1 ·</span>Pilih shift
                                </h2>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                                    {availableShiftsForBulk.length === 0 ? (
                                        <div className="px-3.5 py-3 rounded-[11px] border border-[#fecaca] bg-[#fef2f2] text-[12.5px] text-[#991b1b]">
                                            {shifts.some((s) => s.holiday?.isFullday)
                                                ? `Hari libur (${shifts.find((s) => s.holiday)?.holiday?.name || 'Libur'}) — tidak ada shift yang tersedia.`
                                                : 'Tidak ada shift yang dapat dipesan saat ini.'}
                                        </div>
                                    ) : availableShiftsForBulk.map((s) => {
                                        const on = selectedShift === s.id;
                                        const disabled = !s.hasOrderableDate;
                                        return (
                                            <button
                                                key={s.id}
                                                type="button"
                                                aria-pressed={on}
                                                disabled={disabled}
                                                onClick={() => handleSelectShift(s.id)}
                                                className={[
                                                    'flex items-center gap-3 px-3.5 py-2.5 rounded-[11px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]',
                                                    on
                                                        ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917] cursor-pointer'
                                                        : disabled
                                                            ? 'border border-[#f0efed] bg-[#fafaf9] text-[#a8a29e] cursor-not-allowed'
                                                            : 'border border-[#e7e5e4] bg-[#fff] text-[#1c1917] hover:border-[#d6d3d1] cursor-pointer',
                                                ].join(' ')}
                                            >
                                                <span
                                                    aria-hidden="true"
                                                    className={`w-4 h-4 rounded-full flex-shrink-0 box-border ${
                                                        on
                                                            ? 'border-[5px] border-[#f59e0b] bg-[#fff]'
                                                            : 'border-2 border-[#d6d3d1] bg-transparent'
                                                    }`}
                                                />
                                                <span className="flex-1 min-w-0">
                                                    <span className="block font-bold text-[13.5px] truncate">{s.name}</span>
                                                    <span className="block text-[11.5px] text-[#78716c] mt-0.5 tabular-nums">
                                                        Kerja {s.startTime}–{s.endTime}
                                                        {s.breakStartTime && s.breakEndTime
                                                            ? ` · istirahat ${s.breakStartTime}–${s.breakEndTime}`
                                                            : ''}
                                                        {!disabled && availableDates.length > 0 && !s.canOrderToday && (
                                                            <span className="text-[#b45309] font-medium">
                                                                {s.todayHoliday ? ' · Hari ini libur' : ' · Hari ini lewat batas'}
                                                            </span>
                                                        )}
                                                    </span>
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {canteens.length > 0 && (
                                <div>
                                    <h2 className="m-0 mb-2.5 text-[14.5px] font-bold text-[#1c1917]">
                                        <span className="text-[#b45309] mr-1">2 ·</span>Pilih kantin
                                    </h2>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                                        {canteens.map((c) => {
                                            const { disabled, note } = isCanteenDisabled(c);
                                            const on = selectedCanteen === c.id && !disabled;
                                            return (
                                                <button
                                                    key={c.id}
                                                    type="button"
                                                    disabled={disabled}
                                                    aria-pressed={on}
                                                    onClick={() => !disabled && setSelectedCanteen(c.id)}
                                                    className={[
                                                        'flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-[11px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]',
                                                        on
                                                            ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917] cursor-pointer'
                                                            : disabled
                                                                ? 'border border-[#f0efed] bg-[#fafaf9] text-[#a8a29e] cursor-not-allowed'
                                                                : 'border border-[#e7e5e4] bg-[#fff] text-[#1c1917] hover:border-[#d6d3d1] cursor-pointer',
                                                    ].join(' ')}
                                                >
                                                    <span className="min-w-0">
                                                        <span className="font-bold text-[13.5px] flex items-center gap-1.5">
                                                            {disabled && user?.preferredCanteenId && user.preferredCanteenId !== c.id && (
                                                                <Ban className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                                                            )}
                                                            <span className="truncate">{c.name}</span>
                                                        </span>
                                                        <span className="block text-[11.5px] text-[#78716c] truncate mt-0.5">{note}</span>
                                                    </span>
                                                    {on && (
                                                        <span className="w-5 h-5 rounded-full bg-[#f59e0b] text-[#1c1917] flex items-center justify-center flex-shrink-0">
                                                            <Check className="w-3 h-3" aria-hidden="true" />
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    </Card>

                    {/* Step 2/3: Date Selection WITH Inline Food Menu Preview */}
                    <Card className="p-4 md:p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
                            <div>
                                <h2 className="m-0 text-[15px] font-bold text-[#1c1917] flex items-center gap-1.5">
                                    <span className="text-[#b45309]">{canteens.length > 0 ? '3 ·' : '2 ·'}</span>
                                    <span>Pilih tanggal &amp; lihat menu</span>
                                </h2>
                                <p className="m-0 mt-0.5 text-[12px] text-[#78716c]">
                                    Klik kartu hari untuk melihat foto &amp; detail menu serta memilih pesanan. Menu menyesuaikan
                                    {activeShiftObj ? ` shift ${activeShiftObj.name}` : ' shift terpilih'}.
                                </p>
                            </div>
                            <div className="flex items-center gap-3.5 text-[13px]">
                                <button
                                    type="button"
                                    onClick={selectAllAvailableDates}
                                    className="border-0 bg-transparent text-[#b45309] font-semibold cursor-pointer p-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] rounded"
                                >
                                    Pilih semua
                                </button>
                                <button
                                    type="button"
                                    onClick={clearSelection}
                                    className="border-0 bg-transparent text-[#78716c] font-medium cursor-pointer p-0 hover:text-[#1c1917] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] rounded"
                                >
                                    Hapus pilihan
                                </button>
                            </div>
                        </div>

                        {menusLoading && availableDates.length === 0 ? (
                            <SkeletonCard lines={4} />
                        ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                                {availableDates.map((d) => {
                                    const { canOrder: hasAvail, holiday } = getShiftStatusForDate(d, selectedShift);
                                    const blocked = isDateBlacklistedFor(d.date);
                                    const disabled = d.hasOrder || !hasAvail || blocked;
                                    const isMuted = !d.hasOrder && (!hasAvail || blocked);
                                    const on = selectedDates.includes(d.date);
                                    const holidayName = holiday?.name;
                                    const dayMenus = getMenusForDate(
                                        d.date,
                                        d.hasOrder && d.existingOrder?.shift?.id
                                            ? d.existingOrder.shift.id
                                            : selectedShift
                                    );

                                    const statusBadge = on
                                        ? { label: 'Dipilih', cls: 'bg-[#f59e0b] text-[#1c1917]' }
                                        : d.hasOrder
                                            ? { label: 'Sudah dipesan', cls: 'bg-[#dcfce7] text-[#15803d]' }
                                            : blocked
                                                ? { label: 'Diblokir', cls: 'bg-[#fee2e2] text-[#991b1b]' }
                                                : holidayName
                                                    ? { label: `Libur`, cls: 'bg-[#fee2e2] text-[#991b1b]' }
                                                    : !hasAvail
                                                        ? { label: 'Lewat batas', cls: 'bg-[#e7e5e4] text-[#57534e]' }
                                                        : { label: 'Tersedia', cls: 'bg-[#f5f5f4] text-[#57534e]' };

                                    return (
                                        <div
                                            key={d.date}
                                            role="button"
                                            tabIndex={0}
                                            aria-pressed={on}
                                            onClick={() => setActiveDetailDate(d.date)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    setActiveDetailDate(d.date);
                                                }
                                            }}
                                            className={[
                                                'flex flex-col rounded-[13px] overflow-hidden text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]',
                                                on
                                                    ? 'border-2 border-[#f59e0b] bg-[#fffbeb]/70 shadow-sm'
                                                    : d.hasOrder
                                                        ? 'border border-[#bbf7d0] bg-[#f0fdf4]/50 hover:border-[#86efac]'
                                                        : disabled
                                                            ? 'border border-[#e7e5e4] bg-[#f5f5f4]/80 opacity-75 hover:opacity-95 hover:border-[#d6d3d1]'
                                                            : 'border border-[#e7e5e4] bg-[#fff] hover:border-[#f59e0b]/70 hover:shadow-sm',
                                            ].join(' ')}
                                        >
                                            {/* Card Date Header */}
                                            <div
                                                className={`px-3.5 py-2.5 flex items-center justify-between gap-2 border-b ${
                                                    on
                                                        ? 'bg-[#fef3c7]/60 border-[#fde68a]'
                                                        : d.hasOrder
                                                            ? 'bg-[#dcfce7]/40 border-[#bbf7d0]'
                                                            : isMuted
                                                                ? 'bg-[#f5f5f4] border-[#e7e5e4]'
                                                                : 'bg-[#fafaf9] border-[#f0efed]'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <div
                                                        className={`w-9 h-9 rounded-[9px] flex flex-col items-center justify-center flex-shrink-0 tabular-nums ${
                                                            on
                                                                ? 'bg-[#f59e0b] text-[#1c1917]'
                                                                : d.hasOrder
                                                                    ? 'bg-[#16a34a] text-[#fff]'
                                                                    : disabled
                                                                        ? 'bg-[#d6d3d1] text-[#57534e]'
                                                                        : 'bg-[#1c1917] text-[#fff]'
                                                        }`}
                                                    >
                                                        <span className="text-[9px] font-bold uppercase leading-none opacity-85">
                                                            {d.monthShort}
                                                        </span>
                                                        <span className="text-[15px] font-extrabold leading-tight">
                                                            {d.dayNum}
                                                        </span>
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className={`text-[13px] font-bold truncate flex items-center gap-1.5 ${isMuted ? 'text-[#57534e]' : 'text-[#1c1917]'}`}>
                                                            <span>{d.dayName}</span>
                                                            {d.isToday && (
                                                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${isMuted ? 'bg-[#e7e5e4] text-[#57534e]' : 'bg-[#fef3c7] text-[#92400e]'}`}>
                                                                    Hari ini
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-[11px] text-[#78716c] truncate">
                                                            {holidayName ? `Libur: ${holidayName}` : d.formatted}
                                                        </div>
                                                    </div>
                                                </div>

                                                <span
                                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold flex-shrink-0 ${statusBadge.cls}`}
                                                >
                                                    {on && <Check className="w-3 h-3" aria-hidden="true" />}
                                                    {statusBadge.label}
                                                </span>
                                            </div>

                                            {/* Inline Food Menu Body */}
                                            <div className={`p-3 flex-1 flex flex-col justify-center ${isMuted ? 'grayscale' : ''}`}>
                                                {dayMenus.length === 0 ? (
                                                    <div className="flex items-center gap-2.5 py-2 text-[#a8a29e]">
                                                        <div className="w-10 h-10 rounded-[9px] bg-[#f5f5f4] flex items-center justify-center flex-shrink-0">
                                                            <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
                                                        </div>
                                                        <span className="text-[12px]">
                                                            {holidayName
                                                                ? 'Tidak ada layanan katering'
                                                                : 'Menu belum dijadwalkan'}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-2">
                                                        {dayMenus.map((m) => (
                                                            <div key={m.id} className="flex items-start gap-2.5">
                                                                {m.menuItem.imageUrl ? (
                                                                    <div className="relative group w-14 h-14 rounded-[9px] overflow-hidden flex-shrink-0 border border-[#e7e5e4] bg-[#fafaf9]">
                                                                        <img
                                                                            src={m.menuItem.imageUrl}
                                                                            alt={m.menuItem.name}
                                                                            className="w-full h-full object-cover"
                                                                        />
                                                                        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                                                                            <ZoomIn className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                                                                        </span>
                                                                    </div>
                                                                ) : (
                                                                    <div className="w-14 h-14 rounded-[9px] bg-[#fffbeb] border border-[#fde68a] text-[#b45309] flex items-center justify-center flex-shrink-0">
                                                                        <UtensilsCrossed className="w-5 h-5" aria-hidden="true" />
                                                                    </div>
                                                                )}

                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-[13px] font-bold text-[#1c1917] leading-snug line-clamp-2">
                                                                        {m.menuItem.name}
                                                                    </div>
                                                                    {(m.menuItem.description || m.notes) && (
                                                                        <div className="text-[11.5px] text-[#78716c] mt-0.5 line-clamp-2">
                                                                            {m.menuItem.description || m.notes}
                                                                        </div>
                                                                    )}
                                                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                                        {m.menuItem.vendor?.name && (
                                                                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#57534e]">
                                                                                <Store className="w-3 h-3 text-[#a8a29e]" aria-hidden="true" />
                                                                                <span className="truncate">{m.menuItem.vendor.name}</span>
                                                                            </span>
                                                                        )}
                                                                        {m.menuItem.category && (
                                                                            <span className="px-1.5 py-0.5 rounded bg-[#f5f5f4] text-[#57534e] text-[10px] font-semibold">
                                                                                {m.menuItem.category}
                                                                            </span>
                                                                        )}
                                                                        {m.menuItem.ratingCount &&
                                                                        m.menuItem.ratingCount > 0 &&
                                                                        m.menuItem.avgRating !== null &&
                                                                        m.menuItem.avgRating !== undefined ? (
                                                                            <span
                                                                                title={`Rata-rata ${m.menuItem.avgRating} dari ${m.menuItem.ratingCount} ulasan`}
                                                                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#fffbeb] border border-[#fde68a] text-[#92400e] text-[10px] font-bold tabular-nums"
                                                                            >
                                                                                <Star className="w-2.5 h-2.5 fill-[#f59e0b] text-[#f59e0b]" aria-hidden="true" />
                                                                                {m.menuItem.avgRating.toFixed(1)}
                                                                                <span className="font-medium text-[#b45309]">({m.menuItem.ratingCount})</span>
                                                                            </span>
                                                                        ) : (
                                                                            <span className="inline-flex items-center gap-0.5 text-[10px] text-[#a8a29e]">
                                                                                <Star className="w-2.5 h-2.5" aria-hidden="true" />
                                                                                Belum ada rating
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </Card>
                </div>

                {/* Desktop Right Summary Card */}
                <aside className="hidden md:flex flex-[1_1_300px] md:max-w-[360px] xl:max-w-[400px] w-full bg-[#fff] border border-[#e7e5e4] rounded-[14px] p-5 flex-col gap-3.5 sticky top-20">
                    <h2 className="m-0 text-[15px] font-bold text-[#1c1917]">Ringkasan pesanan</h2>
                    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2.5 text-[13px]">
                        <dt className="text-[#78716c]">Tanggal</dt>
                        <dd className="m-0 text-right font-semibold text-[#1c1917] tabular-nums">
                            {selectedDates.length ? `${selectedDates.length} hari` : 'Belum dipilih'}
                        </dd>
                        <dt className="text-[#78716c]">Shift</dt>
                        <dd className="m-0 text-right font-semibold text-[#1c1917]">
                            {activeShiftObj?.name || 'Belum dipilih'}
                        </dd>
                        <dt className="text-[#78716c]">Kantin</dt>
                        <dd className="m-0 text-right font-semibold text-[#1c1917]">
                            {activeCanteenObj?.name || 'Belum dipilih'}
                        </dd>
                    </dl>

                    {selectedDates.length > 0 && (
                        <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-0.5">
                            {selectedDates.map((d) => {
                                const parts = parseDateParts(d);
                                const primaryMenu = getMenusForDate(d, selectedShift)[0];
                                return (
                                    <div
                                        key={d}
                                        className="flex items-start justify-between gap-2 px-2.5 py-2 rounded-[9px] bg-[#fffbeb] border border-[#fde68a]"
                                    >
                                        <div className="min-w-0">
                                            <div className="text-[12px] font-bold text-[#92400e] flex items-center gap-1.5">
                                                <CalendarDays className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                                                <span>{parts.chipLabel}</span>
                                            </div>
                                            <div className="text-[11.5px] text-[#57534e] truncate mt-0.5">
                                                {primaryMenu ? primaryMenu.menuItem.name : 'Menu belum dijadwalkan'}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            aria-label={`Hapus ${parts.chipLabel}`}
                                            onClick={() => toggleDateSelection(d)}
                                            className="p-0.5 text-[#a8a29e] hover:text-[#1c1917] bg-transparent border-0 cursor-pointer flex-shrink-0"
                                        >
                                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <Button
                        variant="primary"
                        size="lg"
                        className="w-full"
                        disabled={cantOrder}
                        loading={isOrdering}
                        loadingText="Memproses…"
                        onClick={handleBulkOrder}
                    >
                        {selectedDates.length === 0
                            ? 'Pilih tanggal dulu'
                            : `Pesan ${selectedDates.length} hari`}
                    </Button>

                    <p className="m-0 text-[12px] text-[#78716c] leading-relaxed">
                        Tidak mengambil makanan yang dipesan dihitung sebagai pelanggaran. Batalkan paling lambat sebelum batas waktu shift.
                    </p>
                </aside>
            </div>

            {/* Mobile Fixed CTA Bar above bottom nav */}
            <div className="md:hidden mt-4 -mx-4 px-4 py-3 bg-[#fff] border-t border-[#e7e5e4]">
                <Button
                    variant="primary"
                    size="lg"
                    className="w-full h-[50px]"
                    disabled={cantOrder}
                    loading={isOrdering}
                    loadingText="Memproses…"
                    onClick={handleBulkOrder}
                >
                    {selectedDates.length > 0
                        ? `Pesan ${selectedDates.length} hari · ${activeShiftObj?.name || ''}`
                        : 'Pilih tanggal dulu'}
                </Button>
            </div>

            {/* Mobile QR / Today's Order Modal */}
            <Modal
                open={showQrModal && !!todayOrder}
                onClose={() => setShowQrModal(false)}
                title="Barcode pesanan hari ini"
                description={todayOrder ? `${todayOrder.shift.name} · ${todayOrder.shift.startTime}–${todayOrder.shift.endTime}` : undefined}
                size="sm"
            >
                {todayOrder && (
                    <div className="space-y-4 text-center">
                        <div className="flex justify-center">
                            <Badge variant={todayOrder.status === 'PICKED_UP' ? 'success' : 'info'}>
                                {todayOrder.status === 'PICKED_UP' ? 'Sudah diambil' : 'Menunggu pengambilan'}
                            </Badge>
                        </div>
                        {todayOrder.status === 'ORDERED' ? (
                            <div className="bg-[#fff] border border-[#e7e5e4] rounded-[12px] p-3">
                                <OrderBarcode id="order-barcode-svg" value={todayOrder.qrCode} />
                            </div>
                        ) : (
                            <div className="py-4 text-[#15803d] flex flex-col items-center gap-2">
                                <QrCode className="w-10 h-10" aria-hidden="true" />
                                <p className="m-0 text-[13px] text-[#78716c]">Makanan sudah diambil hari ini.</p>
                            </div>
                        )}
                        {todayOrder.status === 'ORDERED' && (
                            <div className="flex gap-2">
                                <Button variant="secondary" className="flex-1" onClick={downloadBarcode}>
                                    Simpan barcode
                                </Button>
                                {!isCancelLocked(todayOrder) && (
                                    <Button
                                        variant="danger"
                                        className="flex-1"
                                        onClick={() => {
                                            setShowQrModal(false);
                                            setCancelReason('');
                                            setShowCancelModal(true);
                                        }}
                                    >
                                        Batalkan
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </Modal>

            {/* Cancel Modal */}
            <Modal
                open={showCancelModal}
                onClose={() => setShowCancelModal(false)}
                title="Batalkan pesanan"
                description="Masukkan alasan pembatalan pesanan hari ini"
                size="sm"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => setShowCancelModal(false)}
                            disabled={isCancelling}
                        >
                            Tutup
                        </Button>
                        <Button
                            variant="danger"
                            loading={isCancelling}
                            loadingText="Membatalkan…"
                            disabled={!cancelReason.trim()}
                            onClick={handleCancel}
                        >
                            Batalkan pesanan
                        </Button>
                    </>
                }
            >
                <Textarea
                    label="Alasan pembatalan"
                    required
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Contoh: Ada rapat mendadak di luar kantor"
                    hint="Alasan ini dicatat dan dapat dilihat oleh admin."
                />
            </Modal>

            {/* Menu Selection & Detail Modal */}
            {(() => {
                const detailOrder = activeDetailDate
                    ? availableDates.find((d) => d.date === activeDetailDate)?.existingOrder
                    : undefined;
                const shiftLabelObj = detailOrder?.shift || activeShiftObj;
                const canteenLabelObj = detailOrder ? detailOrder.canteen : activeCanteenObj;
                return (
                    <MenuDetailModal
                        days={detailDays}
                        activeDate={activeDetailDate}
                        onChangeDate={setActiveDetailDate}
                        onClose={() => setActiveDetailDate(null)}
                        selectedDates={selectedDates}
                        onToggleDate={toggleDateSelection}
                        onSubmitOrder={handleBulkOrder}
                        isOrdering={isOrdering}
                        canUserOrder={user?.role !== 'VENDOR'}
                        canSubmitOrder={canSubmitFromCart}
                        activeShiftLabel={
                            shiftLabelObj
                                ? `${shiftLabelObj.name} (${shiftLabelObj.startTime}–${shiftLabelObj.endTime})`
                                : undefined
                        }
                        activeCanteenLabel={canteenLabelObj?.name}
                    />
                );
            })()}
        </div>
    );
}
