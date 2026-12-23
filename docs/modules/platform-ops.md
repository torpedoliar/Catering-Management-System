# Modul: Platform, Operasional, Settings & Backup

## Fungsi
Bootstrap Express & lifecycle server (graceful shutdown, Redis, NTP, scheduler), singleton Prisma, cache Redis (`getCachedSettings` + deduplikasi stampede), settings & branding, audit log, pemantauan performa/PM2/uptime, backup & restore PostgreSQL, serta cek/eksekusi update aplikasi dari `version.json`.

## File Inti
- `backend/src/index.ts` — mount seluruh router `/api/*`, `TZ='UTC'`, CORS, body limit 1 MB, `trust proxy`, `errorHandler`, `shutdown()`
- `backend/src/lib/prisma.ts` — singleton PrismaClient
- `backend/src/services/redis.service.ts` — koneksi Redis tunggal
- `backend/src/services/cache.service.ts` — `cacheService` (memakai ulang client `redisService`), `CACHE_KEYS.SETTINGS = 'settings:default'`, `CACHE_TTL.SETTINGS = 1800`, `getCachedSettings()`
- `backend/src/services/audit.service.ts` & `backend/src/routes/audit.routes.ts` — `createAuditLog()`, `log*()`, `/api/audit/*` (`cleanup` default retensi 90 hari, min 7)
- `backend/src/routes/settings.routes.ts` & `backend/src/utils/settingsView.ts` — `/api/settings/*` & branding, masking `smtpPass` dan filter field admin-only
- `backend/src/services/server.service.ts` & `backend/src/routes/server.routes.ts` — `/api/server/*` (`version`, `performance`, `pm2-status`, `backup/*`, `restore/*`, `uptime/*`), `assertSafeSqlDump()`
- `backend/src/services/uptime.service.ts` — pencatatan `STARTUP`/`SHUTDOWN` (`ServerUptimeLog`)
- `backend/src/routes/version.routes.ts` — `/api/version/*` (`GET /`, `/check`, `/update-status`, `POST /update`, `POST /restart`)
- `backend/src/middleware/error.middleware.ts`, `backend/src/middleware/validate.middleware.ts`, `backend/src/utils/errorMessages.ts`
- `frontend/src/pages/admin/DashboardPage.tsx`, `SettingsPage.tsx`, `BrandingSettingsPage.tsx`, `AuditLogPage.tsx`, `BackupRestorePage.tsx`, `PerformancePage.tsx`, `UptimeHistoryPage.tsx`, `UpdatePage.tsx`, `frontend/src/components/UpdatePrompt.tsx`, `frontend/src/pages/AboutPage.tsx`

## Relasi & Kontrak
- **Tabel Prisma**: `Settings` (row tunggal `id = "default"`), `AuditLog`, `Backup` (`IN_PROGRESS | COMPLETED | FAILED`), `ServerUptimeLog`.
- **Event SSE dipancarkan**: `settings:updated`, `branding:updated`.
- **Konfigurasi root**: `version.json` (saat ini `2.10.0`, terpisah dari `backend/package.json` `1.10.0` dan `frontend/package.json` `1.8.0`), `backend/ecosystem.config.js`, `docker-compose.example.yml`, `docker-compose.npm.yml`, `nginx/nginx.conf`.
- **Health check**: `GET /api/health`.
- **Dipanggil oleh**: seluruh modul backend (`prisma`, `cacheService`, `audit.service`, `errorHandler`).

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk infra/ops (belum ada unit test langsung). Uji kompilasi:
```bash
cd backend && npm run build && cd ../frontend && npm run build
```

## Jebakan yang Terbukti dari Kode
- **Bug drain shutdown di `backend/src/index.ts:146,204`**: `shutdown()` membaca `(app as any).server`, tetapi hasil `app.listen(PORT, ...)` tidak pernah disimpan ke properti tersebut. Akibatnya `closeServer` selalu langsung selesai tanpa menunggu request aktif rampung.
- **`backend/src/routes/version.routes.ts:184-209`**: `POST /api/version/update` menjalankan `git pull origin main` dan **`npx prisma db push --accept-data-loss`** secara langsung — berisiko menghapus kolom/data jika schema berbeda dari DB produksi.
- **`assertSafeSqlDump()` (`backend/src/services/server.service.ts:299`)**: restore menjalankan `psql -f`, sehingga hanya mengizinkan meta-command `\connect`, `\restrict`, `\unrestrict` demi mencegah eksekusi perintah shell dari file upload. `BACKUP_DIR` default `/app/backups`.
- **Query `Settings` langsung**: hanya `settings.routes.ts` (dan `cache.service.ts`) yang semestinya query `prisma.settings.findUnique/findFirst`; pengecualian yang masih ada di kode: `email.service.ts:40` dan `noshow.service.ts:112`.
- **`branding:updated`** dipancarkan di `settings.routes.ts`, tetapi belum ada di `ALL_EVENTS` pada `frontend/src/contexts/SSEContext.tsx`.
- **Jangan tambah header keamanan di Express** (HSTS/CSP/X-Frame-Options) — sudah terpusat di Nginx Proxy Manager (menghindari duplikasi header).
- **`docker-compose.yml`** tidak ada di repo (yang tersedia: `docker-compose.example.yml` dan `docker-compose.npm.yml`).
- Folder `backups/` ada di root repo — jangan commit dump database.
