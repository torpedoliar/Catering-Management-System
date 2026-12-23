# Modul: Pesanan (Orders)

## Fungsi
Siklus hidup pemesanan makanan harian & bulk, penegakan kuota kantin secara transaksional (`SERIALIZABLE`), pembaruan & rating menu, pembatalan, daftar riwayat, statistik/analitik biaya, ekspor Excel, serta mode kiosk publik.

## File Inti
- `backend/src/routes/order/index.ts` — menggabungkan sub-router `/api/orders` (urutan mount penting)
- `backend/src/routes/order/shared.ts` — re-export dependensi, multer `upload` (5 MB), `checkinUploadDir`, `getAllowedShiftIdsForUser()`
- `backend/src/routes/order/list.ts` — `GET /my-orders`, `GET /today`
- `backend/src/routes/order/create.ts` — `POST /` (pesanan tunggal)
- `backend/src/routes/order/bulk.ts` — `POST /bulk` (pesanan banyak tanggal)
- `backend/src/routes/order/cancel.ts` — `POST /:id/cancel`
- `backend/src/routes/order/update.ts` — `PATCH /:id`, `POST /:id/rating`
- `backend/src/routes/order/admin.ts` — `GET /`, `POST /process-noshows`
- `backend/src/routes/order/stats.ts` — `GET /export`, `GET /stats/range`, `GET /stats/today`, `GET /stats/canteen-live`
- `backend/src/services/order.service.ts` — `runSerializable()`, `createOrderWithCapacityCheck()`, `CapacityError`, `DuplicateOrderError`, `CanteenShiftError`, `OrderService.cancelUserOrders()`
- `frontend/src/pages/OrderPage.tsx`, `frontend/src/pages/HistoryPage.tsx`, `frontend/src/pages/KioskPage.tsx`, `frontend/src/components/OrderBarcode.tsx`
- `frontend/src/pages/admin/OrderListPage.tsx`, `frontend/src/pages/admin/CostAnalysisPage.tsx`, `frontend/src/pages/admin/ExportPage.tsx`

## Relasi & Kontrak
- **Tabel Prisma**: `Order` (`status`: `ORDERED | PICKED_UP | NO_SHOW | CANCELLED`, `qrCode` unik, `mealPrice` historis), `Canteen`, `CanteenShift`, `Shift`, `MenuRating` (unik `orderId`), `DepartmentShift`, `AuditLog`.
- **Event SSE dipancarkan**: `order:created`, `order:bulk_created`, `order:cancelled`, `order:updated`, `order:noshow`, `order:checkin` (di modul check-in).
- **Middleware wajib pada mutasi**: `authMiddleware`, `blockVendorMiddleware` (`VENDOR` → 403), `cutoffMiddleware` (pada pembuatan/perubahan), `blacklistMiddleware` (pada pembuatan).
- **Memanggil**: `backend/src/services/time.service.ts`, `backend/src/utils/orderDate.ts`, `backend/src/services/cache.service.ts`, `backend/src/services/audit.service.ts` (`logOrder`), `backend/src/controllers/sse.controller.ts`.
- **Dipanggil oleh**: `backend/src/services/noshow.service.ts` (mengimpor `runSerializable`), `frontend/src/pages/OrderPage.tsx`, `HistoryPage.tsx`, `KioskPage.tsx`, `OrderListPage.tsx`, `CostAnalysisPage.tsx`, `ExportPage.tsx`, `DashboardPage.tsx`, `CheckInPage.tsx`, `CanteenDashboardPage.tsx`.
- **Barcode**: frontend memakai `jsbarcode` (Code 128) di `OrderBarcode.tsx` dengan nilai `ORDER-<uuid>`.

## Perintah Tes
```bash
cd backend && npm test -- src/services/order.service.test.ts src/utils/orderDate.bulk-identity.test.ts
```
Skrip manual tambahan: `backend/scripts/verify-race-api.ts`, `backend/scripts/verify-race-api.js`.

## Jebakan yang Terbukti dari Kode
- **Urutan mount di `backend/src/routes/order/index.ts`**: route literal & `checkin` harus di atas route berparameter `/:id`; `adminRoutes` (`GET /`) harus di akhir. Router tunggal (tidak ada lagi `order.routes.ts` terpisah).
- `backend/src/services/order.service.ts:145`: `canteenShift.capacity <= 0` langsung memperlakukan kuota shift sebagai tak terbatas dan **melewati** fallback `canteen.capacity`.
- Seluruh pembuatan order wajib lewat `runSerializable` + `createOrderWithCapacityCheck` agar cek duplikat hari (`-24h/+48h` + `toOrderDateKey`) dan cek kuota berada dalam satu transaksi `SERIALIZABLE` (retry `P2034` maksimal 4 kali); tangkap `CapacityError` → HTTP `409`.
- `OrderService.cancelUserOrders` memakai guard `status: 'ORDERED'` pada `updateMany` agar tidak menimpa pesanan yang sudah `PICKED_UP`.
- `order/update.ts` memancarkan event SSE `order:updated`, namun event tersebut **tidak terdaftar** di `ALL_EVENTS` pada `frontend/src/contexts/SSEContext.tsx` sehingga tidak diterima subscriber frontend.
- `GET /api/orders/stats/today` memakai `canteenMiddleware` (bukan `adminMiddleware`) dan mendukung `?fresh=1` serta mengembalikan `focusCards` + `focus` + `byShift`.
- `GET /api/orders/export` memakai paginasi cursor untuk mencegah OOM (`exceljs`).
