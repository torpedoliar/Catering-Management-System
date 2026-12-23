# Modul: Waktu (Fake-UTC), Shift, Cutoff & Libur

## Fungsi
Menjaga konsistensi waktu lokal dengan model "Fake UTC" / "Shifted UTC", sinkronisasi NTP, konfigurasi shift & jam istirahat per hari (`ShiftDayBreak`), aturan cutoff dua mode (`per-shift` dan `weekly`), serta kalender hari libur & auto-libur Minggu/nasional.

## File Inti
- `backend/src/services/time.service.ts` — `getNow()`, `getNowUTC()`, `getToday()`, `getTomorrow()`, `getTimeToday()`, `parseDateToCateringTime()`, `isPastCutoff*()`, `isDateOrderableWeekly()`, `initNTPService()`, `syncNTP()`, `stopNTPScheduler()`
- `backend/src/utils/orderDate.ts` — `parseOrderDate()`, `toOrderDateKey()`, `toOrderDateKeyFromPrisma()`, `safeDateFromBody()`, `isSameCateringDay()`, `addDaysToKey()`
- `backend/src/utils/shift-utils.ts` — `isOvernightShift()`, `resolveBreakTimeForDay()`, `calculateShiftStartDateTime()`, `calculateShiftEndDateTime()`, `calculateBreakWindow()`, `validateCheckinTimeWindow()`
- `backend/src/middleware/cutoff.middleware.ts` — validasi cutoff untuk pembuatan/perubahan pesanan
- `backend/src/routes/time.routes.ts` — `/api/time/*` (`/now`, `/info`, `/ntp`, `/ntp/sync`, `/timezones`, `/ntp-servers`)
- `backend/src/routes/shift.routes.ts` — `/api/shifts/*` (`/for-user`, `/for-user-range`, CRUD)
- `backend/src/routes/holiday.routes.ts` — `/api/holidays/*` (`/check/:date`, `/calendar/:year/:month`, `/bulk`, `/sundays/*`, `/national/*`)
- `frontend/src/utils/timezone.ts` — `formatToWIB()`, `formatDateTimeWIB()`, `formatTimeWIB()`, `formatDateWIB()`, `formatDateLongWIB()`
- `frontend/src/utils/dateHelpers.ts` — `getLocalDateString()`, `addDays()`, `formatOrderDateTime()`, `formatOrderDate()`, `formatOrderTime()`
- `frontend/src/pages/admin/ShiftConfigPage.tsx`, `frontend/src/pages/admin/CalendarPage.tsx`, `frontend/src/pages/admin/TimeSettingsPage.tsx`

## Relasi & Kontrak
- **Tabel Prisma**: `Shift`, `ShiftDayBreak` (unik `[shiftId, dayOfWeek]`), `Holiday` (unik `[date, shiftId]`; `shiftId = null` berarti seharian), `DepartmentShift`, `Settings` (`cutoffMode`, `cutoffDays`, `cutoffHours`, `maxOrderDaysAhead`, `weeklyCutoffDay/Hour/Minute`, `orderableDays`, `maxWeeksAhead`, `ntp*`, `sundayAutoHoliday`).
- **Event SSE dipancarkan**: `shift:updated`, `holiday:updated`, `settings:updated`.
- **Dipanggil oleh**: `backend/src/routes/order/*`, `backend/src/services/noshow.service.ts`, `backend/src/services/order.service.ts`, `backend/src/controllers/sse.controller.ts`, dan hampir semua halaman frontend.
- **Memanggil**: `backend/src/services/cache.service.ts` (`getCachedSettings()`), `backend/src/lib/prisma.ts`.

## Perintah Tes
```bash
cd backend && npm test -- src/services/time.service.test.ts src/utils/orderDate.test.ts src/utils/orderDate.bulk-identity.test.ts src/utils/checkin-window.test.ts
```
Skrip manual tambahan: `backend/scripts/verify-timezone.ts`.

## Jebakan yang Terbukti dari Kode
- `backend/src/index.ts:4` memaksa `process.env.TZ = 'UTC'`. `getNow()` menambahkan `cachedOffset` (NTP) + offset zona waktu ke UTC riil sehingga field UTC menyimpan jam dinding lokal.
- **`getNowUTC()` adalah alias dari `getNow()`**, bukan UTC riil — disengaja agar nilai yang ditulis ke DB tetap Fake-UTC.
- Jangan pakai `new Date()` langsung untuk logika bisnis backend, dan jangan melakukan konversi timezone di frontend (`toLocaleString`) untuk timestamp dari backend — gunakan `formatToWIB`/`*WIB` (pemotong substring netral timezone).
- `backend/src/middleware/cutoff.middleware.ts:43`: fallback `?? new Date(orderDate)` masih ada jika `parseOrderDate(orderDate)` mengembalikan `null`.
- `backend/src/services/scheduler.ts:76,99` memakai `new Date()` riil (UTC) dan `new Date().toLocaleString('id-ID')` untuk log auto-backup (belum memakai `getNow()`).
- Jangan hardcode Asia/Jakarta; timezone bisa diubah dari Settings (`Settings.ntpTimezone`).
