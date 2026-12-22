/**
 * Shared imports, types, and utilities for order routes.
 * Used by all order route modules to avoid duplication.
 */

import { Router, Response } from 'express';
import { prisma } from '../../lib/prisma';
import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
import ExcelJS from 'exceljs';
import { AuthRequest, authMiddleware, adminMiddleware, canteenMiddleware } from '../../middleware/auth.middleware';
import { blockVendorMiddleware } from '../../middleware/blockVendor.middleware';
import { cutoffMiddleware } from '../../middleware/cutoff.middleware';
import { blacklistMiddleware } from '../../middleware/blacklist.middleware';
import { sseManager } from '../../controllers/sse.controller';
import { getNow, getNowUTC, getToday, getTomorrow, isPastCutoff, isPastCutoffForDate, isDateOrderableWeekly, parseDateToCateringTime } from '../../services/time.service';
import { logOrder, getRequestContext } from '../../services/audit.service';
import { getCachedSettings } from '../../services/cache.service';
import { ErrorMessages, formatErrorMessage } from '../../utils/errorMessages';
import { apiRateLimitMiddleware } from '../../services/rate-limiter.service';
import { OrderService } from '../../services/order.service';
import { validate } from '../../middleware/validate.middleware';
import { createOrderSchema, bulkOrderSchema } from '../../utils/validation';
import { OrderWhereFilter, BulkOrderSuccess, BulkOrderFailure } from '../../types';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { isOvernightShift, validateCheckinTimeWindow } from '../../utils/shift-utils';

// Multer config for check-in photo
// F-6 (Wave 3): fileSize cap. The check-in photo is a sharp-resized
// webp at most ~200KB, so 5MB is plenty of headroom for source. Without
// the cap, multer.memoryStorage() buffers into RAM and a malicious
// upload can OOM the process.
const storage = multer.memoryStorage();
export const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
});

// Evidence is separate from the public /uploads static tree.
export const checkinUploadDir = process.env.CHECKIN_PHOTO_DIR || path.join(__dirname, '../../../private-checkin-photos');

/**
 * Returns the set of allowed active shift IDs for a user's department,
 * or null if the user's department does not restrict shifts.
 */
export async function getAllowedShiftIdsForUser(userId: string): Promise<Set<string> | null> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        include: {
            departmentRef: {
                include: { allowedShifts: { include: { shift: { select: { id: true, isActive: true } } } } },
            },
        },
    });
    if (!user) return null;

    let department = user.departmentRef;
    if (!department && user.department && user.division && user.company) {
        department = await prisma.department.findFirst({
            where: {
                name: { equals: user.department, mode: 'insensitive' },
                division: {
                    name: { equals: user.division, mode: 'insensitive' },
                    company: { name: { equals: user.company, mode: 'insensitive' } },
                },
            },
            include: {
                allowedShifts: { include: { shift: { select: { id: true, isActive: true } } } },
            },
        });
    }

    if (!department?.allowedShifts || department.allowedShifts.length === 0) {
        return null;
    }
    return new Set(
        department.allowedShifts
            .filter((as) => as.shift.isActive)
            .map((as) => as.shift.id)
    );
}

// Re-export all dependencies for convenience
export {
    Router,
    Response,
    prisma,
    QRCode,
    uuidv4,
    ExcelJS,
    AuthRequest,
    authMiddleware,
    adminMiddleware,
    canteenMiddleware,
    cutoffMiddleware,
    blacklistMiddleware,
    blockVendorMiddleware,
    sseManager,
    getNow,
    getNowUTC,
    getToday,
    getTomorrow,
    isPastCutoff,
    isPastCutoffForDate,
    isDateOrderableWeekly,
    parseDateToCateringTime,
    logOrder,
    getRequestContext,
    getCachedSettings,
    ErrorMessages,
    formatErrorMessage,
    apiRateLimitMiddleware,
    OrderService,
    validate,
    createOrderSchema,
    bulkOrderSchema,
    OrderWhereFilter,
    BulkOrderSuccess,
    BulkOrderFailure,
    multer,
    sharp,
    fs,
    path,
    isOvernightShift,
    validateCheckinTimeWindow,
};
