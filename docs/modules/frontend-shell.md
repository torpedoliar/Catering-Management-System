# Modul: Frontend Shell, Routing & UI Primitives

## Fungsi
Entrypoint SPA React + Vite + Capacitor, routing & gating peran (`ProtectedRoute`), tata letak persistent (`Layout`, `MobileBottomNav`, `CommandPalette`), komponen UI bersama (`components/ui/*`), kamus terjemahan Bahasa Indonesia, pemetaan error frontend, serta konfigurasi build web/Android/iOS.

## File Inti
- `frontend/src/main.tsx` — bootstrap React, handler `vite:preloadError`, init Capacitor
- `frontend/src/App.tsx` — `BrowserRouter`, `ProtectedRoute`, `GlobalNavListener` (`hallofood:navigate`), `ToastLimit` (maks 3 toast), `MotionConfig` (`framer-motion`)
- `frontend/src/components/Layout/Layout.tsx`, `MobileBottomNav.tsx`, `CommandPalette.tsx`, `navConfig.ts`
- `frontend/src/components/ui/index.ts` — `Badge`, `BarChart`, `Button`, `Card`, `DataTable`, `Drawer`, `EmptyState`, `Field`, `Modal`, `PageHeader`, `Pagination`, `ProgressBar`, `SegmentedControl`, `Skeleton`, `StatTile`, `Tabs`, `toastStyle`
- `frontend/src/constants/translations.ts` — teks UI Bahasa Indonesia
- `frontend/src/utils/errorHandler.ts` — pemetaan pesan error API ke Bahasa Indonesia
- `frontend/src/index.css` — styling global & Tailwind
- `frontend/vite.config.ts` — port `3011`, `manualChunks`, `chunkSizeWarningLimit: 500`
- `frontend/capacitor.config.ts` — `appId: 'co.id.santosjayaabadi.hallofood'`, `appName: 'HalloFood'`, `webDir: 'dist'`, `cleartext: false`

## Relasi & Kontrak
- **Rute publik**: `/login`, `/kiosk` (di luar `Layout`).
- **Rute autentikasi**:
  - `USER | ADMIN | CANTEEN`: `/`, `/menu`, `/history` (eager-loaded).
  - Semua role (termasuk `VENDOR`): `/settings`, `/about`, `/terms`.
  - `ADMIN`: `/admin/*` (24 halaman lazy-loaded).
  - `CANTEEN | ADMIN`: `/canteen`, `/canteen/checkin` (lazy-loaded).
  - `VENDOR | ADMIN`: `/vendor`, `/vendor/pickup-stats` (lazy-loaded).
- **Memanggil**: `frontend/src/contexts/AuthContext.tsx` (`api`, `useAuth`), `frontend/src/contexts/SSEContext.tsx`, `/api/shifts`, `/api/messages` (di `Layout.tsx`).
- **Dipanggil oleh**: seluruh halaman di `frontend/src/pages/`.

## Perintah Tes & Build
```bash
cd frontend && npm run lint && npm run build
```
Build mobile: `npm run cap:build` (Android) / `npm run cap:build:ios` (iOS). Tidak ada test runner otomatis di `frontend/package.json`.

## Jebakan yang Terbukti dari Kode
- **Perbedaan build Android vs iOS di `frontend/package.json`**: `cap:build` menjalankan `npm run build -- --mode capacitor` (memuat `.env.capacitor` agar `VITE_API_URL` terisi), sedangkan `cap:build:ios` hanya menjalankan `npm run build` tanpa `--mode capacitor`.
- **Lint script**: `npm run lint` tidak memasang `--max-warnings 0` (berbeda dengan catatan di dokumen lama).
- **`framer-motion` terpasang** (`^14.14.0` di `frontend/package.json`) dan dipakai di `App.tsx` (`MotionConfig`); peringatan lama bahwa library ini tidak ada sudah tidak berlaku.
- **`ProtectedRoute`** di `App.tsx:76-82` otomatis me-redirect `VENDOR` ke `/vendor` bila mencoba mengakses halaman user/admin, dan menampilkan `ForcePasswordChange` saat `user.mustChangePassword === true`.
- Halaman admin/canteen/vendor memakai `React.lazy`, jadi error import chunk ditangani oleh listener `vite:preloadError` di `frontend/src/main.tsx`.
- Semua string UI memakai Bahasa Indonesia — ikuti konvensi bahasa sekitar saat mengubah teks atau pesan error.
