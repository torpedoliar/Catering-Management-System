# Modul: Auth & Keamanan Akses

## Fungsi
Autentikasi JWT (access token 15 menit + refresh token 30 hari), rotasi token ber-family (opsional via `ENABLE_TOKEN_ROTATION` atau `Settings.enableTokenRotation`), guard `mustChangePassword`, RBAC (`USER`, `ADMIN`, `CANTEEN`, `VENDOR`), dan pembatasan laju/CORS/proxy.

## File Inti
- `backend/src/routes/auth.routes.ts` — `POST /login`, `GET /me`, `PUT /me`, `POST /refresh`, `POST /logout`, `POST /change-password`
- `backend/src/middleware/auth.middleware.ts` — `authMiddleware`, `passwordChangeGuard`, `adminMiddleware`, `canteenMiddleware`, `vendorMiddleware`
- `backend/src/middleware/blockVendor.middleware.ts` — `blockVendorMiddleware` (tolak `VENDOR` dengan 403)
- `backend/src/middleware/rate-limit.middleware.ts` — rate limiter berbasis Redis (`authRateLimiter`, `orderCreateRateLimiter`, `checkinRateLimiter`, dll.)
- `backend/src/services/rate-limiter.service.ts` — `apiRateLimitMiddleware` (dipakai di rute order & `/auth/refresh`)
- `backend/src/services/token-cleanup.service.ts` — `cleanupExpiredTokens()` (dijalankan saat boot & tiap 24 jam)
- `backend/src/utils/env.ts` — `ENABLE_TOKEN_ROTATION`
- `frontend/src/contexts/AuthContext.tsx` — axios instance `api`, interceptor Bearer + antrean refresh 401 + event `force-logout`
- `frontend/src/components/ForcePasswordChange.tsx` — layar wajib ganti password
- `frontend/src/pages/LoginPage.tsx` — halaman login
- `frontend/src/pages/admin/SecurityPage.tsx` — toggle rotasi token & tinjau audit/keamanan

## Relasi & Kontrak
- **Tabel Prisma**: `User` (`role`, `mustChangePassword`, `vendorId`, `isActive`), `RefreshToken` (`token` SHA-256, `tokenFamilyId`, `replacedById`, `revokedReason`), `Settings.enableTokenRotation`, `AuditLog`.
- **Cache Redis**: `mustChangePassword:${userId}` (TTL 60 detik; wajib diinvalidasi saat admin mengubah `mustChangePassword` atau reset password di `backend/src/routes/user.routes.ts`).
- **Dipanggil oleh**: hampir seluruh route backend (`authMiddleware`), semua halaman frontend (`api` dari `frontend/src/contexts/AuthContext.tsx`).
- **Memanggil**: `backend/src/services/cache.service.ts`, `backend/src/services/audit.service.ts` (`logAuth`), `backend/src/lib/prisma.ts`.
- **Kontrak Token**: JWT `HS256`, issuer `catering-api`. Claim `vendorId` disisipkan saat sign. Web memakai cookie `HttpOnly` (`refreshToken`, `withCredentials: true`); native Capacitor memakai body + `@capacitor/preferences` (`token`, `refreshToken`).
- **Security Headers**: diatur di reverse proxy (Nginx Proxy Manager), bukan di `backend/src/index.ts`.

## Perintah Tes
```bash
cd backend && npm test -- src/middleware/blockVendor.middleware.test.ts
```
Cek regresi black-box (butuh server berjalan): `bash scripts/security-regression-test.sh`.

## Jebakan yang Terbukti dari Kode
- `backend/src/middleware/auth.middleware.ts:158-160`: komentar menyebut fail-closed lebih aman, tetapi catch block sebenarnya memanggil `next()` (fail-open) jika cache/DB bermasalah.
- Whitelist `passwordChangeGuard` juga mengizinkan `POST /api/sse/ticket` dan `/api/health`, walau JSDoc hanya mencantumkan 4 endpoint `/api/auth/*`.
- `req.user.vendorId` diambil dari claim JWT (tidak di-query ulang per request); jika admin mengubah `User.vendorId`, user vendor harus login ulang agar claim terbarui.
- `frontend/src/contexts/AuthContext.tsx`: jangan tempel Bearer ke `/auth/refresh`, `/auth/login`, `/auth/logout`; di native, jika rotasi aktif, `res.data.refreshToken` wajib disimpan ulang ke Preferences agar tidak memicu family-revoke.
- `backend/src/index.ts`: `CORS_ORIGIN=*` sengaja membuat server gagal boot; `TRUST_PROXY` default `1` (ubah ke `2` jika ada proxy tambahan di depan NPM).
- `backend/src/index.ts:251`: `setInterval(cleanupExpiredTokens, 24h)` tidak dihentikan di `shutdown()`.
