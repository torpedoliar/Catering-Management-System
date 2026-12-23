# Modul: Menu Mingguan, Rating & Vendor

## Fungsi
Katalog vendor dan item menu (`MenuItem`), penjadwalan menu mingguan (`SAME_ALL_SHIFTS` atau `DIFFERENT_PER_SHIFT`), lampiran menu + ringkasan rating (`MenuRating`) ke pesanan, serta dasbor/ekspor statistik vendor model joint-fulfillment.

## File Inti
- `backend/src/routes/vendor-management.routes.ts` — `/api/vendors/*` (CRUD vendor, admin)
- `backend/src/routes/vendor.routes.ts` — `/api/vendor/*` (`GET /weekly-summary`, `GET /weekly-summary/export`, `GET /available-weeks`, `GET /pickup-stats`)
- `backend/src/routes/menu-item.routes.ts` — `/api/menu-items/*` (CRUD + `/categories`, scoping kepemilikan `VENDOR`)
- `backend/src/routes/weekly-menu.routes.ts` — `/api/weekly-menu/*` (`GET /`, `/today`, `/tomorrow`, `/upcoming`, `/day`, `POST /`, `POST /copy`, `DELETE /:id`, `DELETE /week/:week/:year`)
- `backend/src/utils/weeklyMenu.ts` — `getUSWeekNumber()`, `attachMenusToOrders()`, `getMenuRatingMap()`
- `frontend/src/pages/FoodMenuPage.tsx`, `frontend/src/components/order/MenuDetailModal.tsx`
- `frontend/src/pages/admin/WeeklyMenuPage.tsx`, `frontend/src/pages/admin/VendorManagementPage.tsx`
- `frontend/src/pages/vendor/VendorDashboardPage.tsx`, `frontend/src/pages/vendor/VendorPickupStatsPage.tsx`

## Relasi & Kontrak
- **Tabel Prisma**: `Vendor`, `MenuItem` (`vendorId`), `WeeklyMenu` (unik `[weekNumber, year, dayOfWeek, shiftId]`, `menuMode`: `SAME_ALL_SHIFTS | DIFFERENT_PER_SHIFT`), `MenuRating` (unik `orderId`, `rating` 1..5), `Canteen.vendorId`, `User.vendorId`.
- **Event SSE dipancarkan**: `vendor:created`, `vendor:updated`, `vendor:deleted`, `menu:created`, `menu:updated`, `menu:deleted`, `weekly-menu:updated`.
- **Memanggil**: `backend/src/middleware/auth.middleware.ts` (`vendorMiddleware`, `adminMiddleware`), `backend/src/services/cache.service.ts`, `backend/src/controllers/sse.controller.ts`, `backend/src/lib/prisma.ts`.
- **Dipanggil oleh**: `backend/src/routes/order/list.ts` & `update.ts` (endpoint `POST /api/orders/:id/rating`), `frontend/src/pages/OrderPage.tsx`, `FoodMenuPage.tsx`, `DashboardPage.tsx`, `WeeklyMenuPage.tsx`, `VendorManagementPage.tsx`, `VendorDashboardPage.tsx`, `VendorPickupStatsPage.tsx`.

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk rute menu/vendor (belum ada unit test langsung). Skrip verifikasi manual:
```bash
node backend/scripts/verify-weekly-menu-bug.js
node backend/scripts/verify-weekly-menu-fix.js
```

## Jebakan yang Terbukti dari Kode
- **Model joint-fulfillment di `/api/vendor/*`**: `vendor.routes.ts` menampilkan seluruh pesanan realtime untuk `VENDOR` (tidak lagi memfilter lewat slot `WeeklyMenu`), sama seperti `ADMIN`. Namun user `VENDOR` tanpa `req.user.vendorId` tetap ditolak `403`.
- **Kepemilikan `MenuItem`**: `menu-item.routes.ts:142-154` memaksa `vendorId` milik pemanggil untuk role `VENDOR` dan menolak pengalihan kepemilikan.
- **Penomoran minggu**: gunakan `getUSWeekNumber()` di `backend/src/utils/weeklyMenu.ts`, bukan nomor minggu ISO; fallback resolusi menu selalu mengecek `shiftId === order.shiftId` dulu lalu `SAME_ALL_SHIFTS` (`shiftId === null`).
- **Role `VENDOR` diblokir dari order**: rute order mutasi wajib memakai `blockVendorMiddleware`; di frontend `ProtectedRoute` me-redirect `VENDOR` ke `/vendor`.
- Folder `frontend/src/pages/vendor/` kadang diabaikan alat pencarian/glob yang memfilter nama `vendor` — cek langsung path-nya jika tidak muncul di hasil search.
