import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Store,
    UtensilsCrossed,
    ZoomIn,
    ZoomOut,
    RotateCcw,
    RotateCw,
    X,
    ShoppingBag,
    Clock,
    Calendar,
} from 'lucide-react';
import { api, useAuth } from '../contexts/AuthContext';
import { useSSERefresh, MENU_EVENTS } from '../contexts/SSEContext';
import { getLocalDateString, formatOrderDate } from '../utils/dateHelpers';
import { Button, Card, PageHeader, Badge, EmptyState, SkeletonCard } from '../components/ui';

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

interface MenuGroup {
    key: string;
    label: string;
    shiftNames: string[];
    menus: DayMenu[];
    isGrouped: boolean;
}

const MONTH_LONG = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const DOW_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function formatIndoDate(dateStr: string): string {
    const key = formatOrderDate(dateStr);
    const [, m, d] = key.split('-').map(Number);
    if (!m || !d) return key;
    return `${d} ${MONTH_LONG[m - 1] || ''}`;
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
            return {
                key,
                label: key.startsWith('_') ? shiftNames[0] || 'Menu' : key,
                shiftNames,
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

function ImageLightbox({ src, onClose }: { src: string; onClose: () => void }) {
    const [scale, setScale] = useState(1);
    const [rotation, setRotation] = useState(0);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau foto menu"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(28,25,23,0.85)]"
            onClick={onClose}
        >
            <button
                type="button"
                aria-label="Tutup pratinjau"
                onClick={onClose}
                className="absolute top-4 right-4 w-10 h-10 rounded-full bg-[rgba(0,0,0,0.5)] text-[#fff] flex items-center justify-center border-0 cursor-pointer hover:bg-[rgba(0,0,0,0.7)]"
            >
                <X className="w-5 h-5" aria-hidden="true" />
            </button>

            <div className="relative overflow-hidden max-w-[90vw] max-h-[80vh]" onClick={(e) => e.stopPropagation()}>
                <img
                    src={src}
                    alt="Pratinjau menu"
                    className="max-w-full max-h-[80vh] object-contain rounded-[10px] transition-transform duration-200"
                    style={{ transform: `scale(${scale}) rotate(${rotation}deg)` }}
                    draggable={false}
                />
            </div>

            <div
                className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-1 p-1.5 bg-[rgba(28,25,23,0.8)] rounded-full"
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    aria-label="Perbesar"
                    onClick={() => setScale((s) => Math.min(s + 0.25, 3))}
                    className="p-2.5 text-[#fff] bg-transparent border-0 rounded-full cursor-pointer hover:bg-[rgba(255,255,255,0.15)]"
                >
                    <ZoomIn className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                    type="button"
                    aria-label="Perkecil"
                    onClick={() => setScale((s) => Math.max(s - 0.25, 0.5))}
                    className="p-2.5 text-[#fff] bg-transparent border-0 rounded-full cursor-pointer hover:bg-[rgba(255,255,255,0.15)]"
                >
                    <ZoomOut className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                    type="button"
                    aria-label="Reset zoom"
                    onClick={() => {
                        setScale(1);
                        setRotation(0);
                    }}
                    className="p-2.5 text-[#fff] bg-transparent border-0 rounded-full cursor-pointer hover:bg-[rgba(255,255,255,0.15)]"
                >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                    type="button"
                    aria-label="Putar gambar"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="p-2.5 text-[#fff] bg-transparent border-0 rounded-full cursor-pointer hover:bg-[rgba(255,255,255,0.15)]"
                >
                    <RotateCw className="w-4 h-4" aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}

export default function FoodMenuPage() {
    const navigate = useNavigate();
    const { user } = useAuth();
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
    const [selectedImage, setSelectedImage] = useState<string | null>(null);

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

    useEffect(() => {
        loadData();
    }, [loadData]);

    useSSERefresh(MENU_EVENTS, loadData);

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
    const canOrder = user?.role !== 'VENDOR';

    const visibleDays = useMemo(() => {
        if (!weekData) return [];
        if (selectedDayFilter === 'all') return weekData.dailyMenus;
        return weekData.dailyMenus.filter((d) => formatOrderDate(d.date) === selectedDayFilter);
    }, [weekData, selectedDayFilter]);

    const totalMenusThisWeek = useMemo(
        () => (weekData ? weekData.dailyMenus.reduce((sum, d) => sum + d.menus.length, 0) : 0),
        [weekData]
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
        <div className="w-full space-y-[18px]">
            <PageHeader
                title="Lihat menu"
                subtitle={
                    weekData
                        ? `Minggu ${weekData.week}, ${weekData.year} · ${formatIndoDate(weekData.weekStart)}–${formatIndoDate(weekData.weekEnd)}`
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
                                variant="primary"
                                onClick={() => navigate('/')}
                                leftIcon={<ShoppingBag className="w-4 h-4" aria-hidden="true" />}
                            >
                                Pesan makanan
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

                    {weekData.dailyMenus.map((day) => {
                        const dateKey = formatOrderDate(day.date);
                        const isToday = dateKey === todayKey;
                        const active = selectedDayFilter === dateKey;
                        const hasMenu = day.menus.length > 0;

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
                                    aria-label={hasMenu ? `${day.menus.length} menu` : 'Belum ada menu'}
                                    className={`w-2 h-2 rounded-full ${
                                        hasMenu ? 'bg-[#16a34a]' : 'bg-[#d6d3d1]'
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
                        const isFutureOrToday = dateKey >= todayKey;
                        const groups = groupMenusByBreakTime(day.menus, weekData.shifts);

                        return (
                            <Card
                                key={day.date}
                                padding="none"
                                className={`overflow-hidden ${isToday ? 'border-2 border-[#f59e0b]' : ''}`}
                            >
                                <div
                                    className={`px-4 md:px-5 py-3 flex flex-wrap items-center justify-between gap-2 border-b ${
                                        isToday
                                            ? 'bg-[#fffbeb] border-[#fef3c7]'
                                            : 'bg-[#fafaf9] border-[#f0efed]'
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="font-bold text-[14.5px] text-[#1c1917]">
                                            {day.dayName}
                                        </span>
                                        <span className="text-[13px] text-[#78716c] font-medium">
                                            · {formatIndoDate(day.date)}
                                        </span>
                                        {isToday && <Badge variant="warning">Hari ini</Badge>}
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {groups.length > 0 && (
                                            <span className="text-[11.5px] font-semibold text-[#57534e] bg-[#fff] border border-[#e7e5e4] rounded-full px-2.5 py-0.5 tabular-nums">
                                                {day.menus.length} menu
                                            </span>
                                        )}
                                        {canOrder && isFutureOrToday && (
                                            <Button
                                                variant={groups.length > 0 ? 'primary' : 'secondary'}
                                                size="sm"
                                                onClick={() => navigate(`/?date=${dateKey}`)}
                                                leftIcon={<ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />}
                                            >
                                                Pesan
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
                                                    className="flex flex-col rounded-[13px] border border-[#e7e5e4] bg-[#fff] overflow-hidden hover:border-[#f59e0b]/70 hover:shadow-sm transition-all"
                                                >
                                                    {/* Visual Food Header */}
                                                    <div className="relative h-40 bg-[#fafaf9] overflow-hidden border-b border-[#f0efed]">
                                                        {displayMenu.menuItem.imageUrl ? (
                                                            <button
                                                                type="button"
                                                                aria-label={`Perbesar foto ${displayMenu.menuItem.name}`}
                                                                onClick={() => setSelectedImage(displayMenu.menuItem.imageUrl)}
                                                                className="group w-full h-full border-0 p-0 bg-transparent cursor-zoom-in block"
                                                            >
                                                                <img
                                                                    src={displayMenu.menuItem.imageUrl}
                                                                    alt={displayMenu.menuItem.name}
                                                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                                                />
                                                                <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-semibold backdrop-blur-sm">
                                                                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                                                                    Perbesar
                                                                </span>
                                                            </button>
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

                                                        <div className="mt-auto pt-2 border-t border-[#f5f5f4] flex items-center gap-1.5 text-[12px] text-[#78716c]">
                                                            <Store className="w-3.5 h-3.5 flex-shrink-0 text-[#a8a29e]" aria-hidden="true" />
                                                            <span className="truncate font-medium">
                                                                {displayMenu.menuItem.vendor.name}
                                                            </span>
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

            {selectedImage && <ImageLightbox src={selectedImage} onClose={() => setSelectedImage(null)} />}
        </div>
    );
}
