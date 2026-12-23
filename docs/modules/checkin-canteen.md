# Modul: Check-in & Kantin

## Fungsi
Operasi pengambilan makanan di pos kantin: pemindaian barcode/QR (`ORDER-<uuid>`), pencarian identitas manual (exact/NIK/externalId/nama), validasi jendela jam istirahat shift, foto bukti pengambilan (`sharp`), pencegahan double-scan, statistik fokus jam istirahat, dan CRUD kantin + kuota per shift.

## File Inti
- `backend/src/routes/order/checkin.ts` — `GET /checkin/lookup`, `GET /:id/qrcode`, `POST /checkin/qr`, `POST /checkin/manual`
- `backend/src/routes/order/checkin.identity.ts` — `resolveCheckinIdentity()` (`exact | selection | none`)
- `backend/src/routes/order/checkin.photo.ts` — `savePickupPhoto()` (resize 400×400 WebP q80, prefix `private:<uuid>.webp`)
- `backend/src/routes/canteen.routes.ts` — `/api/canteens/*` (CRUD, `POST /:id/shifts`, `GET /for-order/:shiftId`)
- `frontend/src/pages/canteen/CheckInPage.tsx` — scanner kamera (`html5-qrcode`) + input manual/laser USB + popup hasil + kartu fokus `focusCards`
- `frontend/src/pages/canteen/CanteenDashboardPage.tsx` — dasbor operator kantin (`/api/canteens`, `/api/orders`)
- `frontend/src/pages/admin/CanteenManagementPage.tsx` — manajemen kantin & kapasitas shift

## Relasi & Kontrak
- **Tabel Prisma**: `Order` (`status`: `ORDERED` → `PICKED_UP`, `checkInTime`, `checkedInById`, `checkedInBy` denormalisasi, `checkinPhoto`), `Canteen` (`capacity`, `vendorId`), `CanteenShift` (unik `[canteenId, shiftId]`, `capacity`), `Settings` (`checkinPhotoEnabled`, `enforceCanteenCheckin`).
- **Event SSE dipancarkan**: `order:checkin`, `canteen:created`, `canteen:updated`, `canteen:deleted`.
- **Cache Redis**: `canteens:active`, `canteens:all` (diinvalidasi di `canteen.routes.ts` / `user.routes.ts`).
- **Memanggil**: `backend/src/utils/shift-utils.ts` (`validateCheckinTimeWindow`), `backend/src/routes/order/shared.ts` (`upload`, `checkinUploadDir`, `canteenMiddleware`, `blockVendorMiddleware`), `backend/src/services/cache.service.ts`, `backend/src/services/audit.service.ts`.
- **Dipanggil oleh**: `frontend/src/pages/canteen/CheckInPage.tsx`, `CanteenDashboardPage.tsx`, `CanteenManagementPage.tsx`, serta `OrderPage.tsx`/`HistoryPage.tsx`/`SettingsPage.tsx`/`UserManagementPage.tsx` (membaca `/api/canteens`).

## Perintah Tes
```bash
cd backend && npm test -- src/routes/order/checkin.identity.test.ts src/routes/order/checkin.photo.test.ts src/utils/checkin-window.test.ts
```
Skrip manual tambahan: `backend/scripts/verify-checkin-race.ts`.

## Jebakan yang Terbukti dari Kode
- **Foto check-in privat**: `checkinUploadDir` (`CHECKIN_PHOTO_DIR` atau `private-checkin-photos/`) terpisah dari folder publik `/uploads`; nilai di DB memakai prefix `private:<uuid>.webp`. Jangan sajikan folder ini langsung lewat `express.static`. Endpoint baca file foto privat: belum dipastikan (tidak ditemukan di scan `backend/src/routes/`).
- **Double check-in race guard**: `POST /checkin/qr` dan `POST /checkin/manual` memakai `updateMany` atomik dengan syarat `status: 'ORDERED'`; jangan ganti menjadi pola `find` lalu `update`.
- **Popup lintas PC**: `backend/src/controllers/sse.controller.ts` sengaja menghapus objek `order` lewat `redactOrderEvent()` untuk user non-ADMIN/non-pemilik supaya tab check-in lama di PC lain tidak memunculkan popup milik operator lain.
- **Batas SSE per akun**: `MAX_CLIENTS_PER_USER` default `50` (override `SSE_MAX_CLIENTS_PER_USER`), karena banyak PC pos kantin memakai satu akun `CANTEEN`.
- `CheckInPage.tsx` meminta `/api/orders/stats/today` dengan `fresh=1` agar pergantian jendela istirahat langsung terlihat, dan memformat waktu dengan `formatTimeWIB` (bukan `toLocaleString`).
- Jaga field denormalisasi `Order.checkedInBy` tetap sinkron dengan `Order.checkedInById` saat menulis check-in.
- Multer `upload` dibatasi 5 MB (`backend/src/routes/order/shared.ts:39`) karena `memoryStorage()` menahan buffer di RAM sebelum diproses `sharp`.
