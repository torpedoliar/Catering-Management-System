import { describe, it, expect } from 'vitest';
import {
    buildBulkResetWhere,
    buildCredentialsWorkbookBase64,
    generateTempPassword,
    partitionSensitiveUsers,
    runWithConcurrency,
} from './passwordReset';

describe('generateTempPassword', () => {
    it('generates 8-char password with upper, lower, digit and no ambiguous chars', () => {
        for (let i = 0; i < 30; i++) {
            const pwd = generateTempPassword(8);
            expect(pwd).toHaveLength(8);
            expect(pwd).toMatch(/[A-Z]/);
            expect(pwd).toMatch(/[a-z]/);
            expect(pwd).toMatch(/[0-9]/);
            expect(pwd).not.toMatch(/[0O1Il]/);
        }
    });
});

describe('buildBulkResetWhere', () => {
    it('deduplicates selected userIds and returns null when empty', () => {
        expect(buildBulkResetWhere({ scope: 'selected', userIds: [] })).toBeNull();
        expect(buildBulkResetWhere({ scope: 'selected', userIds: ['u1', 'u2', 'u1'] })).toEqual({
            id: { in: ['u1', 'u2'] },
        });
    });

    it('builds filter where clause with company, division, department, role, and status', () => {
        expect(
            buildBulkResetWhere({
                scope: 'filter',
                filters: {
                    company: 'PT SJA',
                    division: 'Operasional',
                    department: 'Produksi',
                    role: 'USER',
                    status: 'active',
                },
            })
        ).toEqual({
            company: 'PT SJA',
            division: 'Operasional',
            department: 'Produksi',
            role: 'USER',
            isActive: true,
        });
    });
});

describe('partitionSensitiveUsers', () => {
    it('excludes the acting admin and any other ADMIN accounts', () => {
        const users = [
            { id: 'admin-self', role: 'ADMIN' as const },
            { id: 'admin-other', role: 'ADMIN' as const },
            { id: 'u1', role: 'USER' as const },
            { id: 'c1', role: 'CANTEEN' as const },
            { id: 'v1', role: 'VENDOR' as const },
        ];
        const res = partitionSensitiveUsers(users, 'admin-self');
        expect(res.eligible.map((u) => u.id)).toEqual(['u1', 'c1', 'v1']);
        expect(res.excludedSelfCount).toBe(1);
        expect(res.excludedAdminCount).toBe(1);
    });
});

describe('runWithConcurrency', () => {
    it('preserves input order while bounding concurrency', async () => {
        const items = [1, 2, 3, 4, 5, 6];
        let active = 0;
        let peak = 0;
        const out = await runWithConcurrency(items, 2, async (n) => {
            active++;
            peak = Math.max(peak, active);
            await new Promise((r) => setTimeout(r, 5));
            active--;
            return n * 10;
        });
        expect(out).toEqual([10, 20, 30, 40, 50, 60]);
        expect(peak).toBeLessThanOrEqual(2);
    });
});

describe('buildCredentialsWorkbookBase64', () => {
    it('generates a valid xlsx base64 payload and safe filename', async () => {
        const { excelBase64, excelFilename } = await buildCredentialsWorkbookBase64(
            [
                {
                    externalId: 'EMP001',
                    nik: '123456',
                    name: 'Budi',
                    company: 'PT SJA',
                    division: 'Ops',
                    department: 'Produksi',
                    role: 'USER',
                    tempPassword: 'Ab3cDefG',
                },
            ],
            '20261229-1017'
        );
        expect(excelFilename).toBe('bulk-reset-password-20261229-1017.xlsx');
        // ZIP/XLSX magic header "PK\x03\x04" starts with "UEsDB" in base64
        expect(excelBase64.startsWith('UEsDB')).toBe(true);
    });
});
