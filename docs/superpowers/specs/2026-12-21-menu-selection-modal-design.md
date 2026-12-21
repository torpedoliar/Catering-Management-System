# Menu Selection Modal & Direct Order on Lihat Menu — Design Spec

**Date:** 2026-12-21
**Scope:** Frontend (`OrderPage.tsx`, `FoodMenuPage.tsx`, new `MenuDetailModal.tsx`)
**Goal:** Give employees an online-shopping-style pop-up when selecting food menus so the meal photo, full menu details, and current order count/cart are clearly visible — and enable direct ordering from both **Pesan Makanan** (`OrderPage`) and **Lihat Menu** (`FoodMenuPage`).

---

## 1. User Problem & Domain Constraints

- On **Pesan Makanan** (`OrderPage.tsx`), date cards currently display a small `56×56px` thumbnail with 2-line truncated title/description; clicking the card toggles date selection immediately without showing a clear view of the meal.
- On **Lihat Menu** (`FoodMenuPage.tsx`), clicking "Pesan" redirects to `/?date=YYYY-MM-DD` instead of letting employees order directly while browsing the weekly menu.
- **Domain rule (unchanged):** 1 employee = 1 meal portion per day (multi-day bulk ordering via `POST /api/orders/bulk`). "Jumlah pesanan kita" means the total number of selected days/portions in the user's cart (e.g., `3 pesanan dipilih`).
- **Role rule (unchanged):** `VENDOR` role cannot order (`canOrder = user?.role !== 'VENDOR'`); `preferredCanteenId` locks canteen selection to the employee's assigned canteen.
- **No backend changes required.** Existing endpoints cover everything:
  - `GET /api/shifts/for-user-range`
  - `GET /api/orders/my-orders`
  - `GET /api/canteens`
  - `POST /api/orders/bulk`

---

## 2. Architecture & Component Boundaries

### 2.1 New Component: `frontend/src/components/order/MenuDetailModal.tsx`

A focused, reusable e-commerce-style modal shared by `OrderPage.tsx` and `FoodMenuPage.tsx`.

- **Overlay primitive:** Native `<dialog>` opened via `showModal()`, styled with `dialog:modal` and `dialog::backdrop` (`overscroll-behavior: contain` to prevent background scroll chaining without mutating `body.style.overflow`), `closedby="any"` plus a lightweight `pointerdown`/`pointerup` outside-click fallback for Safari.
- **Layout:**
  - **Header:**
    - Full date label (e.g., `Selasa, 22 Des 2026`) + status badge (`Dipilih` / `Tersedia` / `Sudah dipesan` / `Lewat batas` / `Libur` / `Diblokir`).
    - Day navigation buttons: `←` (Hari sebelumnya) and `→` (Hari berikutnya), also bound to `ArrowLeft` / `ArrowRight` when focus is not inside a form control.
    - Close button (`×`).
  - **Body (Desktop: 2-column grid `md:grid-cols-[1.15fr_1fr]`; Mobile: 1-column stack):**
    - **Left — Large Food Image Panel:**
      - Large framed photo (`aspect-[4/3]`, `object-contain` on `#fafaf9` surface with subtle border so full bento/meal trays are never cropped, plus toggleable zoom-to-fill or full-view).
      - If multiple `MenuItem` entries exist for the day/shift, show compact thumbnail selector strip below the main image to switch between items.
      - Empty state with `UtensilsCrossed` icon when `imageUrl` is null or menu is unscheduled.
    - **Right — Meal Details & Order Action:**
      - Full menu name (no `line-clamp`), category badge, vendor name (`Store` icon), full description, and menu `notes` callout if present.
      - Shift & Canteen display:
        - When `allowShiftCanteenEdit` is `false` (`OrderPage`), display read-only chips for active Shift and Canteen.
        - When `allowShiftCanteenEdit` is `true` (`FoodMenuPage`), render compact Shift & Canteen selectors (respecting `canOrder` per shift on that date and `user.preferredCanteenId` lock).
      - **Primary Action Area (1 portion/day):**
        - Available & not selected: Amber primary button **`+ Tambah ke pesanan`** → toggles date into `selectedDates`.
        - Available & selected: Highlighted status pill **`1 porsi di keranjang`** + secondary/danger button **`Hapus dari pesanan`**.
        - Unavailable / Read-only (`Sudah dipesan`, `Lewat batas`, `Libur`, `Diblokir`, or `VENDOR`): Informative status banner explaining why ordering is disabled; no add button.
  - **Sticky Shopping-Cart Footer:**
    - Left: `ShoppingBag` icon + bold count **`X pesanan dipilih`** (or `Belum ada pesanan dipilih`) + horizontally scrollable date chips (e.g. `Sel 22 Des ×`) allowing 1-click removal of any selected day directly from the cart bar.
    - Right: Secondary **`Lanjut pilih`** button (closes modal) + Primary **`Pesan X hari`** button (disabled when `selectedDates.length === 0` or ordering is blocked; submits `onSubmitOrder()` and closes modal on completion).

### 2.2 Integration in `frontend/src/pages/OrderPage.tsx`

- Add `activeDetailDate: string | null` state.
- Remove the old `previewMenuImage` lightbox state & `<Modal>` (replaced by `MenuDetailModal`).
- Clicking **any** date card in section "3 · Pilih tanggal & lihat menu" opens `MenuDetailModal` for that date (including read-only dates like `Sudah dipesan`, `Lewat batas`, `Libur` so users can still inspect the large photo & menu details).
- Clicking **any** date card opens `MenuDetailModal` cleanly (no separate quick-toggle button on the card); `Pilih semua` and `Hapus pilihan` buttons continue to work identically.
- Clicking a thumbnail on the card also opens `MenuDetailModal` (no separate lightbox needed).
- Pass `availableDates` (mapped to `MenuDetailDay[]`), `selectedDates`, `selectedShift`, `selectedCanteen`, `onToggleDate`, `onSubmitOrder`, `isOrdering`, and `allowShiftCanteenEdit={false}` into `MenuDetailModal`.
- After `handleBulkOrder` succeeds, close `MenuDetailModal` (`setActiveDetailDate(null)`) so the user sees the bulk order result banner and updated cards.

### 2.3 Integration in `frontend/src/pages/FoodMenuPage.tsx`

- When `canOrder` (`user?.role !== 'VENDOR'`), also load:
  - `/api/shifts/for-user-range` (orderable dates & per-date shifts with `canOrder`, holiday info)
  - `/api/orders/my-orders` for the current week's date range (to mark `Sudah dipesan`)
  - `/api/canteens` (with `user.preferredCanteenId` auto-selection & lock logic)
  - Subscribe to `ORDER_EVENTS`, `HOLIDAY_EVENTS`, `SHIFT_EVENTS`, `SETTINGS_EVENTS` via `useSSERefresh` so availability stays live.
- Add local cart state (`selectedDates`, `selectedShift`, `selectedCanteen`, `isOrdering`, `activeDetailDate`).
- Each day header & menu card displays its live order status badge (`Dipilih` / `Sudah dipesan` / `Tersedia` / `Lewat batas` / `Libur`).
- Clicking any menu card or the day's **`Pesan`** button opens `MenuDetailModal` for that date with `allowShiftCanteenEdit={true}` (pre-selecting the clicked group's shift if orderable, otherwise the first orderable shift).
- Add a sticky bottom shopping-cart bar on `FoodMenuPage` when `selectedDates.length > 0` showing `X pesanan dipilih · <Shift> · <Kantin>` + **`Hapus`** + **`Pesan X hari`** button (submits `POST /api/orders/bulk` directly, shows toast summary, clears cart, refreshes orders).
- Remove the duplicate `ImageLightbox` from `FoodMenuPage` and support click-to-zoom toggle on the large image inside `MenuDetailModal` so users can inspect full-resolution photos from either page.

---

## 3. Data Interface (`MenuDetailDay`)

```ts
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
        vendor?: {
            id: string;
            name: string;
            logoUrl?: string | null;
        } | null;
    };
}

export interface MenuDetailDay {
    date: string;           // YYYY-MM-DD
    dayName: string;        // e.g. "Selasa"
    formatted: string;      // e.g. "22 Des 2026"
    chipLabel: string;      // e.g. "Sel 22 Des"
    isToday: boolean;
    hasOrder: boolean;
    canOrder: boolean;
    isBlocked: boolean;
    holidayName?: string | null;
    menus: MenuDetailItem[];
}
```

---

## 4. Error Handling & Edge Cases

- **Shift mismatch on `FoodMenuPage`:** If the user selects dates across different shifts, `selectedShift` applies to the bulk order (same rule as `OrderPage`: `POST /api/orders/bulk` sends `{ orders: selectedDates.map(date => ({ date, shiftId: selectedShift })), canteenId }`). If a user changes shift in `MenuDetailModal` on `FoodMenuPage`, dates in `selectedDates` that cannot be ordered for the new shift are kept validated or flagged by the API response toast.
- **No menu scheduled for a date:** Still allows ordering if `canOrder` is true (matches existing `OrderPage` behavior), showing "Menu belum dijadwalkan" placeholder in the image panel.
- **Blacklist / Cutoff / Holiday / Already ordered:** Card remains clickable to view menu photo & details, while the add button is replaced by a clear status banner.
- **Mobile viewport:** Dialog uses `max-h-[92dvh]`, scrollable body, sticky header and sticky cart footer so the image, action button, and cart count are always reachable on small screens.

---

## 5. Verification Plan

1. `npm run build` (`tsc && vite build`) in `frontend/` passes with zero errors.
2. `npm run lint` (`eslint --max-warnings 0`) in `frontend/` passes with zero warnings.
3. Manual / browser check on both desktop and mobile viewports:
   - `OrderPage`: Click available card → modal opens with large photo, details, `+ Tambah ke pesanan`, prev/next navigation, cart count & chips in footer, submit `Pesan X hari`.
   - `OrderPage`: Click `Sudah dipesan` / `Lewat batas` / `Libur` card → modal opens read-only with large photo and status reason.
   - `FoodMenuPage`: Click menu card or `Pesan` → modal opens with Shift/Kantin selector, add multiple days, see sticky cart bar, submit `Pesan X hari` directly from Lihat Menu.
