# Modul: Pesan, Sanggahan, Pengumuman & Email

## Fungsi
Menangani keluhan kualitas makanan (`COMPLAINT`), alasan pembatalan (`CANCELLATION`), sanggahan `NO_SHOW` beserta bukti foto (`APPEAL`), siaran pengumuman & perjanjian pengguna (`Announcement` bertipe `ANNOUNCEMENT | AGREEMENT`), serta konfigurasi dan pengiriman email SMTP (`nodemailer`).

## File Inti
- `backend/src/routes/message.routes.ts` — `GET /`, `POST /`, `POST /appeal`, `PUT /:id/resolve`, `GET /my-messages`, `GET /export`
- `backend/src/routes/announcement.routes.ts` — `GET /active`, `GET /`, `GET /agreement/latest`, `POST /`, `PUT /:id`, `DELETE /:id`
- `backend/src/routes/email.routes.ts` — `GET /settings`, `PUT /settings`, `POST /test-connection`, `POST /send-test`
- `backend/src/services/email.service.ts` — `getEmailSettings()`, `updateEmailSettings()`, `testEmailConnection()`, `sendEmail()`, `sendTestEmail()`, `sendComplaintNotification()`, `resetEmailTransporter()`
- `frontend/src/pages/admin/MessagesPage.tsx`, `frontend/src/pages/HistoryPage.tsx` (kirim keluhan/sanggahan)
- `frontend/src/pages/admin/AnnouncementPage.tsx`, `frontend/src/pages/admin/UserAgreementPage.tsx`, `frontend/src/components/AnnouncementPopup.tsx`, `frontend/src/pages/TermsPage.tsx`
- `frontend/src/pages/admin/EmailSettingsPage.tsx`

## Relasi & Kontrak
- **Tabel Prisma**: `Message` (`type`: `COMPLAINT | CANCELLATION | APPEAL`, `status`: `PENDING | APPROVED | REJECTED`, `photoUrl`, `resolvedBy`, `resolvedAt`), `Announcement` (`type`: `ANNOUNCEMENT | AGREEMENT`, `priority`, `expiresAt`), `Settings` (`emailEnabled`, `smtp*`, `adminEmail`).
- **Event SSE dipancarkan**: `announcement:created`, `announcement:updated`, `announcement:deleted`.
- **Upload file**: foto bukti sanggahan disimpan di direktori runtime `uploads/appeals` (dibuat oleh `backend/src/routes/message.routes.ts`, disajikan lewat `/uploads`), multer dibatasi 5 MB.
- **Memanggil**: `backend/src/middleware/auth.middleware.ts`, `backend/src/services/email.service.ts` (`sendComplaintNotification`), `backend/src/services/cache.service.ts`, `backend/src/lib/prisma.ts`.
- **Dipanggil oleh**: `frontend/src/components/Layout/Layout.tsx` (`/api/messages`), `frontend/src/components/ForcePasswordChange.tsx` (`/api/announcements`), `AnnouncementPopup.tsx` (subscribe SSE `announcement:*`), `HistoryPage.tsx`, `MessagesPage.tsx`, `EmailSettingsPage.tsx`, `TermsPage.tsx`.

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk pesan, pengumuman, atau email (belum ada unit test langsung). Uji kompilasi:
```bash
cd backend && npm run build
```

## Jebakan yang Terbukti dari Kode
- `backend/src/services/email.service.ts:40` memanggil `prisma.settings.findUnique()` langsung alih-alih `getCachedSettings()`.
- `backend/src/routes/announcement.routes.ts:97`: `expiresAt` di-parse dengan `new Date(expiresAt)` mentah (bukan helper Fake-UTC `safeDateFromBody`/`parseDateToCateringTime`).
- Foto sanggahan (direktori runtime `uploads/appeals`) disajikan di bawah `/uploads` (publik via `express.static`), berbeda dengan foto check-in yang disimpan di direktori privat.
- `Settings.smtpPass` harus dimasking via `backend/src/utils/settingsView.ts` (`MASKED_SECRET = '********'`) saat dikirim ke client/admin.
- Multer di `message.routes.ts` dibatasi 5 MB (`fileSize: 5 * 1024 * 1024`); jangan hapus batas ini.
