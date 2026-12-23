# Modul: No-Show & Blacklist

## Fungsi
Memproses pesanan `ORDERED` yang melewati akhir shift menjadi `NO_SHOW` secara terjadwal (cron) atau manual (admin), menghitung strike (`noShowCount`), auto-blacklist atomik bila `Settings.autoBlacklistEnabled` aktif, kedaluwarsa blacklist otomatis, dan pemblokiran pemesanan lewat middleware ber-cache Redis.

## File Inti
- `backend/src/services/noshow.service.ts` — `processNoShows()`, `ensureActiveBlacklist()`, `resetNoShowCount()`, `getNoShowStats()`, `cancelOrdersForBlacklistedUser()`
- `backend/src/services/scheduler.ts` — `startScheduler()`, `stopScheduler()`, `isSchedulerActive()` (cron no-show `:05` tiap jam + expire blacklist + auto-backup `02:00`)
- `backend/src/middleware/blacklist.middleware.ts` — `blacklistMiddleware`, `checkAndExpireBlacklists()`
- `backend/src/routes/blacklist.routes.ts` — `GET /`, `GET /check`, `POST /`, `POST /:id/unblock`, `PUT /:id`, `POST /reset-strikes/:userId`
- `backend/src/routes/order/admin.ts` — `POST /api/orders/process-noshows`
- `frontend/src/pages/admin/BlacklistPage.tsx` — manajemen blacklist & reset strike
- `frontend/src/pages/SettingsPage.tsx` — menampilkan status blacklist pengguna

## Relasi & Kontrak
- **Tabel Prisma**: `Order` (`ORDERED` → `NO_SHOW`), `User` (`noShowCount`), `Blacklist` (`isActive`, `endDate`, index `[userId, isActive, endDate]`), `Settings` (`autoBlacklistEnabled`, `blacklistStrikes`, `blacklistDuration`, `autoBackupEnabled`, `autoBackupInterval`, `lastAutoBackup`), `AuditLog`.
- **Cache Redis**: `blacklist:active:${userId}` (TTL 60 detik, diinvalidasi saat `ensureActiveBlacklist()`, unblock, update, atau `checkAndExpireBlacklists()`).
- **Event SSE dipancarkan**: `order:noshow`, `user:blacklisted`, `user:unblocked`, `user:strikes-reset`.
- **Memanggil**: `backend/src/services/order.service.ts` (`runSerializable`, `OrderService`), `backend/src/services/time.service.ts`, `backend/src/utils/shift-utils.ts` (`calculateShiftEndDateTime`), `backend/src/utils/orderDate.ts`, `backend/src/services/notification.service.ts`, `backend/src/services/audit.service.ts`, `backend/src/services/cache.service.ts`.
- **Dipanggil oleh**: `backend/src/index.ts` (`startScheduler` / `stopScheduler`), `backend/src/routes/order/create.ts` & `bulk.ts` (`blacklistMiddleware`), `backend/src/routes/message.routes.ts` (sanggahan `APPEAL`).

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk `noshow.service.ts` atau `blacklist.middleware.ts` (belum ada unit test langsung). Uji kompilasi:
```bash
cd backend && npm run build
```

## Jebakan yang Terbukti dari Kode
- `backend/src/services/noshow.service.ts:112` memanggil `prisma.settings.findUnique({ where: { id: 'default' } })` langsung, melewati `getCachedSettings()`.
- `backend/src/services/noshow.service.ts:18` memakai flag in-memory `isProcessingNoShows`, yang hanya melindungi dalam satu proses Node; jika cron dan `POST /api/orders/process-noshows` beradu antar-worker PM2, pembuatan blacklist tetap aman berkat `ensureActiveBlacklist()` dengan `runSerializable`.
- `backend/src/services/scheduler.ts:24-27`: scheduler hanya aktif di instance PM2 `0` (`INSTANCE_ID || NODE_APP_INSTANCE`).
- `backend/src/services/scheduler.ts:86-89`: update `Settings.lastAutoBackup` tidak menginvalidasi `CACHE_KEYS.SETTINGS` (TTL 30 menit).
- `backend/src/services/scheduler.ts:76,99` memakai `new Date()` riil (UTC) dan `toLocaleString('id-ID')` pada proses `TZ=UTC`, bukan `getNow()` (Fake-UTC).
- Lookback no-show adalah 30 hari (`addDaysToKey(toOrderDateKey(today), -30)`) agar shift malam/24 jam dan backlog downtime tetap tertangkap.
- Jika admin mengaktifkan `autoBlacklistEnabled` lewat Settings, aturan UI/API mereset strike dan meminta konfirmasi password (cek `backend/src/routes/settings.routes.ts` jika mengubah alur ini).
