import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    AlertCircle,
    Ban,
    CalendarDays,
    Check,
    ChevronLeft,
    ChevronRight,
    Clock,
    MapPin,
    Plus,
    ShoppingBag,
    Star,
    Store,
    Trash2,
    UtensilsCrossed,
    X,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import { Button } from '../ui';

export interface MenuDetailItem {
    id: string;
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

export interface MenuDetailDay {
    date: string;
    dayName: string;
    formatted: string;
    chipLabel: string;
    isToday: boolean;
    hasOrder: boolean;
    canOrder: boolean;
    isBlocked: boolean;
    holidayName?: string | null;
    menus: MenuDetailItem[];
}

export interface MenuDetailShiftOption {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    breakStartTime?: string | null;
    breakEndTime?: string | null;
    canOrder?: boolean;
}

export interface MenuDetailCanteenOption {
    id: string;
    name: string;
    disabled?: boolean;
    note?: string;
}

export interface MenuDetailModalProps {
    days: MenuDetailDay[];
    activeDate: string | null;
    onChangeDate: (date: string) => void;
    onClose: () => void;
    selectedDates: string[];
    onToggleDate: (date: string) => void;
    onSubmitOrder: () => void;
    isOrdering: boolean;
    canUserOrder?: boolean;
    canSubmitOrder?: boolean;
    activeShiftLabel?: string;
    activeCanteenLabel?: string;
    allowShiftCanteenEdit?: boolean;
    shifts?: MenuDetailShiftOption[];
    selectedShiftId?: string;
    onSelectShift?: (shiftId: string) => void;
    canteens?: MenuDetailCanteenOption[];
    selectedCanteenId?: string;
    onSelectCanteen?: (canteenId: string) => void;
}

export function MenuDetailModal({
    days,
    activeDate,
    onChangeDate,
    onClose,
    selectedDates,
    onToggleDate,
    onSubmitOrder,
    isOrdering,
    canUserOrder = true,
    canSubmitOrder = true,
    activeShiftLabel,
    activeCanteenLabel,
    allowShiftCanteenEdit = false,
    shifts = [],
    selectedShiftId = '',
    onSelectShift,
    canteens = [],
    selectedCanteenId = '',
    onSelectCanteen,
}: MenuDetailModalProps) {
    const titleId = useId();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    const [activeMenuIdx, setActiveMenuIdx] = useState(0);
    const [isZoomed, setIsZoomed] = useState(false);

    const activeIdx = useMemo(
        () => (activeDate ? days.findIndex((d) => d.date === activeDate) : -1),
        [days, activeDate]
    );
    const activeDay = activeIdx >= 0 ? days[activeIdx] : null;
    const isOpen = !!activeDay;

    // Reset sub-menu index & zoom when switching day (aligning with selected shift when editable)
    const activeMenus = useMemo(() => activeDay?.menus || [], [activeDay]);
    const activeMenusRef = useRef(activeMenus);
    activeMenusRef.current = activeMenus;
    const selectedShiftIdRef = useRef(selectedShiftId);
    selectedShiftIdRef.current = selectedShiftId;

    useEffect(() => {
        const list = activeMenusRef.current;
        const shiftId = selectedShiftIdRef.current;
        if (allowShiftCanteenEdit && shiftId && list.length > 0) {
            const exactIdx = list.findIndex((m) => m.shiftId === shiftId);
            const fallbackIdx = exactIdx >= 0 ? exactIdx : list.findIndex((m) => !m.shiftId);
            setActiveMenuIdx(fallbackIdx >= 0 ? fallbackIdx : 0);
        } else {
            setActiveMenuIdx(0);
        }
        setIsZoomed(false);
    }, [activeDate, allowShiftCanteenEdit]);

    // Sync native <dialog> modal open/close state
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (isOpen && !dialog.open) {
            dialog.showModal();
        } else if (!isOpen && dialog.open) {
            dialog.close();
        }
    }, [isOpen]);

    // Handle native close event & Safari light-dismiss fallback
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        const handleClose = () => {
            dialog.returnValue = '';
            setIsZoomed(false);
            setActiveMenuIdx(0);
            onCloseRef.current();
        };
        dialog.addEventListener('close', handleClose);

        // Fallback for browsers without <dialog closedby="any"> (e.g. Safari)
        let cleanupOutside: (() => void) | undefined;
        if (!('closedBy' in HTMLDialogElement.prototype)) {
            const isOutside = (e: PointerEvent) => {
                const r = dialog.getBoundingClientRect();
                return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
            };
            let pressedOutside = false;
            const onPointerDown = (e: PointerEvent) => {
                pressedOutside = isOutside(e);
            };
            const onPointerUp = (e: PointerEvent) => {
                if (pressedOutside && isOutside(e) && dialog.open) {
                    dialog.close();
                }
            };
            dialog.addEventListener('pointerdown', onPointerDown);
            dialog.addEventListener('pointerup', onPointerUp);
            cleanupOutside = () => {
                dialog.removeEventListener('pointerdown', onPointerDown);
                dialog.removeEventListener('pointerup', onPointerUp);
            };
        }

        return () => {
            dialog.removeEventListener('close', handleClose);
            cleanupOutside?.();
        };
    }, []);

    // ArrowLeft / ArrowRight keyboard navigation between days
    useEffect(() => {
        if (!isOpen || activeIdx < 0) return;

        const onKeyDown = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement | null)?.tagName;
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

            if (e.key === 'ArrowLeft' && activeIdx > 0) {
                e.preventDefault();
                onChangeDate(days[activeIdx - 1].date);
            } else if (e.key === 'ArrowRight' && activeIdx < days.length - 1) {
                e.preventDefault();
                onChangeDate(days[activeIdx + 1].date);
            }
        };

        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [isOpen, activeIdx, days, onChangeDate]);

    const dayMap = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);

    const menus = activeMenus;
    const safeMenuIdx = activeMenuIdx < menus.length ? activeMenuIdx : 0;
    const currentMenu = menus[safeMenuIdx] || null;

    const handleSelectMenuThumbnail = (idx: number, menuShiftId: string | null) => {
        setActiveMenuIdx(idx);
        if (!allowShiftCanteenEdit || !menuShiftId || !onSelectShift || menuShiftId === selectedShiftId) {
            return;
        }
        const targetShift = shifts.find((s) => s.id === menuShiftId);
        if (targetShift && targetShift.canOrder !== false) {
            onSelectShift(menuShiftId);
        }
    };

    const handleSelectShiftButton = (shiftId: string) => {
        onSelectShift?.(shiftId);
        if (menus.length === 0) return;
        const exactIdx = menus.findIndex((m) => m.shiftId === shiftId);
        const matchIdx = exactIdx >= 0 ? exactIdx : menus.findIndex((m) => !m.shiftId);
        if (matchIdx >= 0) {
            setActiveMenuIdx(matchIdx);
        }
    };

    const isSelected = activeDay ? selectedDates.includes(activeDay.date) : false;
    const canSelectThisDay = !!(
        canUserOrder &&
        activeDay &&
        !activeDay.hasOrder &&
        activeDay.canOrder &&
        !activeDay.isBlocked
    );

    const statusBadge = useMemo(() => {
        if (!activeDay) return null;
        if (isSelected) return { label: 'Dipilih (1 porsi)', cls: 'bg-[#f59e0b] text-[#1c1917]' };
        if (activeDay.hasOrder) return { label: 'Sudah dipesan', cls: 'bg-[#dcfce7] text-[#15803d]' };
        if (activeDay.isBlocked) return { label: 'Diblokir', cls: 'bg-[#fee2e2] text-[#991b1b]' };
        if (activeDay.holidayName) return { label: 'Libur', cls: 'bg-[#fee2e2] text-[#991b1b]' };
        if (!activeDay.canOrder) return { label: 'Lewat batas', cls: 'bg-[#f5f5f4] text-[#78716c]' };
        return { label: 'Tersedia', cls: 'bg-[#f5f5f4] text-[#57534e]' };
    }, [activeDay, isSelected]);

    const unavailableReason = useMemo(() => {
        if (!activeDay) return '';
        if (!canUserOrder) return 'Akun vendor hanya dapat melihat daftar menu.';
        if (activeDay.hasOrder) return 'Kamu sudah memiliki pesanan aktif untuk tanggal ini.';
        if (activeDay.isBlocked) return 'Akun sedang diblokir untuk pemesanan pada tanggal ini.';
        if (activeDay.holidayName) return `Hari libur (${activeDay.holidayName}) — tidak ada layanan katering.`;
        if (!activeDay.canOrder) return 'Batas waktu pemesanan untuk tanggal ini sudah lewat atau belum dibuka.';
        return '';
    }, [activeDay, canUserOrder]);

    const hasPrev = activeIdx > 0;
    const hasNext = activeIdx >= 0 && activeIdx < days.length - 1;
    const isHolidayClosed = !!(activeDay?.holidayName && !activeDay.canOrder);

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby={titleId}
            {...({ closedby: 'any' } as Record<string, string>)}
            className="menu-detail-dialog m-auto p-0 w-[calc(100%-24px)] max-w-[820px] bg-[#fff] border border-[#e7e5e4] rounded-[16px] shadow-[0_24px_60px_rgba(28,25,23,0.22)] overflow-hidden text-[#1c1917]"
        >
            {activeDay && (
                <>
                    {/* Header */}
                    <div className="px-4 sm:px-5 py-3.5 border-b border-[#f0efed] bg-[#fafaf9] flex items-center justify-between gap-3 flex-shrink-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex items-center gap-1 flex-shrink-0">
                                <button
                                    type="button"
                                    aria-label="Hari sebelumnya"
                                    disabled={!hasPrev}
                                    onClick={() => hasPrev && onChangeDate(days[activeIdx - 1].date)}
                                    className="w-8 h-8 rounded-[8px] border border-[#e7e5e4] bg-[#fff] inline-flex items-center justify-center text-[#44403c] hover:bg-[#f5f5f4] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
                                >
                                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="Hari berikutnya"
                                    disabled={!hasNext}
                                    onClick={() => hasNext && onChangeDate(days[activeIdx + 1].date)}
                                    className="w-8 h-8 rounded-[8px] border border-[#e7e5e4] bg-[#fff] inline-flex items-center justify-center text-[#44403c] hover:bg-[#f5f5f4] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
                                >
                                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                </button>
                            </div>

                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h1 id={titleId} className="m-0 text-[15px] sm:text-[16px] font-extrabold text-[#1c1917] truncate">
                                        {activeDay.dayName}, {activeDay.formatted}
                                    </h1>
                                    {activeDay.isToday && (
                                        <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-[#fef3c7] text-[#92400e]">
                                            Hari ini
                                        </span>
                                    )}
                                    {statusBadge && (
                                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadge.cls}`}>
                                            {isSelected && <Check className="w-3 h-3" aria-hidden="true" />}
                                            {statusBadge.label}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>

                        <button
                            type="button"
                            aria-label="Tutup dialog"
                            onClick={() => dialogRef.current?.close()}
                            className="w-8 h-8 rounded-[8px] border-0 bg-transparent inline-flex items-center justify-center text-[#78716c] hover:bg-[#e7e5e4]/60 hover:text-[#1c1917] cursor-pointer flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
                        >
                            <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                    </div>

                    {/* Body */}
                    <div className="menu-detail-dialog-body p-4 sm:p-5">
                        {isZoomed && currentMenu?.menuItem.imageUrl ? (
                            <div className="flex flex-col items-center gap-3">
                                <div className="relative w-full bg-[#1c1917] rounded-[12px] overflow-hidden flex items-center justify-center min-h-[220px] sm:min-h-[360px]">
                                    <img
                                        src={currentMenu.menuItem.imageUrl}
                                        alt={currentMenu.menuItem.name}
                                        className="menu-detail-zoom-img w-full h-auto object-contain cursor-zoom-out"
                                        onClick={() => setIsZoomed(false)}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setIsZoomed(false)}
                                        className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/70 text-white text-[12px] font-semibold border-0 cursor-pointer hover:bg-black/85"
                                    >
                                        <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                                        Kembali ke detail
                                    </button>
                                </div>
                                <p className="m-0 text-[13px] font-semibold text-[#44403c] text-center">
                                    {currentMenu.menuItem.name}
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-[1.15fr_1fr] gap-5 items-start">
                                {/* Left: Large Food Photo */}
                                <div className="space-y-2.5 min-w-0 w-full">
                                    <div className="relative block w-full h-[220px] sm:h-[260px] md:h-[300px] rounded-[13px] bg-[#fafaf9] border border-[#e7e5e4] overflow-hidden">
                                        {currentMenu?.menuItem.imageUrl ? (
                                            <>
                                                <img
                                                    src={currentMenu.menuItem.imageUrl}
                                                    alt={currentMenu.menuItem.name}
                                                    onClick={() => setIsZoomed(true)}
                                                    className="absolute inset-0 w-full h-full object-contain cursor-zoom-in"
                                                />
                                                <button
                                                    type="button"
                                                    aria-label="Perbesar foto menu"
                                                    onClick={() => setIsZoomed(true)}
                                                    className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1c1917]/75 text-white text-[11px] font-semibold border-0 cursor-pointer hover:bg-[#1c1917]/90 backdrop-blur-sm"
                                                >
                                                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                                                    Perbesar
                                                </button>
                                            </>
                                        ) : (
                                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#a8a29e] p-6 text-center">
                                                <div className="w-14 h-14 rounded-full bg-[#fffbeb] border border-[#fde68a] text-[#d97706] flex items-center justify-center">
                                                    <UtensilsCrossed className="w-7 h-7" aria-hidden="true" />
                                                </div>
                                                <span className="text-[12.5px] font-medium text-[#78716c]">
                                                    {currentMenu ? 'Foto menu belum tersedia' : 'Menu belum dijadwalkan'}
                                                </span>
                                            </div>
                                        )}

                                        {currentMenu?.menuItem.category && (
                                            <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-white/95 border border-[#e7e5e4] text-[#1c1917] text-[11px] font-bold shadow-sm">
                                                {currentMenu.menuItem.category}
                                            </span>
                                        )}
                                    </div>

                                    {/* Multi-menu thumbnail switcher */}
                                    {menus.length > 1 && (
                                        <div className="flex w-full min-w-0 items-center gap-2 overflow-x-auto pb-0.5">
                                            {menus.map((m, idx) => {
                                                const active = idx === safeMenuIdx;
                                                return (
                                                    <button
                                                        key={m.id}
                                                        type="button"
                                                        onClick={() => handleSelectMenuThumbnail(idx, m.shiftId)}
                                                        className={[
                                                            'flex items-center gap-2 px-2 py-1.5 rounded-[10px] border text-left flex-shrink-0 cursor-pointer transition-colors max-w-[200px]',
                                                            active
                                                                ? 'border-[#f59e0b] bg-[#fffbeb]'
                                                                : 'border-[#e7e5e4] bg-[#fff] hover:border-[#d6d3d1]',
                                                        ].join(' ')}
                                                    >
                                                        {m.menuItem.imageUrl ? (
                                                            <img
                                                                src={m.menuItem.imageUrl}
                                                                alt={m.menuItem.name}
                                                                className="w-9 h-9 rounded-[6px] object-cover flex-shrink-0"
                                                            />
                                                        ) : (
                                                            <div className="w-9 h-9 rounded-[6px] bg-[#f5f5f4] flex items-center justify-center text-[#a8a29e] flex-shrink-0">
                                                                <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
                                                            </div>
                                                        )}
                                                        <div className="min-w-0">
                                                            <div className="text-[11.5px] font-bold text-[#1c1917] truncate">
                                                                {m.menuItem.name}
                                                            </div>
                                                            {m.shiftName && (
                                                                <div className="text-[10px] text-[#78716c] truncate">
                                                                    {m.shiftName}
                                                                </div>
                                                            )}
                                                            {m.menuItem.ratingCount && m.menuItem.ratingCount > 0 && m.menuItem.avgRating !== null && m.menuItem.avgRating !== undefined ? (
                                                                <div className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#92400e] tabular-nums">
                                                                    <Star className="w-2.5 h-2.5 fill-[#f59e0b] text-[#f59e0b]" aria-hidden="true" />
                                                                    {m.menuItem.avgRating.toFixed(1)}
                                                                </div>
                                                            ) : null}
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Right: Details, Shift/Kantin & Order Action */}
                                <div className="flex flex-col gap-3.5 min-w-0">
                                    <div>
                                        <h2 className="m-0 text-[18px] sm:text-[19px] font-extrabold text-[#1c1917] leading-snug">
                                            {currentMenu ? currentMenu.menuItem.name : 'Menu belum dijadwalkan'}
                                        </h2>

                                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                            {currentMenu?.menuItem.vendor?.name && (
                                                <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#57534e]">
                                                    <Store className="w-3.5 h-3.5 text-[#a8a29e]" aria-hidden="true" />
                                                    <span>{currentMenu.menuItem.vendor.name}</span>
                                                </div>
                                            )}
                                            {currentMenu && (
                                                currentMenu.menuItem.ratingCount &&
                                                currentMenu.menuItem.ratingCount > 0 &&
                                                currentMenu.menuItem.avgRating !== null &&
                                                currentMenu.menuItem.avgRating !== undefined ? (
                                                    <span
                                                        title={`Rata-rata ${currentMenu.menuItem.avgRating} dari ${currentMenu.menuItem.ratingCount} ulasan`}
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#fffbeb] border border-[#fde68a] text-[#92400e] text-[11.5px] font-bold tabular-nums"
                                                    >
                                                        <Star className="w-3.5 h-3.5 fill-[#f59e0b] text-[#f59e0b]" aria-hidden="true" />
                                                        <span>{currentMenu.menuItem.avgRating.toFixed(1)}</span>
                                                        <span className="font-medium text-[#b45309]">({currentMenu.menuItem.ratingCount})</span>
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#f5f5f4] text-[#78716c] text-[11px] font-medium">
                                                        <Star className="w-3 h-3 text-[#a8a29e]" aria-hidden="true" />
                                                        <span>Belum ada rating</span>
                                                    </span>
                                                )
                                            )}
                                        </div>
                                    </div>

                                    {currentMenu?.menuItem.description && (
                                        <p className="m-0 text-[13px] text-[#57534e] leading-relaxed whitespace-pre-line bg-[#fafaf9] border border-[#f0efed] rounded-[10px] px-3 py-2.5">
                                            {currentMenu.menuItem.description}
                                        </p>
                                    )}

                                    {currentMenu?.notes && (
                                        <p className="m-0 text-[12px] text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded-[10px] px-3 py-2">
                                            {currentMenu.notes}
                                        </p>
                                    )}

                                    {/* Shift & Canteen info or selectors (hidden on full-day holiday) */}
                                    {!isHolidayClosed && (allowShiftCanteenEdit && canUserOrder ? (
                                        <div className="space-y-2.5 pt-1 border-t border-[#f0efed]">
                                            {shifts.length > 0 && (
                                                <div>
                                                    <label className="block text-[11.5px] font-bold text-[#57534e] mb-1">
                                                        Shift pesanan
                                                    </label>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {shifts.map((s) => {
                                                            const active = s.id === selectedShiftId;
                                                            const disabled = s.canOrder === false;
                                                            return (
                                                                <button
                                                                    key={s.id}
                                                                    type="button"
                                                                    disabled={disabled}
                                                                    onClick={() => handleSelectShiftButton(s.id)}
                                                                    className={[
                                                                        'px-2.5 py-1.5 rounded-[9px] text-[12px] font-semibold border transition-colors cursor-pointer',
                                                                        active
                                                                            ? 'border-[#f59e0b] bg-[#fffbeb] text-[#92400e]'
                                                                            : disabled
                                                                                ? 'border-[#f0efed] bg-[#fafaf9] text-[#a8a29e] cursor-not-allowed'
                                                                                : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1]',
                                                                    ].join(' ')}
                                                                >
                                                                    <span>{s.name}</span>
                                                                    <span className="ml-1 text-[10.5px] opacity-75 tabular-nums">
                                                                        {s.startTime}–{s.endTime}
                                                                    </span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}

                                            {canteens.length > 0 && (
                                                <div>
                                                    <label className="block text-[11.5px] font-bold text-[#57534e] mb-1">
                                                        Kantin
                                                    </label>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {canteens.map((c) => {
                                                            const active = c.id === selectedCanteenId;
                                                            return (
                                                                <button
                                                                    key={c.id}
                                                                    type="button"
                                                                    disabled={c.disabled}
                                                                    title={c.note}
                                                                    onClick={() => onSelectCanteen?.(c.id)}
                                                                    className={[
                                                                        'px-2.5 py-1.5 rounded-[9px] text-[12px] font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1',
                                                                        active
                                                                            ? 'border-[#f59e0b] bg-[#fffbeb] text-[#92400e]'
                                                                            : c.disabled
                                                                                ? 'border-[#f0efed] bg-[#fafaf9] text-[#a8a29e] cursor-not-allowed'
                                                                                : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1]',
                                                                    ].join(' ')}
                                                                >
                                                                    {c.disabled && <Ban className="w-3 h-3" aria-hidden="true" />}
                                                                    <span>{c.name}</span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        (activeShiftLabel || activeCanteenLabel) && (
                                            <div className="flex flex-wrap gap-2 pt-1 border-t border-[#f0efed] text-[12px] text-[#57534e]">
                                                {activeShiftLabel && (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#fafaf9] border border-[#e7e5e4] font-medium">
                                                        <Clock className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                                                        {activeShiftLabel}
                                                    </span>
                                                )}
                                                {activeCanteenLabel && (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#fafaf9] border border-[#e7e5e4] font-medium">
                                                        <MapPin className="w-3.5 h-3.5 text-[#b45309]" aria-hidden="true" />
                                                        {activeCanteenLabel}
                                                    </span>
                                                )}
                                            </div>
                                        )
                                    ))}

                                    {/* E-commerce Add / Remove Action Box */}
                                    <div className="pt-1">
                                        {canSelectThisDay ? (
                                            isSelected ? (
                                                <div className="rounded-[12px] border-2 border-[#f59e0b] bg-[#fffbeb] p-3 flex items-center justify-between gap-3">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span className="w-7 h-7 rounded-full bg-[#f59e0b] text-[#1c1917] inline-flex items-center justify-center flex-shrink-0">
                                                            <Check className="w-4 h-4" aria-hidden="true" />
                                                        </span>
                                                        <div className="min-w-0">
                                                            <div className="text-[13px] font-bold text-[#92400e]">
                                                                1 porsi di keranjang
                                                            </div>
                                                            <div className="text-[11px] text-[#b45309]">
                                                                Maks. 1 porsi per hari
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        onClick={() => onToggleDate(activeDay.date)}
                                                        leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                                                    >
                                                        Hapus
                                                    </Button>
                                                </div>
                                            ) : (
                                                <Button
                                                    variant="primary"
                                                    size="lg"
                                                    className="w-full"
                                                    onClick={() => onToggleDate(activeDay.date)}
                                                    leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
                                                >
                                                    Tambah ke pesanan (1 porsi)
                                                </Button>
                                            )
                                        ) : (
                                            <div className="rounded-[11px] border border-[#e7e5e4] bg-[#fafaf9] px-3 py-2.5 flex items-start gap-2 text-[12.5px] text-[#57534e]">
                                                <AlertCircle className="w-4 h-4 text-[#78716c] flex-shrink-0 mt-0.5" aria-hidden="true" />
                                                <span>{unavailableReason}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Sticky Shopping Cart Footer */}
                    {canUserOrder && (
                        <div className="border-t border-[#e7e5e4] bg-[#fafaf9] px-4 sm:px-5 py-3 space-y-2.5 flex-shrink-0">
                            {selectedDates.length > 0 && (
                                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                                    {selectedDates.map((d) => {
                                        const info = dayMap.get(d);
                                        const label = info?.chipLabel || d;
                                        const isCurrent = d === activeDay.date;
                                        return (
                                            <span
                                                key={d}
                                                className={[
                                                    'inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full text-[11.5px] font-bold flex-shrink-0 border',
                                                    isCurrent
                                                        ? 'bg-[#fef3c7] border-[#f59e0b] text-[#92400e]'
                                                        : 'bg-[#fff] border-[#fde68a] text-[#78350f]',
                                                ].join(' ')}
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() => info && onChangeDate(d)}
                                                    className="border-0 bg-transparent p-0 text-inherit font-inherit cursor-pointer inline-flex items-center gap-1"
                                                >
                                                    <CalendarDays className="w-3 h-3" aria-hidden="true" />
                                                    <span>{label}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={`Hapus ${label}`}
                                                    onClick={() => onToggleDate(d)}
                                                    className="w-4 h-4 rounded-full border-0 bg-transparent hover:bg-[#f59e0b]/25 inline-flex items-center justify-center text-[#92400e] cursor-pointer p-0"
                                                >
                                                    <X className="w-3 h-3" aria-hidden="true" />
                                                </button>
                                            </span>
                                        );
                                    })}
                                </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                                <div className="flex items-center gap-2.5">
                                    <div
                                        className={`w-9 h-9 rounded-[10px] flex items-center justify-center flex-shrink-0 ${
                                            selectedDates.length > 0
                                                ? 'bg-[#f59e0b] text-[#1c1917]'
                                                : 'bg-[#e7e5e4] text-[#78716c]'
                                        }`}
                                    >
                                        <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                                    </div>
                                    <div>
                                        <div className="text-[13.5px] font-extrabold text-[#1c1917] tabular-nums leading-tight">
                                            {selectedDates.length > 0
                                                ? `${selectedDates.length} pesanan dipilih`
                                                : 'Belum ada pesanan'}
                                        </div>
                                        <div className="text-[11px] text-[#78716c]">
                                            {selectedDates.length > 0
                                                ? (activeDay.hasOrder && !allowShiftCanteenEdit
                                                    ? `${selectedDates.length} porsi · 1 porsi per hari`
                                                    : [
                                                        `${selectedDates.length} porsi`,
                                                        activeShiftLabel,
                                                        activeCanteenLabel,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' · '))
                                                : 'Pilih menu lalu klik Tambah'}
                                        </div>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2 ml-auto">
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => dialogRef.current?.close()}
                                    >
                                        Lanjut pilih
                                    </Button>
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        disabled={selectedDates.length === 0 || !canSubmitOrder || isOrdering}
                                        loading={isOrdering}
                                        loadingText="Memproses…"
                                        onClick={onSubmitOrder}
                                    >
                                        {selectedDates.length > 0
                                            ? `Pesan ${selectedDates.length} hari`
                                            : 'Pesan'}
                                    </Button>
                                </div>
                            </div>
                        </div>
                    )}
                </>
            )}
        </dialog>
    );
}

export default MenuDetailModal;
