import { describe, expect, it } from 'vitest';
import { calculateBreakWindow, calculateShiftEndDateTime, isOvernightShift } from './shift-utils';
const getShiftWindow = () => ({ start: new Date(2026, 10, 25, 22), end: new Date(2026, 10, 26, 6) });

describe('overnight check-in windows', () => {
    const day = new Date(2026, 10, 25);
    const shift = { startTime: '22:00', endTime: '06:00' };
    it('keeps a break before midnight on the order date', () => {
        const { start, end } = getShiftWindow();
        const result = calculateBreakWindow(day, { ...shift, breakStartTime: '23:00', breakEndTime: '23:45' }, start, end);
        expect(result?.breakStart).toEqual(new Date(2026, 10, 25, 23));
    });
    it('keeps both endpoints of a break after midnight on the next date', () => {
        const { start, end } = getShiftWindow();
        const result = calculateBreakWindow(day, { ...shift, breakStartTime: '00:30', breakEndTime: '01:30' }, start, end);
        expect(result?.breakEnd).toEqual(new Date(2026, 10, 26, 1, 30));
    });
    it('treats 24-hour (07:00-07:00) and same-hour (07:30-07:15) shifts as ending next day', () => {
        const orderDay = new Date(2026, 11, 22, 0, 0, 0, 0);
        expect(isOvernightShift('07:00', '07:00')).toBe(true);
        expect(calculateShiftEndDateTime(orderDay, { startTime: '07:00', endTime: '07:00' }))
            .toEqual(new Date(2026, 11, 23, 7, 0, 0, 0));
        expect(isOvernightShift('07:30', '07:15')).toBe(true);
        expect(calculateShiftEndDateTime(orderDay, { startTime: '07:30', endTime: '07:15' }))
            .toEqual(new Date(2026, 11, 23, 7, 15, 0, 0));
    });
    it('keeps late-night daytime shifts (16:00-23:30) ending on the order date', () => {
        const orderDay = new Date(2026, 11, 22, 0, 0, 0, 0);
        expect(isOvernightShift('16:00', '23:30')).toBe(false);
        expect(calculateShiftEndDateTime(orderDay, { startTime: '16:00', endTime: '23:30' }))
            .toEqual(new Date(2026, 11, 22, 23, 30, 0, 0));
    });
});
