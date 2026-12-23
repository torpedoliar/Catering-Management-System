# CLAUDE.md

Peta navigasi dan aturan inti untuk repo **Catering Management System** (`backend/` v1.10.0 Express+Prisma+PostgreSQL, `frontend/` v1.8.0 React+Vite+Capacitor, root `version.json` v2.10.0).

## Aturan Navigasi
1. Mulai dari tabel modul di bawah; cari dan baca hanya file di modul terkait terlebih dahulu.
2. Ikuti caller atau modul lain hanya jika kontrak API, tabel Prisma, event SSE, atau helper bersama berubah.
3. Percayai kode, `backend/package.json`, `frontend/package.json`, dan `backend/prisma/schema.prisma` di atas dokumen lama.

## Aturan Wajib
- **Fake-UTC**: `backend/src/index.ts` memaksa `TZ='UTC'`; `getNow()`/`getNowUTC()` menyimpan jam dinding lokal. Jangan pakai `new Date()` untuk logika bisnis backend, dan jangan konversi timezone di frontend (pakai `formatToWIB`/`*WIB` dari `frontend/src/utils/timezone.ts`). Rincian: `docs/modules/time-cutoff.md`.
- **Helper lintas-modul (jangan buat ulang)**: `backend/src/utils/orderDate.ts` (`parseOrderDate`, `toOrderDateKey`, `safeDateFromBody`, `addDaysToKey`), `backend/src/services/cache.service.ts` (`getCachedSettings()` — jangan query `prisma.settings.find*` di luar `settings.routes.ts`), `backend/src/lib/prisma.ts`, `frontend/src/utils/dateHelpers.ts`, dan `api` dari `frontend/src/contexts/AuthContext.tsx`.
- **Keamanan & transaksi**: gunakan `blockVendorMiddleware` pada semua mutasi order/check-in (`VENDOR` → 403); buat order selalu via `runSerializable` + `createOrderWithCapacityCheck` (`CapacityError` → 409). Jangan tambah header keamanan (HSTS/CSP/X-Frame-Options) di Express — sudah diatur di Nginx Proxy Manager. Pertahankan komentar ID audit (`R-xxx`, `F-xxx`, `T1`-`T3`, `S1`-`S4`) terkait `scripts/security-regression-test.sh`.
- **Konvensi data & UI**: teks UI/pesan error memakai Bahasa Indonesia (`backend/src/utils/errorMessages.ts`). Jaga field denormalisasi tetap sinkron (mis. `Order.checkedInBy` + `checkedInById`, `User.company/division/department` + `departmentId`). Pertahankan composite index di `backend/prisma/schema.prisma`.
- **Rahasia & environment**: jangan commit `.env` atau dump DB di `backups/`. Cek `GET /api/health` untuk health check. Login seed lokal: `admin` / `admin123`.

## Perintah Build, Test & Lint
- Backend (`backend/`): `npm run dev` | `npm run build` | `npm start` | `npm test` (`vitest run`) | `npm run test:watch` | `npm run pm2:build-start` | `npm run prisma:generate` | `npm run prisma:migrate` | `npm run prisma:seed`
- Frontend (`frontend/`): `npm run dev` (port 3011) | `npm run build` | `npm run lint` | `npm run cap:build` (Android, `--mode capacitor`) | `npm run cap:build:ios` (iOS)
- Docker: tersedia `docker-compose.example.yml` dan `docker-compose.npm.yml` (tidak ada `docker-compose.yml`).

## Peta Modul
| Kerja di | Mulai dari | Baca |
| --- | --- | --- |
| Auth, JWT, rotasi token, RBAC, rate limit | `backend/src/routes/auth.routes.ts`, `frontend/src/contexts/AuthContext.tsx` | `docs/modules/auth.md` |
| Waktu Fake-UTC, NTP, shift, cutoff, libur | `backend/src/services/time.service.ts`, `backend/src/utils/orderDate.ts` | `docs/modules/time-cutoff.md` |
| Pemesanan, kuota, bulk, batal, biaya, ekspor, kiosk | `backend/src/routes/order/index.ts`, `backend/src/services/order.service.ts` | `docs/modules/orders.md` |
| Check-in QR/manual, foto bukti, kantin | `backend/src/routes/order/checkin.ts`, `frontend/src/pages/canteen/CheckInPage.tsx` | `docs/modules/checkin-canteen.md` |
| No-show cron, strike, blacklist | `backend/src/services/noshow.service.ts`, `backend/src/services/scheduler.ts` | `docs/modules/noshow-blacklist.md` |
| Karyawan, impor Excel, company/divisi/dept | `backend/src/routes/user.routes.ts`, `backend/src/routes/company.routes.ts` | `docs/modules/users-org.md` |
| Menu mingguan, rating, manajemen & portal vendor | `backend/src/routes/weekly-menu.routes.ts`, `backend/src/routes/vendor.routes.ts` | `docs/modules/menu-vendor.md` |
| SSE, Web Push, FCM, notifikasi lokal, deep-link | `backend/src/controllers/sse.controller.ts`, `frontend/src/contexts/SSEContext.tsx` | `docs/modules/realtime-notifications.md` |
| Keluhan, sanggahan, pengumuman, perjanjian, SMTP | `backend/src/routes/message.routes.ts`, `backend/src/routes/announcement.routes.ts` | `docs/modules/comms-feedback.md` |
| Bootstrap, Redis/cache, audit, settings, backup, update | `backend/src/index.ts`, `backend/src/services/server.service.ts` | `docs/modules/platform-ops.md` |
| Router, Layout, UI primitives, Vite/Capacitor | `frontend/src/App.tsx`, `frontend/src/components/Layout/navConfig.ts` | `docs/modules/frontend-shell.md` |
