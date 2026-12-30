import crypto from 'crypto';
import ExcelJS from 'exceljs';
import { Prisma, Role } from '@prisma/client';

// ponytail: unique mode hashes with pure-JS bcryptjs (cost 10) on the main event loop (~2-3 min for 2000 users);
// upgrade to worker threads / background job queue if batches grow larger or proxy_read_timeout < 180s.
export const BULK_RESET_MAX_USERS = 2000;
export const ACCESS_TOKEN_REVOKE_TTL_SEC = 1000; // > 15m access token lifetime

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // excludes I, O
const LOWER = 'abcdefghjkmnpqrstuvwxyz';  // excludes i, l, o
const DIGITS = '23456789';                // excludes 0, 1
const ALPHABET = UPPER + LOWER + DIGITS;

function randomChar(charset: string): string {
    const max = Math.floor(256 / charset.length) * charset.length;
    let byte = 0;
    do {
        byte = crypto.randomBytes(1)[0];
    } while (byte >= max);
    return charset[byte % charset.length];
}

/**
 * Generate a cryptographically secure, human-readable temporary password
 * without ambiguous characters (0/O, 1/I/l), containing upper, lower, and digit.
 */
export function generateTempPassword(length = 8): string {
    const safeLen = Math.max(6, length);
    const chars = [randomChar(UPPER), randomChar(LOWER), randomChar(DIGITS)];
    while (chars.length < safeLen) {
        chars.push(randomChar(ALPHABET));
    }
    // Fisher-Yates shuffle using CSPRNG
    for (let i = chars.length - 1; i > 0; i--) {
        const max = Math.floor(256 / (i + 1)) * (i + 1);
        let byte = 0;
        do {
            byte = crypto.randomBytes(1)[0];
        } while (byte >= max);
        const j = byte % (i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
}

export interface BulkResetFilters {
    company?: string;
    division?: string;
    department?: string;
    role?: string;
    status?: 'active' | 'inactive' | 'all';
}

export interface BulkResetTargetInput {
    scope: 'selected' | 'filter';
    userIds?: string[];
    filters?: BulkResetFilters;
}

const ALLOWED_FILTER_ROLES = new Set<string>(['USER', 'CANTEEN', 'VENDOR', 'ADMIN']);

export function buildBulkResetWhere(input: BulkResetTargetInput): Prisma.UserWhereInput | null {
    if (input.scope === 'selected') {
        const ids = Array.isArray(input.userIds)
            ? Array.from(new Set(input.userIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)))
            : [];
        if (ids.length === 0) return null;
        return { id: { in: ids } };
    }

    const f = input.filters || {};
    const where: Prisma.UserWhereInput = {};
    if (f.company?.trim()) where.company = f.company.trim();
    if (f.division?.trim()) where.division = f.division.trim();
    if (f.department?.trim()) where.department = f.department.trim();
    if (f.role && ALLOWED_FILTER_ROLES.has(f.role)) {
        where.role = f.role as Role;
    }
    if (f.status === 'active') {
        where.isActive = true;
    } else if (f.status === 'inactive') {
        where.isActive = false;
    }
    return where;
}

export interface BulkResetCandidate {
    id: string;
    externalId: string;
    nik: string | null;
    name: string;
    company: string | null;
    division: string | null;
    department: string | null;
    role: Role;
    isActive: boolean;
}

export function partitionSensitiveUsers<T extends { id: string; role: Role }>(
    users: T[],
    adminUserId: string
): { eligible: T[]; excludedSelfCount: number; excludedAdminCount: number } {
    const eligible: T[] = [];
    let excludedSelfCount = 0;
    let excludedAdminCount = 0;

    for (const u of users) {
        if (u.id === adminUserId) {
            excludedSelfCount++;
            continue;
        }
        if (u.role === 'ADMIN') {
            excludedAdminCount++;
            continue;
        }
        eligible.push(u);
    }

    return { eligible, excludedSelfCount, excludedAdminCount };
}

export async function runWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            results[idx] = await worker(items[idx], idx);
        }
    });
    await Promise.all(workers);
    return results;
}

export interface CredentialExportRow {
    externalId: string;
    nik: string | null;
    name: string;
    company: string | null;
    division: string | null;
    department: string | null;
    role: string;
    tempPassword: string;
}

export async function buildCredentialsWorkbookBase64(
    rows: CredentialExportRow[],
    timestampLabel: string
): Promise<{ excelBase64: string; excelFilename: string }> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Reset Password');

    sheet.columns = [
        { header: 'External ID', key: 'externalId', width: 18 },
        { header: 'NIK', key: 'nik', width: 20 },
        { header: 'Nama', key: 'name', width: 28 },
        { header: 'Perusahaan', key: 'company', width: 22 },
        { header: 'Divisi', key: 'division', width: 22 },
        { header: 'Departemen', key: 'department', width: 22 },
        { header: 'Role', key: 'role', width: 12 },
        { header: 'Password Sementara', key: 'tempPassword', width: 22 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1C1917' },
    };

    for (const row of rows) {
        sheet.addRow({
            externalId: row.externalId,
            nik: row.nik || '-',
            name: row.name,
            company: row.company || '-',
            division: row.division || '-',
            department: row.department || '-',
            role: row.role,
            tempPassword: row.tempPassword,
        });
    }

    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    const buffer = await workbook.xlsx.writeBuffer();
    const excelBase64 = Buffer.from(buffer).toString('base64');
    const safeStamp = timestampLabel.replace(/[^0-9-]/g, '').slice(0, 15) || 'export';
    return {
        excelBase64,
        excelFilename: `bulk-reset-password-${safeStamp}.xlsx`,
    };
}
