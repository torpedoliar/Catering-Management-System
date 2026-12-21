# Menu Selection Modal & Direct Order Implementation Plan

**Goal:** Build an e-commerce-style `MenuDetailModal` with large food imagery and shopping-cart summary, and integrate it into both `OrderPage` (Pesan Makanan) and `FoodMenuPage` (Lihat Menu) so employees can inspect menus clearly and order directly from either page.

**Architecture:** Single reusable `<dialog>`-based `MenuDetailModal` component (`frontend/src/components/order/MenuDetailModal.tsx`) driven by controlled props (`days`, `activeDate`, `selectedDates`, shift/canteen options, callbacks). Both pages remain single source of truth for their API data and cart state.

**Tech Stack:** React 18, TypeScript, Tailwind CSS, Lucide icons, native `<dialog>` (`showModal`, `closedby="any"` + Safari pointer fallback, `overscroll-behavior: contain`).

## Global Constraints

- 1 employee = 1 meal portion per day (`POST /api/orders/bulk`).
- `VENDOR` role cannot order (`canOrder = user?.role !== 'VENDOR'`).
- `user.preferredCanteenId` locks canteen selection to that canteen.
- Zero new npm dependencies; zero backend changes.
- Indonesian UI copy matching existing pages; `eslint --max-warnings 0` and `tsc && vite build` must pass.

---

### Task 1: Native Dialog CSS & `MenuDetailModal.tsx`

**Files:**
- Modify: `frontend/src/index.css`
- Create: `frontend/src/components/order/MenuDetailModal.tsx`

- [ ] Add `dialog:modal` and `dialog::backdrop` `overscroll-behavior: contain` rules to `frontend/src/index.css`.
- [ ] Create `MenuDetailModal.tsx` exporting `MenuDetailModal`, `MenuDetailDay`, `MenuDetailItem`, `MenuDetailShiftOption`, `MenuDetailCanteenOption`.
- [ ] Include: native `<dialog>` with `showModal()`, `closedby="any"` + Safari outside-click fallback, `ArrowLeft`/`ArrowRight` day navigation, large `aspect-[4/3]` `object-contain` photo with click-to-zoom toggle (`object-cover` / fullscreen-ish zoom), multi-menu thumbnail switcher, full meal details, optional Shift/Kantin selectors (`allowShiftCanteenEdit`), `+ Tambah ke pesanan` / `Hapus dari pesanan` action, and sticky cart footer (`X pesanan dipilih`, removable date chips, `Lanjut pilih`, `Pesan X hari`).

### Task 2: Integrate `MenuDetailModal` into `OrderPage.tsx`

**Files:**
- Modify: `frontend/src/pages/OrderPage.tsx`

- [ ] Replace `previewMenuImage` lightbox with `activeDetailDate` + `MenuDetailModal`.
- [ ] Make every date card in section 3 clickable to open `MenuDetailModal` (including read-only dates: `Sudah dipesan`, `Lewat batas`, `Libur`, `Diblokir`).
- [ ] Close `MenuDetailModal` after `handleBulkOrder` completes.

### Task 3: Direct Ordering & `MenuDetailModal` in `FoodMenuPage.tsx`

**Files:**
- Modify: `frontend/src/pages/FoodMenuPage.tsx`

- [ ] When `canOrder`, fetch `/api/shifts/for-user-range`, `/api/orders/my-orders` (for current week), and `/api/canteens`; refresh on SSE order/shift/holiday/settings events.
- [ ] Maintain cart state (`selectedDates`, `selectedShift`, `selectedCanteen`, `isOrdering`, `activeDetailDate`).
- [ ] Show order status badges on each day/menu card; clicking any menu card or day's `Pesan` button opens `MenuDetailModal` with `allowShiftCanteenEdit={true}`.
- [ ] Add sticky bottom cart bar when `selectedDates.length > 0` to submit `POST /api/orders/bulk` directly from Lihat Menu.
- [ ] Remove duplicate `ImageLightbox`.

### Task 4: Verification

- [ ] Run `npm run build` and `npm run lint` in `frontend/`.
- [ ] Commit all changes cleanly.
