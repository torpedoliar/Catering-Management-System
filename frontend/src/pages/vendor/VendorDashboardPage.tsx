import { useState, useEffect, useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { api } from '../../contexts/AuthContext';
import { useSSERefresh, ORDER_EVENTS } from '../../contexts/SSEContext';
import { getLocalDateString, formatOrderDate } from '../../utils/dateHelpers';
import { Button, Card, PageHeader, StatTile, Tabs, Badge, SkeletonCard } from '../../components/ui';

interface Shift {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    mealPrice: number;
    breakStartTime?: string | null;
    breakEndTime?: string | null;
}

interface ShiftGroup {
    key: string;
    label: string;
    shifts: Shift[];
    shiftIds: string[];
    isGrouped: boolean;
}

const groupShiftsByBreakTime = (shifts: Shift[]): ShiftGroup[] => {
    const groups: Map<string, Shift[]> = new Map();
    shifts.forEach((shift) => {
        const key =
            shift.breakStartTime && shift.breakEndTime
                ? `${shift.breakStartTime}–${shift.breakEndTime}`
                : `_shift_${shift.id}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(shift);
    });
    return Array.from(groups.entries())
        .map(([key, list]) => ({
            key,
            label: key.startsWith('_shift_') ? list[0].name : key,
            shifts: list,
            shiftIds: list.map((s) => s.id),
            isGrouped: !key.startsWith('_shift_'),
        }))
        .sort((a, b) => a.shifts[0].startTime.localeCompare(b.shifts[0].startTime));
};

interface Canteen {
    id: string;
    name: string;
    location: string | null;
}

type VendorShiftCellStatus = 'open' | 'fixed' | 'passed';

interface DayData {
    date: string;
    dayName: string;
    dayOfWeek: number;
    isHoliday: boolean;
    holidayName: string | null;
    isPast: boolean;
    byShift: Record<string, { ordered: number; pickedUp: number; noShow: number; cancelled: number }>;
    shiftStatus?: Record<string, VendorShiftCellStatus>;
    menuByShift?: Record<string, string[]>;
    byCanteen: Record<string, { ordered: number; location: string | null }>;
    byCanteenShift: Record<string, Record<string, number>>;
    total: number;
}

const CELL_STATUS_META: Record<
    VendorShiftCellStatus,
    {
        label: string;
        shortLabel: string;
        description: string;
        cellClass: string;
        dotClass: string;
        badgeClass: string;
    }
> = {
    fixed: {
        label: 'Fix order (sudah cut-off)',
        shortLabel: 'Fix order',
        description: 'Batas waktu pesan sudah lewat dan jam makan belum selesai — jumlah porsi sudah final.',
        cellClass: 'bg-[#dcfce7] text-[#15803d] border border-[#86efac]',
        dotClass: 'bg-[#16a34a]',
        badgeClass: 'bg-[#dcfce7] text-[#15803d] border border-[#86efac]',
    },
    open: {
        label: 'Belum cut-off',
        shortLabel: 'Belum cut-off',
        description: 'Batas waktu pesan belum lewat — jumlah order masih dapat bertambah atau dibatalkan.',
        cellClass: 'bg-[#fffbeb] text-[#b45309] border border-[#fde68a]',
        dotClass: 'bg-[#f59e0b]',
        badgeClass: 'bg-[#fffbeb] text-[#b45309] border border-[#fde68a]',
    },
    passed: {
        label: 'Shift sudah lewat',
        shortLabel: 'Sudah lewat',
        description: 'Waktu pengambilan makan / istirahat pada shift ini telah selesai.',
        cellClass: 'bg-[#e2e8f0]/80 text-[#475569] border border-[#cbd5e1]',
        dotClass: 'bg-[#64748b]',
        badgeClass: 'bg-[#e2e8f0]/80 text-[#475569] border border-[#cbd5e1]',
    },
};

function getGroupCellStatus(day: DayData, group: ShiftGroup): VendorShiftCellStatus | 'holiday' {
    if (day.isHoliday) return 'holiday';
    const statuses = group.shiftIds
        .map((id) => day.shiftStatus?.[id])
        .filter((s): s is VendorShiftCellStatus => !!s);

    if (statuses.length === 0) {
        return day.isPast ? 'passed' : 'open';
    }
    if (statuses.every((s) => s === 'passed')) return 'passed';
    if (statuses.every((s) => s !== 'open')) return 'fixed';
    return 'open';
}

interface WeeklyData {
    week: number;
    year: number;
    weekStart: string;
    weekEnd: string;
    shifts: Shift[];
    canteens: Canteen[];
    dailyData: DayData[];
    summary: {
        totalOrders: number;
        totalPickedUp: number;
        totalNoShow: number;
        totalCancelled: number;
        totalCost: number;
        avgPerDay: number;
    };
}

interface AvailableWeek {
    week: number;
    year: number;
    label: string;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];

function formatShortDate(dateStr: string): string {
    const key = formatOrderDate(dateStr);
    const [, m, d] = key.split('-').map(Number);
    if (!m || !d) return key;
    return `${d} ${MONTH_SHORT[m - 1] || ''}`;
}

export default function VendorDashboardPage() {
    const [isLoading, setIsLoading] = useState(true);
    const [data, setData] = useState<WeeklyData | null>(null);
    const [availableWeeks, setAvailableWeeks] = useState<AvailableWeek[]>([]);
    const [selectedWeek, setSelectedWeek] = useState<number>(0);
    const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
    const [activeCanteenTab, setActiveCanteenTab] = useState<string>('all');

    const loadAvailableWeeks = useCallback(async () => {
        try {
            const res = await api.get('/api/vendor/available-weeks');
            setAvailableWeeks(res.data.weeks || []);
            if (res.data.currentWeek) {
                setSelectedWeek(res.data.currentWeek);
                setSelectedYear(res.data.currentYear);
            }
        } catch (error) {
            console.error('Failed to load available weeks:', error);
            toast.error('Gagal memuat data minggu');
        }
    }, []);

    const loadWeeklyData = useCallback(async () => {
        if (!selectedWeek) return;
        setIsLoading(true);
        try {
            const res = await api.get(`/api/vendor/weekly-summary?week=${selectedWeek}&year=${selectedYear}`);
            setData(res.data);
        } catch (error) {
            console.error('Failed to load weekly data:', error);
            toast.error('Gagal memuat rekap mingguan');
        } finally {
            setIsLoading(false);
        }
    }, [selectedWeek, selectedYear]);

    useEffect(() => {
        loadAvailableWeeks();
    }, [loadAvailableWeeks]);

    useEffect(() => {
        if (selectedWeek) loadWeeklyData();
    }, [selectedWeek, selectedYear, loadWeeklyData]);

    useSSERefresh(ORDER_EVENTS, loadWeeklyData);

    const currentIdx = availableWeeks.findIndex(
        (w) => w.week === selectedWeek && w.year === selectedYear
    );
    const goPrevWeek = () => {
        if (currentIdx >= 0 && currentIdx < availableWeeks.length - 1) {
            const prev = availableWeeks[currentIdx + 1];
            setSelectedWeek(prev.week);
            setSelectedYear(prev.year);
        }
    };
    const goNextWeek = () => {
        if (currentIdx > 0) {
            const next = availableWeeks[currentIdx - 1];
            setSelectedWeek(next.week);
            setSelectedYear(next.year);
        }
    };

    const shiftGroups = useMemo(() => (data ? groupShiftsByBreakTime(data.shifts) : []), [data]);
    const todayKey = getLocalDateString();

    const exportToExcel = async () => {
        if (!data) return;
        toast.loading('Menyiapkan file Excel…', { id: 'vendor-export' });
        try {
            const params = new URLSearchParams({
                week: String(data.week),
                year: String(data.year),
            });
            if (activeCanteenTab !== 'all') {
                params.append('canteenId', activeCanteenTab);
            }
            const res = await api.get(`/api/vendor/weekly-summary/export?${params}`, {
                responseType: 'blob',
            });
            const blob = new Blob([res.data], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `rekap-vendor-minggu-${data.week}-${data.year}.xlsx`;
            link.click();
            URL.revokeObjectURL(url);
            toast.success('Ekspor Excel berhasil', { id: 'vendor-export' });
        } catch {
            toast.error('Ekspor Excel gagal', { id: 'vendor-export' });
        }
    };

    if (isLoading && !data) {
        return (
            <div className="w-full space-y-4">
                <SkeletonCard lines={2} />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                    <SkeletonCard lines={2} />
                    <SkeletonCard lines={2} />
                    <SkeletonCard lines={2} />
                    <SkeletonCard lines={2} />
                </div>
                <SkeletonCard lines={6} />
            </div>
        );
    }

    const canteenTabs = data
        ? [
              { id: 'all', label: 'Semua kantin', count: data.summary.totalOrders.toLocaleString('id-ID') },
              ...data.canteens.map((c) => {
                  const totalC = data.dailyData.reduce(
                      (sum, day) => sum + (day.byCanteen[c.id]?.ordered || 0),
                      0
                  );
                  return { id: c.id, label: c.name, count: totalC.toLocaleString('id-ID') };
              }),
          ]
        : [];

    const getCellCount = (day: DayData, group: ShiftGroup) => {
        if (activeCanteenTab === 'all') {
            return group.shiftIds.reduce((sum, id) => sum + (day.byShift[id]?.ordered || 0), 0);
        }
        return group.shiftIds.reduce(
            (sum, id) => sum + (day.byCanteenShift?.[activeCanteenTab]?.[id] || 0),
            0
        );
    };

    const getRowTotal = (day: DayData) => {
        if (activeCanteenTab === 'all') return day.total;
        return day.byCanteen[activeCanteenTab]?.ordered || 0;
    };

    const footerGroupTotals = shiftGroups.map((g) =>
        data ? data.dailyData.reduce((sum, day) => sum + getCellCount(day, g), 0) : 0
    );
    const footerGrandTotal = data ? data.dailyData.reduce((sum, day) => sum + getRowTotal(day), 0) : 0;

    return (
        <div className="w-full flex flex-col gap-[18px]">
            <PageHeader
                title="Rekap order makanan"
                subtitle={
                    data
                        ? `Minggu ${data.week} · ${formatShortDate(data.weekStart)}–${formatShortDate(data.weekEnd)} ${data.year}`
                        : 'Data order makanan mingguan'
                }
                actions={
                    <>
                        <div className="inline-flex items-center border border-[#e7e5e4] bg-[#fff] rounded-[10px] h-[38px]">
                            <button
                                type="button"
                                aria-label="Minggu sebelumnya"
                                disabled={currentIdx < 0 || currentIdx >= availableWeeks.length - 1}
                                onClick={goPrevWeek}
                                className="w-[38px] h-9 border-0 bg-transparent cursor-pointer text-[16px] text-[#44403c] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#fafaf9] rounded-l-[10px]"
                            >
                                ‹
                            </button>
                            <select
                                aria-label="Pilih minggu"
                                value={`${selectedWeek}-${selectedYear}`}
                                onChange={(e) => {
                                    const [w, y] = e.target.value.split('-');
                                    setSelectedWeek(parseInt(w, 10));
                                    setSelectedYear(parseInt(y, 10));
                                }}
                                className="border-0 border-x border-[#f0efed] px-2.5 h-9 text-[13px] font-semibold text-[#1c1917] bg-transparent cursor-pointer focus:outline-none"
                            >
                                {availableWeeks.map((w) => (
                                    <option key={`${w.week}-${w.year}`} value={`${w.week}-${w.year}`}>
                                        {w.label}
                                    </option>
                                ))}
                            </select>
                            <button
                                type="button"
                                aria-label="Minggu berikutnya"
                                disabled={currentIdx <= 0}
                                onClick={goNextWeek}
                                className="w-[38px] h-9 border-0 bg-transparent cursor-pointer text-[16px] text-[#44403c] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#fafaf9] rounded-r-[10px]"
                            >
                                ›
                            </button>
                        </div>

                        <Button variant="primary" onClick={exportToExcel} disabled={!data}>
                            Ekspor Excel
                        </Button>
                    </>
                }
            />

            {data && (
                <>
                    <section aria-label="Ringkasan minggu" className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                        <StatTile label="Total order" value={data.summary.totalOrders} />
                        <StatTile label="Diambil" value={data.summary.totalPickedUp} valueColor="#15803d" />
                        <StatTile label="Tidak diambil" value={data.summary.totalNoShow} valueColor="#b91c1c" />
                        <StatTile label="Dibatalkan" value={data.summary.totalCancelled} valueColor="#57534e" />
                    </section>

                    <Card padding="none" className="overflow-hidden">
                        <div className="px-4">
                            <Tabs
                                ariaLabel="Kantin"
                                items={canteenTabs}
                                value={activeCanteenTab}
                                onChange={setActiveCanteenTab}
                                layoutId="vendor-canteen-tab"
                            />
                        </div>

                        {/* Color Status Legend */}
                        <div
                            aria-label="Keterangan warna status shift"
                            className="px-4 py-3 bg-[#fafaf9] border-t border-b border-[#f0efed] flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px]"
                        >
                            <span className="font-bold text-[#44403c]">Keterangan warna:</span>
                            {(['fixed', 'open', 'passed'] as VendorShiftCellStatus[]).map((statusKey) => {
                                const meta = CELL_STATUS_META[statusKey];
                                return (
                                    <div key={statusKey} className="inline-flex items-center gap-2">
                                        <span
                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold ${meta.badgeClass}`}
                                        >
                                            <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                                            {meta.label}
                                        </span>
                                        <span className="text-[#78716c] hidden xl:inline">
                                            — {meta.description}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-[13.5px] min-w-[760px]">
                                <thead>
                                    <tr className="bg-[#fafaf9] text-[#57534e]">
                                        <th className="text-left px-4 py-3 font-semibold">Hari</th>
                                        {shiftGroups.map((g) => (
                                            <th key={g.key} className="text-right px-4 py-3 font-semibold">
                                                <div>{g.label}</div>
                                                {g.isGrouped && (
                                                    <div className="text-[11px] font-medium text-[#a8a29e]">
                                                        {g.shifts.map((s) => s.name).join(' · ')}
                                                    </div>
                                                )}
                                            </th>
                                        ))}
                                        <th className="text-right px-4 py-3 font-bold text-[#1c1917]">Total</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.dailyData.map((day) => {
                                        const isToday = formatOrderDate(day.date) === todayKey;
                                        const rowTotal = getRowTotal(day);
                                        return (
                                            <tr
                                                key={day.date}
                                                className={`border-t border-[#f5f5f4] ${
                                                    isToday ? 'bg-[#fffbeb]' : day.isHoliday ? 'bg-[#fee2e2]/30' : ''
                                                }`}
                                            >
                                                <td className="px-4 py-[11px]">
                                                    <b className="text-[#1c1917]">{day.dayName}</b>{' '}
                                                    <span className="text-[#78716c]">{formatShortDate(day.date)}</span>
                                                    {isToday && (
                                                        <Badge variant="warning" className="ml-1.5">
                                                            Hari ini
                                                        </Badge>
                                                    )}
                                                    {day.isHoliday && day.holidayName && (
                                                        <Badge variant="danger" className="ml-1.5">
                                                            {day.holidayName}
                                                        </Badge>
                                                    )}
                                                </td>
                                                {shiftGroups.map((g) => {
                                                    const val = getCellCount(day, g);
                                                    const cellStatus = getGroupCellStatus(day, g);
                                                    const statusMeta =
                                                        cellStatus === 'holiday' ? null : CELL_STATUS_META[cellStatus];
                                                    const menuNames = Array.from(
                                                        new Set(
                                                            g.shiftIds.flatMap((id) => day.menuByShift?.[id] || [])
                                                        )
                                                    );
                                                    const menuSummary = menuNames.join(', ');

                                                    return (
                                                        <td
                                                            key={g.key}
                                                            className="px-3 py-2 text-right tabular-nums align-top"
                                                            title={
                                                                statusMeta
                                                                    ? `${g.label} · ${statusMeta.label}: ${statusMeta.description}${menuSummary ? `\nMenu: ${menuSummary}` : ''}`
                                                                    : day.holidayName || 'Hari libur'
                                                            }
                                                        >
                                                            {statusMeta ? (
                                                                <div
                                                                    className={`inline-flex flex-col items-end justify-center min-w-[104px] max-w-[170px] px-2.5 py-1.5 rounded-[9px] transition-colors ${statusMeta.cellClass}`}
                                                                >
                                                                    <span className="text-[14px] font-extrabold leading-tight">
                                                                        {val > 0 ? val.toLocaleString('id-ID') : '–'}
                                                                    </span>
                                                                    <span className="text-[10px] font-semibold leading-tight mt-0.5 opacity-90">
                                                                        {statusMeta.shortLabel}
                                                                    </span>
                                                                    {menuSummary && (
                                                                        <span className="text-[10px] leading-tight mt-0.5 opacity-80 truncate max-w-full font-normal">
                                                                            {menuSummary}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <span className="text-[#a8a29e]">
                                                                    {val > 0 ? val.toLocaleString('id-ID') : '–'}
                                                                </span>
                                                            )}
                                                        </td>
                                                    );
                                                })}
                                                <td className="px-4 py-[11px] text-right font-extrabold tabular-nums text-[#1c1917]">
                                                    {rowTotal > 0 ? rowTotal.toLocaleString('id-ID') : '–'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                                <tfoot>
                                    <tr className="border-t-2 border-[#e7e5e4] bg-[#fafaf9] font-extrabold text-[#1c1917]">
                                        <td className="px-4 py-3">Total minggu</td>
                                        {footerGroupTotals.map((tot, idx) => (
                                            <td key={shiftGroups[idx]?.key || idx} className="px-4 py-3 text-right tabular-nums">
                                                {tot > 0 ? tot.toLocaleString('id-ID') : '–'}
                                            </td>
                                        ))}
                                        <td className="px-4 py-3 text-right tabular-nums text-[#b45309]">
                                            {footerGrandTotal.toLocaleString('id-ID')}
                                        </td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>

                        <div className="px-4 py-3 text-[12px] text-[#78716c] border-t border-[#f0efed] space-y-1">
                            <p className="m-0">
                                <b className="text-[#15803d]">Hijau (Fix order):</b> sudah lewat cut-off &amp; siap/sedang dimasak.{' '}
                                <b className="text-[#b45309]">Kuning (Belum cut-off):</b> jumlah masih bisa berubah.{' '}
                                <b className="text-[#475569]">Abu-abu (Shift sudah lewat):</b> jam pengambilan makan / istirahat sudah selesai.
                            </p>
                        </div>
                    </Card>
                </>
            )}
        </div>
    );
}
