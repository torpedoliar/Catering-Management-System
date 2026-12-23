# Modul: Pengguna & Struktur Organisasi

## Fungsi
Manajemen akun karyawan (`USER`, `ADMIN`, `CANTEEN`, `VENDOR`), foto profil, reset password, impor/templat Excel karyawan & struktur organisasi (`Company` → `Division` → `Department` → `DepartmentShift`), serta migrasi struktur dari field legacy string pada `User`.

## File Inti
- `backend/src/routes/user.routes.ts` — `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id`, `POST /import`, `GET /export/template`, `POST /:id/reset-password`
- `backend/src/routes/company.routes.ts` — CRUD `Company`, `Division`, `Department`, `POST /migrate-from-users`, `GET /export/template`, `POST /import`
- `backend/src/utils/validation.ts` — `createUserSchema`, `updateUserSchema`
- `frontend/src/pages/admin/UserManagementPage.tsx` — CRUD user, impor Excel, assign kantin/vendor/blacklist
- `frontend/src/pages/admin/CompanyManagementPage.tsx` — hierarki perusahaan, divisi, departemen, shift yang diizinkan, hari kerja (`workDays`)

## Relasi & Kontrak
- **Tabel Prisma**: `User` (`externalId` unik untuk login HRIS, `nik` unik khusus check-in, `company`/`division`/`department` string legacy + FK `departmentId`, `preferredCanteenId`, `vendorId`, `mustChangePassword`), `Company`, `Division` (unik `[companyId, name]`), `Department` (unik `[divisionId, name]`, `workDays` default `"1,2,3,4,5"`, `defaultShiftId` legacy), `DepartmentShift` (unik `[departmentId, shiftId]`).
- **Cache Redis**: `mustChangePassword:${userId}` (diinvalidasi di `user.routes.ts` saat `PUT /:id` mengubah flag atau `reset-password`), serta `canteens:active` / `canteens:all`.
- **Memanggil**: `backend/src/middleware/auth.middleware.ts`, `backend/src/services/cache.service.ts`, `backend/src/services/audit.service.ts` (`logUserManagement`, `logOrganization`), `backend/src/lib/prisma.ts`, `exceljs`, `multer` (5 MB).
- **Dipanggil oleh**: `backend/src/routes/order/shared.ts` (`getAllowedShiftIdsForUser` membaca `DepartmentShift` dan fallback string legacy), `frontend/src/pages/admin/UserManagementPage.tsx`, `CompanyManagementPage.tsx`, `BlacklistPage.tsx`.

## Perintah Tes
Tidak ada file `*.test.ts` khusus untuk `user.routes.ts` atau `company.routes.ts` (belum ada unit test langsung). Uji kompilasi:
```bash
cd backend && npm run build
```

## Jebakan yang Terbukti dari Kode
- **Field denormalisasi/legacy**: `User` menyimpan string `company`, `division`, `department` sekaligus FK `departmentId`. Jaga keduanya tetap sinkron saat menulis; `getAllowedShiftIdsForUser()` di `backend/src/routes/order/shared.ts:61-74` masih fallback mencari berdasarkan kombinasi 3 string tersebut jika `departmentId` kosong.
- **`externalId` vs `nik`**: `externalId` dipakai untuk login; `nik` khusus pencarian/verifikasi check-in. Jangan campur keduanya.
- **Invalidasi cache `mustChangePassword`**: setiap perubahan flag `mustChangePassword` atau reset password wajib menghapus key `mustChangePassword:${userId}` di Redis agar `passwordChangeGuard` tidak melayani nilai lama hingga 60 detik.
- **Batas upload**: multer `memoryStorage()` di `user.routes.ts` dibatasi `5 * 1024 * 1024` byte (5 MB) untuk mencegah OOM saat unggah foto/Excel.
- Perubahan `User.vendorId` tidak langsung mengubah claim JWT `req.user.vendorId` pada sesi aktif sampai user vendor login ulang.
