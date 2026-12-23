# Modul: Realtime (SSE) & Notifikasi

## Fungsi
Streaming event realtime lintas worker PM2 lewat Server-Sent Events (ticket JWT + Redis pub/sub), notifikasi in-app (`Notification`), push hibrida (Web Push VAPID + Firebase Cloud Messaging native), pengingat lokal Capacitor hingga 7 hari ke depan, serta deep-link navigasi lintas platform.

## File Inti
- `backend/src/controllers/sse.controller.ts` — `sseManager` (koneksi, idle sweep, Redis pub/sub `sse:broadcast`, redaksi privasi `redactOrderEvent`)
- `backend/src/routes/sse.routes.ts` — `POST /ticket`, `GET /`, `GET /status`, `POST /broadcast`
- `backend/src/routes/notification.routes.ts` — `GET /`, `PUT /:id/read`, `PUT /read-all`, `POST /subscribe`, `POST /unsubscribe`, `POST /fcm-subscribe`, `POST /fcm-unsubscribe`
- `backend/src/services/notification.service.ts` — `NotificationService` (simpan DB + Web Push + FCM fire-and-forget)
- `backend/src/utils/notificationRoutes.ts` — `getNotificationDeepLink()`, `getAdminNotificationDeepLink()`
- `frontend/src/contexts/SSEContext.tsx` — `SSEProvider`, `ALL_EVENTS`, reconnect backoff+jitter, watchdog heartbeat 45 detik
- `frontend/src/components/Layout/NotificationBell.tsx` — lonceng notifikasi & mark read
- `frontend/src/services/push.service.ts` — `PushService` (registrasi FCM Capacitor → `/api/notifications/fcm-subscribe`)
- `frontend/src/services/notification-service.ts` — pengingat lokal Capacitor (`LocalNotifications`, jadwal 7 hari)
- `frontend/src/utils/notificationRoutes.ts` — padanan deep-link di sisi frontend
- `frontend/src/capacitor-init.ts` — StatusBar, SplashScreen, tombol back Android

## Relasi & Kontrak
- **Tabel Prisma**: `Notification` (`relatedType`: `ORDER | BLACKLIST | MESSAGE | NONE`, `relatedId` polimorfik), `PushSubscription` (`endpoint` unik untuk Web Push, `fcmToken` unik untuk FCM).
- **Channel Redis**: `sse:broadcast` (pubClient + subClient terpisah dari `redisService`).
- **Kontrak Navigasi**: custom event window `hallofood:navigate` + `serviceWorker` message + `sessionStorage.pendingNav` (cold-start tap), didengarkan oleh `GlobalNavListener` di `frontend/src/App.tsx`.
- **Memanggil**: `backend/src/services/time.service.ts`, `backend/src/lib/prisma.ts`, `web-push`, `firebase-admin`.
- **Dipanggil oleh**: hampir semua route mutasi backend (`sseManager.broadcast`), `noshow.service.ts`, `scheduler.ts`, `App.tsx`, `AnnouncementPopup.tsx`, halaman dashboard/check-in.

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk SSE atau notifikasi (belum ada unit test langsung). Uji kompilasi:
```bash
cd backend && npm run build && cd ../frontend && npm run build
```

## Jebakan yang Terbukti dari Kode
- **Ketidaksinkronan `ALL_EVENTS`**: `backend/src/routes/order/update.ts` memancarkan `order:updated` dan `backend/src/routes/settings.routes.ts` memancarkan `branding:updated`, tetapi keduanya **tidak ada** di `ALL_EVENTS` (`frontend/src/contexts/SSEContext.tsx:31-58`).
- **Ticket SSE bukan one-time**: JSDoc `backend/src/routes/sse.routes.ts:15` menyebut one-time ticket, tetapi implementasi hanya JWT stateless 30 detik (`purpose: 'sse'`) tanpa penyimpanan/konsumsi nonce.
- **Interval heartbeat vs watchdog**: server mengirim heartbeat setiap `15000` ms (`sse.routes.ts:103`), client watchdog `45_000` ms (`SSEContext.tsx:82`). Jika heartbeat dinaikkan melewati 45 detik, browser akan memutus-sambung terus-menerus dan melewatkan event.
- **Redaksi privasi T3**: `sse.controller.ts:25-51` menyensor payload event `order:*` dan `user:*` untuk non-ADMIN/non-pemilik (menghapus objek `order` agar tab check-in lama tidak memicu popup lintas PC).
- **Kapasitas koneksi**: `MAX_CLIENTS = 1000`, `MAX_CLIENTS_PER_USER = 50` (override env `SSE_MAX_CLIENTS_PER_USER`), idle timeout `5` menit.
- `firebase-service-account.json` bersifat opsional: jika file tidak ada atau tidak valid, `NotificationService` hanya menulis warning dan melanjutkan tanpa FCM native.
- `notificationRoutes.ts` ada di backend dan frontend — jaga pemetaan `NotificationRelatedType` tetap sinkron di keduanya.
