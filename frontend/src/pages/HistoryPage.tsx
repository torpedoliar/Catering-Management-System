import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, useAuth } from '../contexts/AuthContext';
import { useSSERefresh, ORDER_EVENTS, MENU_EVENTS } from '../contexts/SSEContext';
import { formatDateTimeShortWIB } from '../utils/timezone';
import { getLocalDateString, addDays, formatOrderDate } from '../utils/dateHelpers';
import {
    Clock,
    ShieldAlert,
    ShieldCheck,
    ShieldX,
    Upload,
    X,
    UtensilsCrossed,
    Store,
    Search,
    Pencil,
    Star,
} from 'lucide-react';
import OrderBarcode from '../components/OrderBarcode';
import toast from 'react-hot-toast';
import {
    Button,
    Card,
    PageHeader,
    OrderStatusBadge,
    Tabs,
    Pagination,
    EmptyState,
    SkeletonTable,
    Modal,
    Textarea,
    Select,
    Badge,
} from '../components/ui';

interface OrderMenuPreview {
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
        vendor?: {
            id: string;
            name: string;
            logoUrl?: string | null;
        } | null;
    };
}

interface Order {
    id: string;
    orderDate: string;
    orderTime: string;
    status: string;
    checkInTime: string | null;
    qrCode: string;
    shift: {
        id: string;
        name: string;
        startTime: string;
        endTime: string;
        breakStartTime?: string | null;
        breakEndTime?: string | null;
    };
    canteen?: {
        id: string;
        name: string;
        location: string | null;
    };
    menu?: OrderMenuPreview | null;
    menus?: OrderMenuPreview[];
    rating?: {
        id: string;
        rating: number;
        comment: string | null;
        menuItemId: string;
        createdAt: string;
    } | null;
    messages?: {
        id: string;
        status: string;
        content: string;
        photoUrl: string | null;
        resolvedBy: string | null;
        resolvedAt: string | null;
        createdAt: string;
    }[];
}

const DOW_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];

function getOrderDateMeta(isoDate: string) {
    const key = formatOrderDate(isoDate);
    const [y, m, d] = key.split('-').map(Number);
    if (!y || !m || !d) return { mon: '-', day: '-', dow: '-', full: key };
    const dt = new Date(y, m - 1, d);
    return {
        mon: MONTH_SHORT[m - 1] || '-',
        day: String(d),
        dow: DOW_LONG[dt.getDay()] || '-',
        full: `${DOW_LONG[dt.getDay()]}, ${d} ${MONTH_SHORT[m - 1]} ${y}`,
    };
}

function getPeriodRange(period: '3m' | 'month' | 'all'): { startDate?: string; endDate?: string } {
    if (period === 'all') return {};
    const today = getLocalDateString();
    if (period === 'month') {
        return { startDate: `${today.slice(0, 7)}-01` };
    }
    // 3 bulan terakhir (~90 hari)
    return { startDate: addDays(today, -90) };
}

export default function HistoryPage() {
    const { user } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const deepLinkOrderId = searchParams.get('id');

    const [orders, setOrders] = useState<Order[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [page, setPage] = useState(() => Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1));
    const [limit, setLimit] = useState(() => parseInt(searchParams.get('limit') || '8', 10) || 8);
    const [total, setTotal] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const [statusFilter, setStatusFilter] = useState('');
    const [period, setPeriod] = useState<'3m' | 'month' | 'all'>('3m');
    const [searchQuery, setSearchQuery] = useState('');
    const [counts, setCounts] = useState<Record<string, number>>({});

    const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
    const lastConsumedIdRef = useRef<string | null>(null);

    // Edit order modal (change shift / canteen before cutoff)
    const [showEditModal, setShowEditModal] = useState(false);
    const [orderToEdit, setOrderToEdit] = useState<Order | null>(null);
    const [editShiftId, setEditShiftId] = useState('');
    const [editCanteenId, setEditCanteenId] = useState('');
    const [editShifts, setEditShifts] = useState<Array<{ id: string; name: string; startTime: string; endTime: string; canOrder: boolean }>>([]);
    const [editCanteens, setEditCanteens] = useState<Array<{ id: string; name: string; location: string | null; canteenShifts?: Array<{ shift: { id: string } }> }>>([]);
    const [isLoadingEditOpts, setIsLoadingEditOpts] = useState(false);
    const [isSavingEdit, setIsSavingEdit] = useState(false);

    // Modals
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [cancelReason, setCancelReason] = useState('');
    const [isCancelling, setIsCancelling] = useState(false);
    const [orderToCancel, setOrderToCancel] = useState<Order | null>(null);

    const [showComplaintModal, setShowComplaintModal] = useState(false);
    const [complaintContent, setComplaintContent] = useState('');
    const [isSubmittingComplaint, setIsSubmittingComplaint] = useState(false);
    const [orderToComplain, setOrderToComplain] = useState<Order | null>(null);

    const [showRatingModal, setShowRatingModal] = useState(false);
    const [orderToRate, setOrderToRate] = useState<Order | null>(null);
    const [ratingValue, setRatingValue] = useState(5);
    const [ratingComment, setRatingComment] = useState('');
    const [isSubmittingRating, setIsSubmittingRating] = useState(false);

    const [showAppealModal, setShowAppealModal] = useState(false);
    const [appealContent, setAppealContent] = useState('');
    const [appealPhoto, setAppealPhoto] = useState<File | null>(null);
    const [isSubmittingAppeal, setIsSubmittingAppeal] = useState(false);
    const [orderToAppeal, setOrderToAppeal] = useState<Order | null>(null);

    const syncPaginationUrl = useCallback(
        (nextPage: number, nextLimit: number) => {
            const next = new URLSearchParams(searchParams);
            next.set('page', String(nextPage));
            next.set('limit', String(nextLimit));
            setSearchParams(next, { replace: true });
        },
        [searchParams, setSearchParams]
    );

    const loadOrders = useCallback(async () => {
        setIsLoading(true);
        try {
            const range = getPeriodRange(period);
            const params = new URLSearchParams({
                page: page.toString(),
                limit: limit.toString(),
            });
            if (statusFilter) params.append('status', statusFilter);
            if (range.startDate) params.append('startDate', range.startDate);
            if (range.endDate) params.append('endDate', range.endDate);

            const res = await api.get(`/api/orders/my-orders?${params}`);
            setOrders(res.data.orders || []);
            setTotal(res.data.pagination?.total ?? 0);
            setTotalPages(res.data.pagination?.totalPages ?? 1);
            if (res.data.statusCounts) {
                setCounts(res.data.statusCounts);
            }
        } catch (error) {
            console.error('Failed to load orders:', error);
            toast.error('Gagal memuat riwayat pesanan');
        } finally {
            setIsLoading(false);
        }
    }, [page, limit, statusFilter, period]);

    useEffect(() => {
        loadOrders();
    }, [loadOrders]);

    useSSERefresh([...ORDER_EVENTS, ...MENU_EVENTS], () => {
        loadOrders();
    });

    // FE-NOTIF-NAV deep link support
    useEffect(() => {
        if (!deepLinkOrderId) return;
        if (lastConsumedIdRef.current === deepLinkOrderId) return;
        if (statusFilter !== '') {
            setStatusFilter('');
            setPage(1);
            return;
        }
        if (isLoading) return;
        const match = orders.find((o) => o.id === deepLinkOrderId);
        if (match) {
            setSelectedOrder(match);
            lastConsumedIdRef.current = deepLinkOrderId;
            const next = new URLSearchParams(searchParams);
            next.delete('id');
            setSearchParams(next, { replace: true });
        } else if (page < totalPages && page < 5) {
            setPage((p) => p + 1);
        }
    }, [deepLinkOrderId, statusFilter, isLoading, orders, page, totalPages, searchParams, setSearchParams]);

    const isCancelLocked = (order: Order) => {
        const orderKey = formatOrderDate(order.orderDate);
        const todayKey = getLocalDateString();
        if (orderKey !== todayKey) return orderKey < todayKey;
        const now = new Date();
        const [startHour, startMin] = order.shift.startTime.split(':').map(Number);
        const shiftStart = new Date(now);
        shiftStart.setHours(startHour, startMin, 0, 0);
        return now.getTime() >= shiftStart.getTime();
    };

    const isAppealExpired = (orderDateIso: string) => {
        const orderKey = formatOrderDate(orderDateIso);
        const todayKey = getLocalDateString();
        const diffDays = (Date.parse(todayKey) - Date.parse(orderKey)) / 86_400_000;
        return diffDays > 7;
    };

    const openEditModal = useCallback(async (order: Order) => {
        setOrderToEdit(order);
        setEditShiftId(order.shift.id);
        setEditCanteenId(order.canteen?.id || '');
        setShowEditModal(true);
        setIsLoadingEditOpts(true);
        try {
            const dateKey = formatOrderDate(order.orderDate);
            const [shiftsRes, canteensRes] = await Promise.all([
                api.get(`/api/shifts/for-user?date=${dateKey}`),
                api.get('/api/canteens'),
            ]);
            setEditShifts(shiftsRes.data?.shifts || []);
            setEditCanteens(canteensRes.data?.canteens || []);
        } catch {
            toast.error('Gagal memuat pilihan shift & kantin');
        } finally {
            setIsLoadingEditOpts(false);
        }
    }, []);

    // Keep edit canteen valid when user changes shift in Edit Order modal
    useEffect(() => {
        if (!showEditModal || user?.preferredCanteenId || editCanteens.length === 0 || !editShiftId) return;
        const isAllowed = (c: { canteenShifts?: Array<{ shift: { id: string } }> }) =>
            !c.canteenShifts ||
            c.canteenShifts.length === 0 ||
            c.canteenShifts.some((cs) => cs.shift.id === editShiftId);
        const current = editCanteens.find((c) => c.id === editCanteenId);
        if (current && isAllowed(current)) return;
        const firstValid = editCanteens.find(isAllowed);
        if (firstValid && firstValid.id !== editCanteenId) {
            setEditCanteenId(firstValid.id);
        }
    }, [showEditModal, editShiftId, editCanteenId, editCanteens, user?.preferredCanteenId]);

    const todayKey = getLocalDateString();

    const filteredOrders = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return orders;
        return orders.filter((o) => {
            const menuNames = (o.menus || []).map((m) => m.menuItem.name.toLowerCase()).join(' ');
            const vendorNames = (o.menus || [])
                .map((m) => m.menuItem.vendor?.name?.toLowerCase() || '')
                .join(' ');
            const dateFull = getOrderDateMeta(o.orderDate).full.toLowerCase();
            return (
                menuNames.includes(q) ||
                vendorNames.includes(q) ||
                o.shift.name.toLowerCase().includes(q) ||
                (o.canteen?.name?.toLowerCase() || '').includes(q) ||
                dateFull.includes(q)
            );
        });
    }, [orders, searchQuery]);

    const tabItems = [
        { id: '', label: 'Semua', count: counts[''] },
        { id: 'ORDERED', label: 'Menunggu', count: counts['ORDERED'] },
        { id: 'PICKED_UP', label: 'Diambil', count: counts['PICKED_UP'] },
        { id: 'NO_SHOW', label: 'Tidak diambil', count: counts['NO_SHOW'] },
        { id: 'CANCELLED', label: 'Dibatalkan', count: counts['CANCELLED'] },
    ];

    return (
        <div className="w-full flex flex-col gap-[18px]">
            <PageHeader
                title="Riwayat pesanan"
                subtitle={`${(counts[''] ?? total).toLocaleString('id-ID')} pesanan`}
                actions={
                    <label className="flex items-center gap-2 h-[38px] border border-[#e7e5e4] rounded-[10px] px-3 bg-[#fff] text-[13px] text-[#57534e]">
                        <span>Periode</span>
                        <select
                            aria-label="Periode riwayat"
                            value={period}
                            onChange={(e) => {
                                setPeriod(e.target.value as '3m' | 'month' | 'all');
                                setPage(1);
                                syncPaginationUrl(1, limit);
                            }}
                            className="border-0 outline-none font-semibold text-[#1c1917] bg-transparent cursor-pointer"
                        >
                            <option value="3m">3 bulan terakhir</option>
                            <option value="month">Bulan ini</option>
                            <option value="all">Semua</option>
                        </select>
                    </label>
                }
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Tabs
                    ariaLabel="Status pesanan"
                    items={tabItems}
                    value={statusFilter}
                    onChange={(val) => {
                        setStatusFilter(val);
                        setPage(1);
                        syncPaginationUrl(1, limit);
                    }}
                />
                <div className="relative w-full sm:w-[260px]">
                    <Search
                        className="w-4 h-4 text-[#a8a29e] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                    />
                    <input
                        type="search"
                        aria-label="Cari menu, shift, atau kantin"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari menu, shift, kantin…"
                        className="w-full h-[38px] pl-9 pr-3 rounded-[10px] border border-[#e7e5e4] bg-[#fff] text-[13px] text-[#1c1917] placeholder:text-[#a8a29e] focus:outline-none focus:border-[#f59e0b]"
                    />
                </div>
            </div>

            <Card padding="none" className="overflow-hidden">
                {isLoading ? (
                    <SkeletonTable rows={6} cols={4} />
                ) : filteredOrders.length === 0 ? (
                    <EmptyState
                        title={searchQuery.trim() ? 'Pesanan tidak ditemukan' : 'Tidak ada pesanan dengan status ini'}
                        description={
                            searchQuery.trim()
                                ? 'Coba kata kunci lain atau hapus filter pencarian.'
                                : 'Coba pilih status lain atau ubah periode.'
                        }
                    />
                ) : (
                    <div className="divide-y divide-[#f5f5f4]">
                        {filteredOrders.map((order) => {
                            const meta = getOrderDateMeta(order.orderDate);
                            const orderKey = formatOrderDate(order.orderDate);
                            const isUpcoming = order.status === 'ORDERED' && orderKey >= todayKey;
                            const appeal = order.messages?.[0];
                            const canCancel = order.status === 'ORDERED' && !isCancelLocked(order);
                            const canAppeal =
                                order.status === 'NO_SHOW' &&
                                !appeal &&
                                !isAppealExpired(order.orderDate);

                            return (
                                <div
                                    key={order.id}
                                    className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 hover:bg-[#fafaf9] transition-colors"
                                >
                                    <button
                                        type="button"
                                        onClick={() => setSelectedOrder(order)}
                                        className="flex items-center gap-3 sm:gap-4 flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] rounded-[8px]"
                                    >
                                        <div className="w-[52px] text-center flex-shrink-0">
                                            <div className="text-[11px] font-bold text-[#78716c] uppercase">
                                                {meta.mon}
                                            </div>
                                            <div className="text-[22px] font-extrabold leading-[1.1] text-[#1c1917] tabular-nums">
                                                {meta.day}
                                            </div>
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <div className="font-bold text-[14px] text-[#1c1917] flex items-center gap-1.5 min-w-0">
                                                <span className="truncate">
                                                    {meta.dow} · {order.shift.name}
                                                </span>
                                                {isUpcoming && (
                                                    <span className="inline-block px-1.5 py-0.5 rounded bg-[#fef3c7] text-[#92400e] text-[10px] font-bold flex-shrink-0">
                                                        Mendatang
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-[12.5px] text-[#78716c] mt-0.5 truncate">
                                                Istirahat{' '}
                                                {order.shift.breakStartTime && order.shift.breakEndTime
                                                    ? `${order.shift.breakStartTime}–${order.shift.breakEndTime}`
                                                    : `${order.shift.startTime}–${order.shift.endTime}`}
                                                {order.canteen ? ` · Kantin ${order.canteen.name}` : ''}
                                            </div>
                                            {order.menu ? (
                                                <div className="mt-1.5 flex items-center gap-2 min-w-0">
                                                    {order.menu.menuItem.imageUrl ? (
                                                        <img
                                                            src={order.menu.menuItem.imageUrl}
                                                            alt={order.menu.menuItem.name}
                                                            className="w-7 h-7 rounded-[6px] object-cover border border-[#e7e5e4] flex-shrink-0"
                                                        />
                                                    ) : (
                                                        <span className="w-6 h-6 rounded-[6px] bg-[#fffbeb] border border-[#fde68a] text-[#b45309] flex items-center justify-center flex-shrink-0">
                                                            <UtensilsCrossed className="w-3.5 h-3.5" aria-hidden="true" />
                                                        </span>
                                                    )}
                                                    <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                                                        <span className="text-[12.5px] font-semibold text-[#1c1917] truncate">
                                                            {order.menu.menuItem.name}
                                                        </span>
                                                        {order.menus && order.menus.length > 1 && (
                                                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#fef3c7] text-[#92400e]">
                                                                +{order.menus.length - 1} lainnya
                                                            </span>
                                                        )}
                                                        {order.menu.menuItem.vendor?.name && (
                                                            <span className="text-[11.5px] text-[#78716c] truncate hidden sm:inline">
                                                                · {order.menu.menuItem.vendor.name}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="mt-1 text-[11.5px] text-[#a8a29e] flex items-center gap-1.5">
                                                    <UtensilsCrossed className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
                                                    <span>Menu belum dijadwalkan</span>
                                                </div>
                                            )}
                                        </div>
                                    </button>

                                    <div className="flex items-center gap-2 sm:gap-3 ml-auto">
                                        {order.status === 'NO_SHOW' && appeal && (
                                            <Badge
                                                variant={
                                                    appeal.status === 'APPROVED'
                                                        ? 'success'
                                                        : appeal.status === 'REJECTED'
                                                            ? 'danger'
                                                            : 'warning'
                                                }
                                            >
                                                {appeal.status === 'APPROVED'
                                                    ? 'Sanggah diterima'
                                                    : appeal.status === 'REJECTED'
                                                        ? 'Sanggah ditolak'
                                                        : 'Sanggah diproses'}
                                            </Badge>
                                        )}
                                        <OrderStatusBadge status={order.status} />

                                        <div className="w-auto sm:w-[170px] flex items-center justify-end gap-2">
                                            {canCancel && (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => openEditModal(order)}
                                                        className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#57534e] hover:text-[#1c1917] bg-transparent border-0 cursor-pointer p-1"
                                                    >
                                                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                                        Ubah
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setOrderToCancel(order);
                                                            setCancelReason('');
                                                            setShowCancelModal(true);
                                                        }}
                                                        className="text-[13px] font-semibold text-[#b45309] hover:text-[#92400e] bg-transparent border-0 cursor-pointer p-1"
                                                    >
                                                        Batalkan
                                                    </button>
                                                </>
                                            )}
                                            {canAppeal && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setOrderToAppeal(order);
                                                        setAppealContent('');
                                                        setAppealPhoto(null);
                                                        setShowAppealModal(true);
                                                    }}
                                                    className="text-[13px] font-semibold text-[#b45309] hover:text-[#92400e] bg-transparent border-0 cursor-pointer p-1"
                                                >
                                                    Ajukan sanggahan
                                                </button>
                                            )}
                                            {order.status === 'PICKED_UP' && (
                                                <div className="flex items-center justify-end gap-2">
                                                    {order.menu && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setOrderToRate(order);
                                                                setRatingValue(order.rating?.rating || 5);
                                                                setRatingComment(order.rating?.comment || '');
                                                                setShowRatingModal(true);
                                                            }}
                                                            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#b45309] hover:text-[#92400e] bg-transparent border-0 cursor-pointer p-1"
                                                        >
                                                            <Star
                                                                className={`w-3.5 h-3.5 ${order.rating ? 'fill-[#f59e0b] text-[#f59e0b]' : ''}`}
                                                                aria-hidden="true"
                                                            />
                                                            {order.rating ? `${order.rating.rating}/5` : 'Rating'}
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setOrderToComplain(order);
                                                            setComplaintContent('');
                                                            setShowComplaintModal(true);
                                                        }}
                                                        className="text-[12.5px] font-semibold text-[#78716c] hover:text-[#1c1917] bg-transparent border-0 cursor-pointer p-1"
                                                    >
                                                        Komplain
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                <Pagination
                    variant="user"
                    page={page}
                    limit={limit}
                    total={total}
                    onPageChange={(nextPage) => {
                        setPage(nextPage);
                        syncPaginationUrl(nextPage, limit);
                    }}
                    onLimitChange={(nextLimit) => {
                        setLimit(nextLimit);
                        setPage(1);
                        syncPaginationUrl(1, nextLimit);
                    }}
                />
            </Card>

            {/* Detail Modal */}
            <Modal
                open={!!selectedOrder}
                onClose={() => setSelectedOrder(null)}
                title="Detail pesanan"
                description={selectedOrder ? getOrderDateMeta(selectedOrder.orderDate).full : undefined}
                size="sm"
            >
                {selectedOrder && (
                    <div className="space-y-4">
                        {selectedOrder.status === 'ORDERED' && selectedOrder.qrCode && (
                            <div className="bg-[#fff] border border-[#e7e5e4] rounded-[12px] p-3">
                                <OrderBarcode value={selectedOrder.qrCode} />
                            </div>
                        )}

                        {/* Ordered Day's Food Menu */}
                        <div className="rounded-[12px] border border-[#e7e5e4] bg-[#fafaf9] p-3">
                            <div className="text-[11.5px] font-bold uppercase tracking-wide text-[#78716c] mb-2 flex items-center gap-1.5">
                                <UtensilsCrossed className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                                <span>Menu makanan</span>
                            </div>
                            {selectedOrder.menus && selectedOrder.menus.length > 0 ? (
                                <div className="space-y-2.5">
                                    {selectedOrder.menus.map((m) => (
                                        <div key={m.id} className="flex items-start gap-3">
                                            {m.menuItem.imageUrl ? (
                                                <img
                                                    src={m.menuItem.imageUrl}
                                                    alt={m.menuItem.name}
                                                    className="w-14 h-14 rounded-[9px] object-cover border border-[#e7e5e4] flex-shrink-0"
                                                />
                                            ) : (
                                                <div className="w-14 h-14 rounded-[9px] bg-[#fffbeb] border border-[#fde68a] text-[#b45309] flex items-center justify-center flex-shrink-0">
                                                    <UtensilsCrossed className="w-5 h-5" aria-hidden="true" />
                                                </div>
                                            )}
                                            <div className="flex-1 min-w-0">
                                                <div className="font-bold text-[13.5px] text-[#1c1917] leading-snug">
                                                    {m.menuItem.name}
                                                </div>
                                                {m.menuItem.description && (
                                                    <p className="m-0 mt-0.5 text-[12px] text-[#57534e] leading-relaxed">
                                                        {m.menuItem.description}
                                                    </p>
                                                )}
                                                {m.notes && (
                                                    <p className="m-0 mt-1 text-[11.5px] text-[#b45309]">
                                                        {m.notes}
                                                    </p>
                                                )}
                                                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11.5px] text-[#78716c]">
                                                    {m.menuItem.vendor?.name && (
                                                        <span className="inline-flex items-center gap-1">
                                                            <Store className="w-3 h-3 text-[#a8a29e]" aria-hidden="true" />
                                                            {m.menuItem.vendor.name}
                                                        </span>
                                                    )}
                                                    {m.menuItem.category && (
                                                        <span className="px-1.5 py-0.5 rounded bg-[#f5f5f4] text-[#57534e] text-[10.5px] font-semibold">
                                                            {m.menuItem.category}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="m-0 text-[12.5px] text-[#a8a29e]">
                                    Menu belum dijadwalkan untuk tanggal dan shift ini.
                                </p>
                            )}
                        </div>

                        <dl className="m-0 divide-y divide-[#f5f5f4] text-[13.5px]">
                            <div className="flex justify-between py-2.5">
                                <dt className="text-[#78716c]">Shift</dt>
                                <dd className="m-0 font-semibold text-[#1c1917]">{selectedOrder.shift.name}</dd>
                            </div>
                            <div className="flex justify-between py-2.5">
                                <dt className="text-[#78716c]">Waktu shift</dt>
                                <dd className="m-0 font-semibold text-[#1c1917] tabular-nums">
                                    {selectedOrder.shift.startTime}–{selectedOrder.shift.endTime}
                                </dd>
                            </div>
                            {selectedOrder.canteen && (
                                <div className="flex justify-between py-2.5">
                                    <dt className="text-[#78716c]">Kantin</dt>
                                    <dd className="m-0 font-semibold text-[#1c1917]">{selectedOrder.canteen.name}</dd>
                                </div>
                            )}
                            <div className="flex justify-between py-2.5">
                                <dt className="text-[#78716c]">Waktu pesan</dt>
                                <dd className="m-0 font-semibold text-[#1c1917] tabular-nums">
                                    {formatDateTimeShortWIB(selectedOrder.orderTime)}
                                </dd>
                            </div>
                            <div className="flex justify-between items-center py-2.5">
                                <dt className="text-[#78716c]">Status</dt>
                                <dd className="m-0">
                                    <OrderStatusBadge status={selectedOrder.status} />
                                </dd>
                            </div>
                            {selectedOrder.checkInTime && (
                                <div className="flex justify-between py-2.5">
                                    <dt className="text-[#78716c]">Waktu ambil</dt>
                                    <dd className="m-0 font-semibold text-[#1c1917] tabular-nums">
                                        {formatDateTimeShortWIB(selectedOrder.checkInTime)}
                                    </dd>
                                </div>
                            )}
                        </dl>

                        {selectedOrder.status === 'NO_SHOW' && (() => {
                            const appeal = selectedOrder.messages?.[0];
                            if (appeal?.status === 'APPROVED') {
                                return (
                                    <div className="flex items-center gap-2.5 p-3 rounded-[10px] bg-[#dcfce7] text-[#166534] text-[13px]">
                                        <ShieldCheck className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                        <span>Sanggahan disetujui oleh <b>{appeal.resolvedBy}</b>.</span>
                                    </div>
                                );
                            }
                            if (appeal?.status === 'REJECTED') {
                                return (
                                    <div className="flex items-center gap-2.5 p-3 rounded-[10px] bg-[#fee2e2] text-[#991b1b] text-[13px]">
                                        <ShieldX className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                        <span>Sanggahan ditolak oleh <b>{appeal.resolvedBy}</b>.</span>
                                    </div>
                                );
                            }
                            if (appeal?.status === 'PENDING') {
                                return (
                                    <div className="flex items-center gap-2.5 p-3 rounded-[10px] bg-[#fef3c7] text-[#92400e] text-[13px]">
                                        <ShieldAlert className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                        <span>Sanggahan sedang menunggu persetujuan admin.</span>
                                    </div>
                                );
                            }
                            if (isAppealExpired(selectedOrder.orderDate)) {
                                return (
                                    <div className="flex items-center gap-2.5 p-3 rounded-[10px] bg-[#f5f5f4] text-[#57534e] text-[13px]">
                                        <Clock className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                        <span>Waktu pengajuan sanggahan (7 hari) telah habis.</span>
                                    </div>
                                );
                            }
                            return (
                                <Button
                                    variant="primary"
                                    className="w-full"
                                    onClick={() => {
                                        setOrderToAppeal(selectedOrder);
                                        setAppealContent('');
                                        setAppealPhoto(null);
                                        setShowAppealModal(true);
                                    }}
                                >
                                    Ajukan sanggahan
                                </Button>
                            );
                        })()}

                        {selectedOrder.status === 'PICKED_UP' && (
                            <Button
                                variant="secondary"
                                className="w-full"
                                onClick={() => {
                                    setOrderToComplain(selectedOrder);
                                    setComplaintContent('');
                                    setShowComplaintModal(true);
                                }}
                            >
                                Kirim komplain
                            </Button>
                        )}

                        {selectedOrder.status === 'ORDERED' && (
                            isCancelLocked(selectedOrder) ? (
                                <div className="flex items-center justify-center gap-2 p-3 rounded-[10px] bg-[#f5f5f4] text-[#57534e] text-[13px]">
                                    <Clock className="w-4 h-4" aria-hidden="true" />
                                    <span>Tidak bisa dibatalkan (shift berjalan)</span>
                                </div>
                            ) : (
                                <Button
                                    variant="danger"
                                    className="w-full"
                                    onClick={() => {
                                        setOrderToCancel(selectedOrder);
                                        setCancelReason('');
                                        setShowCancelModal(true);
                                    }}
                                >
                                    Batalkan pesanan
                                </Button>
                            )
                        )}
                    </div>
                )}
            </Modal>

            {/* Edit Order Modal (Change shift / canteen before cutoff) */}
            <Modal
                open={showEditModal && !!orderToEdit}
                onClose={() => setShowEditModal(false)}
                title="Ubah pesanan"
                description={orderToEdit ? getOrderDateMeta(orderToEdit.orderDate).full : undefined}
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setShowEditModal(false)} disabled={isSavingEdit}>
                            Batal
                        </Button>
                        <Button
                            variant="primary"
                            loading={isSavingEdit}
                            loadingText="Menyimpan…"
                            disabled={isLoadingEditOpts || !editShiftId}
                            onClick={async () => {
                                if (!orderToEdit || !editShiftId) return;
                                setIsSavingEdit(true);
                                try {
                                    await api.patch(`/api/orders/${orderToEdit.id}`, {
                                        shiftId: editShiftId,
                                        canteenId: editCanteenId || null,
                                    });
                                    toast.success('Pesanan berhasil diperbarui');
                                    setShowEditModal(false);
                                    setOrderToEdit(null);
                                    setSelectedOrder(null);
                                    loadOrders();
                                } catch (error: unknown) {
                                    const err = error as { response?: { data?: { error?: string } } };
                                    toast.error(err.response?.data?.error || 'Gagal mengubah pesanan');
                                } finally {
                                    setIsSavingEdit(false);
                                }
                            }}
                        >
                            Simpan perubahan
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <Select
                        label="Shift"
                        value={editShiftId}
                        disabled={isLoadingEditOpts}
                        onChange={(e) => setEditShiftId(e.target.value)}
                    >
                        {editShifts.map((s) => (
                            <option key={s.id} value={s.id} disabled={!s.canOrder && s.id !== orderToEdit?.shift.id}>
                                {s.name} ({s.startTime}–{s.endTime})
                                {!s.canOrder && s.id !== orderToEdit?.shift.id ? ' — Lewat batas' : ''}
                            </option>
                        ))}
                    </Select>

                    {editCanteens.length > 0 && (
                        <Select
                            label="Kantin"
                            value={editCanteenId}
                            disabled={isLoadingEditOpts || !!user?.preferredCanteenId}
                            onChange={(e) => setEditCanteenId(e.target.value)}
                        >
                            {editCanteens.map((c) => {
                                const shiftUnsupported =
                                    !!editShiftId &&
                                    !!c.canteenShifts &&
                                    c.canteenShifts.length > 0 &&
                                    !c.canteenShifts.some((cs) => cs.shift.id === editShiftId);
                                return (
                                    <option key={c.id} value={c.id} disabled={shiftUnsupported}>
                                        {c.name}
                                        {c.location ? ` (${c.location})` : ''}
                                        {shiftUnsupported ? ' — Tidak melayani shift ini' : ''}
                                    </option>
                                );
                            })}
                        </Select>
                    )}

                    <p className="m-0 text-[12px] text-[#78716c]">
                        Perubahan hanya dapat dilakukan sebelum batas waktu cut-off shift lama dan shift baru.
                    </p>
                </div>
            </Modal>

            {/* Cancel Modal */}
            <Modal
                open={showCancelModal && !!orderToCancel}
                onClose={() => setShowCancelModal(false)}
                title="Batalkan pesanan"
                description="Masukkan alasan pembatalan"
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setShowCancelModal(false)} disabled={isCancelling}>
                            Tutup
                        </Button>
                        <Button
                            variant="danger"
                            loading={isCancelling}
                            loadingText="Membatalkan…"
                            disabled={!cancelReason.trim()}
                            onClick={async () => {
                                if (!orderToCancel || !cancelReason.trim()) return;
                                setIsCancelling(true);
                                try {
                                    await api.post(`/api/orders/${orderToCancel.id}/cancel`, {
                                        reason: cancelReason.trim(),
                                    });
                                    toast.success('Pesanan dibatalkan');
                                    setShowCancelModal(false);
                                    setSelectedOrder(null);
                                    setOrderToCancel(null);
                                    setCancelReason('');
                                    loadOrders();
                                } catch (error: unknown) {
                                    const err = error as { response?: { data?: { error?: string } } };
                                    toast.error(err.response?.data?.error || 'Gagal membatalkan');
                                } finally {
                                    setIsCancelling(false);
                                }
                            }}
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
                    hint="Alasan ini akan dicatat dan dapat dilihat oleh admin."
                />
            </Modal>

            {/* Rating Modal */}
            <Modal
                open={showRatingModal && !!orderToRate}
                onClose={() => setShowRatingModal(false)}
                title={orderToRate?.rating ? 'Ubah rating menu' : 'Beri rating menu'}
                description={
                    orderToRate?.menu
                        ? `${orderToRate.menu.menuItem.name} · ${getOrderDateMeta(orderToRate.orderDate).full}`
                        : undefined
                }
                size="sm"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => setShowRatingModal(false)}
                            disabled={isSubmittingRating}
                        >
                            Batal
                        </Button>
                        <Button
                            variant="primary"
                            loading={isSubmittingRating}
                            loadingText="Menyimpan…"
                            onClick={async () => {
                                if (!orderToRate) return;
                                setIsSubmittingRating(true);
                                try {
                                    await api.post(`/api/orders/${orderToRate.id}/rating`, {
                                        rating: ratingValue,
                                        comment: ratingComment.trim() || undefined,
                                        menuItemId: orderToRate.menu?.menuItem.id,
                                    });
                                    toast.success('Terima kasih atas rating Anda!');
                                    setShowRatingModal(false);
                                    setOrderToRate(null);
                                    setSelectedOrder(null);
                                    loadOrders();
                                } catch (error: unknown) {
                                    const err = error as { response?: { data?: { error?: string } } };
                                    toast.error(err.response?.data?.error || 'Gagal menyimpan rating');
                                } finally {
                                    setIsSubmittingRating(false);
                                }
                            }}
                        >
                            Simpan rating
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <div>
                        <div className="text-[12.5px] font-semibold text-[#44403c] mb-2">
                            Penilaian Anda
                        </div>
                        <div className="flex items-center gap-2">
                            {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                    key={star}
                                    type="button"
                                    aria-label={`Beri ${star} bintang`}
                                    onClick={() => setRatingValue(star)}
                                    className="p-1 bg-transparent border-0 cursor-pointer transition-transform hover:scale-110"
                                >
                                    <Star
                                        className={`w-7 h-7 ${
                                            star <= ratingValue
                                                ? 'fill-[#f59e0b] text-[#f59e0b]'
                                                : 'text-[#d6d3d1]'
                                        }`}
                                        aria-hidden="true"
                                    />
                                </button>
                            ))}
                            <span className="ml-2 text-[13px] font-bold text-[#1c1917] tabular-nums">
                                {ratingValue} / 5
                            </span>
                        </div>
                    </div>

                    <Textarea
                        label="Komentar (opsional)"
                        value={ratingComment}
                        onChange={(e) => setRatingComment(e.target.value)}
                        placeholder="Bagaimana rasa, porsi, atau kesegaran makanannya?"
                    />
                </div>
            </Modal>

            {/* Complaint Modal */}
            <Modal
                open={showComplaintModal && !!orderToComplain}
                onClose={() => setShowComplaintModal(false)}
                title="Kirim komplain"
                description={
                    orderToComplain
                        ? `${formatOrderDate(orderToComplain.orderDate)} · ${orderToComplain.shift.name}`
                        : undefined
                }
                size="sm"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => setShowComplaintModal(false)}
                            disabled={isSubmittingComplaint}
                        >
                            Batal
                        </Button>
                        <Button
                            variant="primary"
                            loading={isSubmittingComplaint}
                            loadingText="Mengirim…"
                            disabled={!complaintContent.trim()}
                            onClick={async () => {
                                if (!orderToComplain || !complaintContent.trim()) return;
                                setIsSubmittingComplaint(true);
                                try {
                                    await api.post('/api/messages', {
                                        orderId: orderToComplain.id,
                                        shiftId: orderToComplain.shift.id,
                                        content: complaintContent.trim(),
                                        orderDate: orderToComplain.orderDate,
                                    });
                                    toast.success('Komplain berhasil dikirim');
                                    setShowComplaintModal(false);
                                    setSelectedOrder(null);
                                    setOrderToComplain(null);
                                    setComplaintContent('');
                                } catch (error: unknown) {
                                    const err = error as { response?: { data?: { error?: string } } };
                                    toast.error(err.response?.data?.error || 'Gagal mengirim komplain');
                                } finally {
                                    setIsSubmittingComplaint(false);
                                }
                            }}
                        >
                            Kirim komplain
                        </Button>
                    </>
                }
            >
                <Textarea
                    label="Isi komplain"
                    required
                    value={complaintContent}
                    onChange={(e) => setComplaintContent(e.target.value)}
                    placeholder="Tuliskan keluhan Anda tentang makanan, pelayanan, atau lainnya…"
                    hint="Komplain akan diterima oleh admin."
                />
            </Modal>

            {/* Appeal Modal */}
            <Modal
                open={showAppealModal && !!orderToAppeal}
                onClose={() => setShowAppealModal(false)}
                title="Ajukan sanggahan"
                description={
                    orderToAppeal
                        ? `${formatOrderDate(orderToAppeal.orderDate)} · ${orderToAppeal.shift.name}`
                        : undefined
                }
                size="sm"
                footer={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => setShowAppealModal(false)}
                            disabled={isSubmittingAppeal}
                        >
                            Batal
                        </Button>
                        <Button
                            variant="primary"
                            loading={isSubmittingAppeal}
                            loadingText="Mengirim…"
                            disabled={!appealContent.trim()}
                            onClick={async () => {
                                if (!orderToAppeal || !appealContent.trim()) return;
                                setIsSubmittingAppeal(true);
                                try {
                                    const formData = new FormData();
                                    formData.append('orderId', orderToAppeal.id);
                                    formData.append('shiftId', orderToAppeal.shift.id);
                                    formData.append('content', appealContent.trim());
                                    formData.append('orderDate', orderToAppeal.orderDate);
                                    if (appealPhoto) formData.append('photo', appealPhoto);
                                    await api.post('/api/messages/appeal', formData, {
                                        headers: { 'Content-Type': 'multipart/form-data' },
                                    });
                                    toast.success('Sanggahan berhasil diajukan');
                                    setShowAppealModal(false);
                                    setSelectedOrder(null);
                                    setOrderToAppeal(null);
                                    setAppealContent('');
                                    setAppealPhoto(null);
                                    loadOrders();
                                } catch (error: unknown) {
                                    const err = error as { response?: { data?: { error?: string } } };
                                    toast.error(err.response?.data?.error || 'Gagal mengajukan sanggahan');
                                } finally {
                                    setIsSubmittingAppeal(false);
                                }
                            }}
                        >
                            Kirim sanggahan
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <Textarea
                        label="Alasan sanggahan"
                        required
                        value={appealContent}
                        onChange={(e) => setAppealContent(e.target.value)}
                        placeholder="Jelaskan alasan Anda tidak dapat mengambil pesanan…"
                    />
                    <div>
                        <label
                            htmlFor="appeal-photo-input"
                            className="block text-[12px] font-semibold text-[#44403c] mb-1.5"
                        >
                            Bukti foto (opsional)
                        </label>
                        <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => setAppealPhoto(e.target.files?.[0] || null)}
                            className="hidden"
                            id="appeal-photo-input"
                        />
                        <label
                            htmlFor="appeal-photo-input"
                            className="flex items-center gap-3 p-3.5 border border-dashed border-[#d6d3d1] rounded-[10px] cursor-pointer hover:border-[#f59e0b] hover:bg-[#fffbeb] transition-colors text-[13px] text-[#57534e]"
                        >
                            <Upload className="w-4 h-4 text-[#78716c]" aria-hidden="true" />
                            <span className="truncate">
                                {appealPhoto ? appealPhoto.name : 'Pilih foto bukti…'}
                            </span>
                        </label>
                        {appealPhoto && (
                            <div className="mt-2 relative inline-block">
                                <img
                                    src={URL.createObjectURL(appealPhoto)}
                                    alt="Preview bukti"
                                    className="w-20 h-20 object-cover rounded-[8px] border border-[#e7e5e4]"
                                />
                                <button
                                    type="button"
                                    aria-label="Hapus foto bukti"
                                    onClick={() => setAppealPhoto(null)}
                                    className="absolute -top-2 -right-2 w-5 h-5 bg-[#b91c1c] text-[#fff] rounded-full flex items-center justify-center border-0 cursor-pointer"
                                >
                                    <X className="w-3 h-3" aria-hidden="true" />
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </Modal>
        </div>
    );
}
