import { useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    Download,
    KeyRound,
    ShieldAlert,
    Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../contexts/AuthContext';
import { Button, Field, Input, Modal, Select } from '../ui';

export interface BulkResetCompanyOption {
    id: string;
    name: string;
    divisions: Array<{
        id: string;
        name: string;
        departments: Array<{ id: string; name: string }>;
    }>;
}

interface PreviewUser {
    id: string;
    externalId: string;
    nik: string | null;
    name: string;
    company: string | null;
    department: string | null;
    role: string;
}

interface PreviewResult {
    totalMatched: number;
    eligibleCount: number;
    excludedSelfCount: number;
    excludedAdminCount: number;
    exceedsLimit: boolean;
    maxLimit: number;
    sample: PreviewUser[];
}

interface ExecuteResult {
    message: string;
    summary: {
        totalMatched: number;
        resetCount: number;
        excludedSelfCount: number;
        excludedAdminCount: number;
        passwordMode: 'uniform' | 'unique';
        requiresChange: boolean;
        sessionsRevoked: boolean;
    };
    excelBase64?: string;
    excelFilename?: string;
}

interface BulkResetPasswordModalProps {
    open: boolean;
    initialScope: 'selected' | 'filter';
    selectedIds: string[];
    companies: BulkResetCompanyOption[];
    initialFilters?: {
        company?: string;
        department?: string;
        role?: string;
    };
    onClose: () => void;
    onSuccess: () => void;
}

function downloadBase64Excel(base64: string, filename: string) {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
}

export function BulkResetPasswordModal({
    open,
    initialScope,
    selectedIds,
    companies,
    initialFilters,
    onClose,
    onSuccess,
}: BulkResetPasswordModalProps) {
    const [scope, setScope] = useState<'selected' | 'filter'>(initialScope);
    const [company, setCompany] = useState('');
    const [division, setDivision] = useState('');
    const [department, setDepartment] = useState('');
    const [role, setRole] = useState('USER');
    const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');

    const [passwordMode, setPasswordMode] = useState<'unique' | 'uniform'>('unique');
    const [newPassword, setNewPassword] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [reason, setReason] = useState('');
    const [confirmedLargeBatch, setConfirmedLargeBatch] = useState(false);

    const [preview, setPreview] = useState<PreviewResult | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [result, setResult] = useState<ExecuteResult | null>(null);

    // Reset modal state whenever opened
    useEffect(() => {
        if (!open) return;
        setScope(initialScope === 'selected' && selectedIds.length > 0 ? 'selected' : 'filter');
        setCompany(initialFilters?.company || '');
        setDivision('');
        setDepartment(initialFilters?.department || '');
        setRole(initialFilters?.role && initialFilters.role !== 'ADMIN' ? initialFilters.role : 'USER');
        setStatus('active');
        setPasswordMode('unique');
        setNewPassword('');
        setAdminPassword('');
        setReason('');
        setConfirmedLargeBatch(false);
        setResult(null);
    }, [open, initialScope, selectedIds.length, initialFilters?.company, initialFilters?.department, initialFilters?.role]);

    const divisionOptions = useMemo(() => {
        if (!company) return [];
        const found = companies.find((c) => c.name === company);
        return found?.divisions || [];
    }, [companies, company]);

    const departmentOptions = useMemo(() => {
        const names = new Set<string>();
        const targetCompanies = company ? companies.filter((c) => c.name === company) : companies;
        targetCompanies.forEach((c) => {
            const targetDivisions = division
                ? c.divisions.filter((d) => d.name === division)
                : c.divisions;
            targetDivisions.forEach((d) => d.departments.forEach((dept) => names.add(dept.name)));
        });
        return Array.from(names).sort();
    }, [companies, company, division]);

    // Live debounced preview whenever target scope or filters change
    useEffect(() => {
        if (!open || result) return;
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setPreviewLoading(true);
            try {
                const payload =
                    scope === 'selected'
                        ? { scope: 'selected', userIds: selectedIds }
                        : {
                            scope: 'filter',
                            filters: {
                                company: company || undefined,
                                division: division || undefined,
                                department: department || undefined,
                                role: role || undefined,
                                status,
                            },
                        };
                const res = await api.post<PreviewResult>('/api/users/bulk-reset-password/preview', payload);
                if (!cancelled) {
                    setPreview(res.data);
                    setConfirmedLargeBatch(false);
                }
            } catch {
                if (!cancelled) setPreview(null);
            } finally {
                if (!cancelled) setPreviewLoading(false);
            }
        }, 180);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [open, result, scope, selectedIds, company, division, department, role, status]);

    const needsLargeBatchConfirm = (preview?.eligibleCount ?? 0) > 20;

    const canSubmit =
        !submitting &&
        !previewLoading &&
        !!preview &&
        preview.eligibleCount > 0 &&
        !preview.exceedsLimit &&
        adminPassword.length > 0 &&
        reason.trim().length >= 5 &&
        (passwordMode === 'unique' || newPassword.length >= 6) &&
        (!needsLargeBatchConfirm || confirmedLargeBatch);

    const handleExecute = async () => {
        if (!canSubmit) return;
        setSubmitting(true);
        try {
            const payload = {
                scope,
                ...(scope === 'selected'
                    ? { userIds: selectedIds }
                    : {
                        filters: {
                            company: company || undefined,
                            division: division || undefined,
                            department: department || undefined,
                            role: role || undefined,
                            status,
                        },
                    }),
                passwordMode,
                ...(passwordMode === 'uniform' ? { newPassword } : {}),
                adminPassword,
                reason: reason.trim(),
            };

            const res = await api.post<ExecuteResult>('/api/users/bulk-reset-password', payload);
            setResult(res.data);
            toast.success(res.data.message);
            if (res.data.excelBase64 && res.data.excelFilename) {
                downloadBase64Excel(res.data.excelBase64, res.data.excelFilename);
            }
            onSuccess();
        } catch (error) {
            const err = error as { response?: { data?: { error?: string } } };
            toast.error(err.response?.data?.error || 'Gagal melakukan reset password massal');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            title={result ? 'Reset Password Massal Selesai' : 'Reset Password Massal'}
            description={
                result
                    ? 'Seluruh sesi aktif target telah diakhiri dan wajib ganti password saat login.'
                    : 'Reset password banyak pengguna sekaligus dengan pratinjau target dan audit log.'
            }
            size="lg"
            footer={
                result ? (
                    <>
                        {result.excelBase64 && result.excelFilename && (
                            <Button
                                variant="secondary"
                                onClick={() => downloadBase64Excel(result.excelBase64!, result.excelFilename!)}
                                leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                            >
                                Unduh Ulang Excel
                            </Button>
                        )}
                        <Button variant="primary" onClick={onClose}>
                            Selesai
                        </Button>
                    </>
                ) : (
                    <>
                        <Button variant="secondary" onClick={onClose} disabled={submitting}>
                            Batal
                        </Button>
                        <Button
                            variant="danger"
                            loading={submitting}
                            loadingText="Memproses…"
                            disabled={!canSubmit}
                            onClick={handleExecute}
                            leftIcon={<KeyRound className="w-4 h-4" aria-hidden="true" />}
                        >
                            Reset {preview?.eligibleCount ?? 0} Pengguna
                        </Button>
                    </>
                )
            }
        >
            {result ? (
                <div className="space-y-4">
                    <div className="rounded-[12px] border border-[#bbf7d0] bg-[#f0fdf4] p-4 flex items-start gap-3">
                        <CheckCircle2 className="w-5 h-5 text-[#15803d] flex-shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="text-[13.5px] text-[#166534] space-y-1">
                            <div className="font-bold">
                                {result.summary.resetCount} pengguna berhasil direset passwordnya.
                            </div>
                            <ul className="m-0 pl-4 list-disc text-[12.5px] space-y-0.5">
                                <li>Seluruh sesi &amp; token aktif sudah dicabut (logout paksa).</li>
                                <li>Pengguna wajib mengganti password saat login berikutnya.</li>
                                {(result.summary.excludedSelfCount > 0 || result.summary.excludedAdminCount > 0) && (
                                    <li>
                                        Dikecualikan otomatis:{' '}
                                        {[
                                            result.summary.excludedSelfCount > 0 && 'akun Anda sendiri',
                                            result.summary.excludedAdminCount > 0 && `${result.summary.excludedAdminCount} akun ADMIN`,
                                        ]
                                            .filter(Boolean)
                                            .join(' & ')}
                                        .
                                    </li>
                                )}
                            </ul>
                        </div>
                    </div>

                    {result.excelBase64 && result.excelFilename && (
                        <div className="rounded-[12px] border border-[#fde68a] bg-[#fffbeb] p-4 flex items-start gap-3">
                            <AlertTriangle className="w-5 h-5 text-[#b45309] flex-shrink-0 mt-0.5" aria-hidden="true" />
                            <div className="text-[13px] text-[#92400e] space-y-1">
                                <div className="font-bold">File Excel kredensial sementara telah diunduh</div>
                                <p className="m-0">
                                    Nama file: <code className="font-mono text-[12px]">{result.excelFilename}</code>. Password acak <b>tidak disimpan di server</b>—pastikan file sudah tersimpan sebelum menutup dialog ini.
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-4">
                    {/* 1. Target Scope */}
                    <div>
                        <label className="block text-[12.5px] font-bold text-[#1c1917] mb-1.5">
                            1. Sumber Target Pengguna
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                                type="button"
                                disabled={selectedIds.length === 0}
                                onClick={() => setScope('selected')}
                                className={`px-3.5 py-2.5 rounded-[10px] border text-left transition-colors ${
                                    scope === 'selected'
                                        ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917]'
                                        : selectedIds.length === 0
                                            ? 'border-[#f0efed] bg-[#fafaf9] text-[#a8a29e] cursor-not-allowed'
                                            : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1] cursor-pointer'
                                }`}
                            >
                                <div className="text-[13px] font-bold">
                                    Baris Dicentang ({selectedIds.length})
                                </div>
                                <div className="text-[11.5px] text-[#78716c]">
                                    {selectedIds.length > 0
                                        ? 'Hanya pengguna yang dicentang di tabel'
                                        : 'Centang pengguna di tabel terlebih dahulu'}
                                </div>
                            </button>

                            <button
                                type="button"
                                onClick={() => setScope('filter')}
                                className={`px-3.5 py-2.5 rounded-[10px] border text-left transition-colors cursor-pointer ${
                                    scope === 'filter'
                                        ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917]'
                                        : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1]'
                                }`}
                            >
                                <div className="text-[13px] font-bold">Lintas Filter</div>
                                <div className="text-[11.5px] text-[#78716c]">
                                    Perusahaan, divisi, departemen, role, atau status
                                </div>
                            </button>
                        </div>
                    </div>

                    {/* Filter controls */}
                    {scope === 'filter' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-[12px] bg-[#fafaf9] border border-[#e7e5e4]">
                            <Select
                                label="Perusahaan"
                                value={company}
                                onChange={(e) => {
                                    setCompany(e.target.value);
                                    setDivision('');
                                    setDepartment('');
                                }}
                            >
                                <option value="">Semua perusahaan</option>
                                {companies.map((c) => (
                                    <option key={c.id} value={c.name}>
                                        {c.name}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                label="Divisi"
                                value={division}
                                disabled={!company}
                                onChange={(e) => {
                                    setDivision(e.target.value);
                                    setDepartment('');
                                }}
                            >
                                <option value="">Semua divisi</option>
                                {divisionOptions.map((d) => (
                                    <option key={d.id} value={d.name}>
                                        {d.name}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                label="Departemen"
                                value={department}
                                onChange={(e) => setDepartment(e.target.value)}
                            >
                                <option value="">Semua departemen</option>
                                {departmentOptions.map((dept) => (
                                    <option key={dept} value={dept}>
                                        {dept}
                                    </option>
                                ))}
                            </Select>

                            <div className="grid grid-cols-2 gap-2">
                                <Select label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
                                    <option value="">Semua non-Admin</option>
                                    <option value="USER">Karyawan (USER)</option>
                                    <option value="CANTEEN">Kantin (CANTEEN)</option>
                                    <option value="VENDOR">Vendor (VENDOR)</option>
                                </Select>
                                <Select
                                    label="Status"
                                    value={status}
                                    onChange={(e) => setStatus(e.target.value as 'active' | 'inactive' | 'all')}
                                >
                                    <option value="active">Aktif saja</option>
                                    <option value="inactive">Nonaktif saja</option>
                                    <option value="all">Semua</option>
                                </Select>
                            </div>
                        </div>
                    )}

                    {/* Live Preview Box */}
                    <div className="rounded-[12px] border border-[#e7e5e4] bg-[#fff] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-[13px] font-bold text-[#1c1917]">
                                <Users className="w-4 h-4 text-[#b45309]" aria-hidden="true" />
                                <span>Pratinjau Target</span>
                            </div>
                            {previewLoading ? (
                                <span className="text-[12px] text-[#78716c]">Menghitung…</span>
                            ) : preview ? (
                                <span
                                    className={`text-[12px] font-bold px-2.5 py-0.5 rounded-full tabular-nums ${
                                        preview.exceedsLimit || preview.eligibleCount === 0
                                            ? 'bg-[#fee2e2] text-[#991b1b]'
                                            : 'bg-[#fef3c7] text-[#92400e]'
                                    }`}
                                >
                                    {preview.eligibleCount} akan direset
                                </span>
                            ) : null}
                        </div>

                        {preview && (preview.excludedSelfCount > 0 || preview.excludedAdminCount > 0) && (
                            <div className="text-[12px] text-[#57534e] bg-[#f5f5f4] rounded-[8px] px-2.5 py-1.5 flex items-center gap-1.5">
                                <ShieldAlert className="w-3.5 h-3.5 text-[#78716c] flex-shrink-0" aria-hidden="true" />
                                <span>
                                    Proteksi aktif:{' '}
                                    {[
                                        preview.excludedSelfCount > 0 && 'akun Anda',
                                        preview.excludedAdminCount > 0 && `${preview.excludedAdminCount} akun ADMIN`,
                                    ]
                                        .filter(Boolean)
                                        .join(' & ')}{' '}
                                    otomatis dikecualikan.
                                </span>
                            </div>
                        )}

                        {preview?.exceedsLimit && (
                            <div className="text-[12px] text-[#991b1b] bg-[#fef2f2] border border-[#fecaca] rounded-[8px] px-2.5 py-1.5">
                                Target ({preview.eligibleCount}) melebihi batas maksimal {preview.maxLimit} pengguna per batch. Persempit filter terlebih dahulu.
                            </div>
                        )}

                        {preview && preview.sample.length > 0 && (
                            <div className="text-[12px] text-[#57534e]">
                                <div className="text-[11px] font-semibold text-[#78716c] mb-1">
                                    Contoh target ({Math.min(preview.sample.length, 5)} dari {preview.eligibleCount}):
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    {preview.sample.slice(0, 5).map((u) => (
                                        <span
                                            key={u.id}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#fafaf9] border border-[#e7e5e4] text-[11.5px]"
                                        >
                                            <span className="font-semibold text-[#1c1917]">{u.name}</span>
                                            <span className="font-mono text-[#78716c]">({u.externalId})</span>
                                        </span>
                                    ))}
                                    {preview.eligibleCount > 5 && (
                                        <span className="text-[11.5px] text-[#78716c] self-center">
                                            +{preview.eligibleCount - 5} lainnya
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 2. Password Mode */}
                    <div>
                        <label className="block text-[12.5px] font-bold text-[#1c1917] mb-1.5">
                            2. Mode Password Baru
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                                type="button"
                                onClick={() => setPasswordMode('unique')}
                                className={`px-3.5 py-2.5 rounded-[10px] border text-left transition-colors cursor-pointer ${
                                    passwordMode === 'unique'
                                        ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917]'
                                        : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1]'
                                }`}
                            >
                                <div className="text-[13px] font-bold">Unik Otomatis (Disarankan)</div>
                                <div className="text-[11.5px] text-[#78716c]">
                                    8 karakter acak unik per user + unduh Excel (.xlsx)
                                </div>
                            </button>

                            <button
                                type="button"
                                onClick={() => setPasswordMode('uniform')}
                                className={`px-3.5 py-2.5 rounded-[10px] border text-left transition-colors cursor-pointer ${
                                    passwordMode === 'uniform'
                                        ? 'border-2 border-[#f59e0b] bg-[#fffbeb] text-[#1c1917]'
                                        : 'border-[#e7e5e4] bg-[#fff] text-[#44403c] hover:border-[#d6d3d1]'
                                }`}
                            >
                                <div className="text-[13px] font-bold">Seragam</div>
                                <div className="text-[11.5px] text-[#78716c]">
                                    1 password sementara yang sama untuk semua target
                                </div>
                            </button>
                        </div>

                        {passwordMode === 'unique' && (preview?.eligibleCount ?? 0) > 500 && (
                            <div className="mt-2.5 flex items-start gap-2 px-3 py-2 rounded-[9px] bg-[#fffbeb] border border-[#fde68a] text-[12px] text-[#92400e]">
                                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
                                <span>
                                    Mode <b>Unik Otomatis</b> untuk {preview!.eligibleCount} pengguna membutuhkan waktu lebih lama (sekitar 1–3 menit). Jangan tutup halaman hingga proses selesai dan Excel terunduh.
                                </span>
                            </div>
                        )}

                        {passwordMode === 'uniform' && (
                            <div className="mt-3">
                                <Field label="Password sementara baru" required hint="Minimal 6 karakter. Pengguna wajib ganti saat login.">
                                    <Input
                                        type="password"
                                        value={newPassword}
                                        onChange={(e) => setNewPassword(e.target.value)}
                                        placeholder="Minimal 6 karakter"
                                    />
                                </Field>
                            </div>
                        )}
                    </div>

                    {/* 3. Admin Confirmation & Audit Reason */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#f0efed]">
                        <Field label="Password admin (konfirmasi)" required>
                            <Input
                                type="password"
                                value={adminPassword}
                                onChange={(e) => setAdminPassword(e.target.value)}
                                placeholder="Masukkan password Anda"
                            />
                        </Field>
                        <Field label="Alasan reset massal (Audit Log)" required hint="Minimal 5 karakter">
                            <Input
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="Contoh: Rotasi password berkala Q1"
                            />
                        </Field>
                    </div>

                    {needsLargeBatchConfirm && (
                        <label className="flex items-start gap-2.5 p-3 rounded-[10px] bg-[#fef2f2] border border-[#fecaca] text-[12.5px] text-[#991b1b] cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={confirmedLargeBatch}
                                onChange={(e) => setConfirmedLargeBatch(e.target.checked)}
                                className="mt-0.5 w-4 h-4 accent-[#b91c1c]"
                            />
                            <span>
                                Saya sadar aksi ini akan mereset password dan <b>melogout paksa {preview?.eligibleCount} pengguna</b> sekaligus.
                            </span>
                        </label>
                    )}
                </div>
            )}
        </Modal>
    );
}
