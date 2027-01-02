import { describe, expect, it } from 'vitest';
import {
  addDaysToYmd,
  classifyDeliveryBucket,
  formatShortDeliveryDate,
  groupByDeliverySchedule,
  normalizeDeliveryYmd,
} from './delivery-schedule';

describe('delivery-schedule helpers', () => {
  it('handles date arithmetic across month and year boundaries', () => {
    expect(addDaysToYmd('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToYmd('2027-01-01', 1)).toBe('2027-01-02');
    expect(addDaysToYmd('2027-01-01', 7)).toBe('2027-01-08');
  });

  it('normalizes ISO timestamps and YYYY-MM-DD strings', () => {
    expect(normalizeDeliveryYmd(null, '2027-01-02T10:30:00Z')).toBe('2027-01-02');
    expect(normalizeDeliveryYmd('  2027-01-05 ', '2027-01-09')).toBe('2027-01-05');
    expect(normalizeDeliveryYmd('', undefined, 'invalid')).toBe('');
  });

  it('classifies Tomorrow and Next Week delivery windows accurately', () => {
    const today = '2027-01-01';
    expect(classifyDeliveryBucket('2027-01-02', today)).toBe('tomorrow');
    expect(classifyDeliveryBucket('2027-01-03', today)).toBe('next_week');
    expect(classifyDeliveryBucket('2027-01-08', today)).toBe('next_week');
    expect(classifyDeliveryBucket('2027-01-09', today)).toBe('later');
    expect(classifyDeliveryBucket('2027-01-01', today)).toBe('today_or_overdue');
    expect(classifyDeliveryBucket('2026-12-30', today)).toBe('today_or_overdue');
    expect(classifyDeliveryBucket('', today)).toBe('unscheduled');
  });

  it('groups items cleanly into tomorrow, nextWeek, and other sorted by delivery date', () => {
    const rows = [
      { id: 'late', del: '2027-01-14' },
      { id: 'wk2', del: '2027-01-06' },
      { id: 'tmw', del: '2027-01-02' },
      { id: 'wk1', del: '2027-01-03' },
      { id: 'none', del: '' },
      { id: 'today', del: '2027-01-01' },
    ];
    const grouped = groupByDeliverySchedule(rows, r => r.del, '2027-01-01');
    expect(grouped.tomorrow.map(r => r.id)).toEqual(['tmw']);
    expect(grouped.nextWeek.map(r => r.id)).toEqual(['wk1', 'wk2']);
    expect(grouped.other.map(r => r.id)).toEqual(['today', 'late', 'none']);
  });

  it('formats short Indian date display', () => {
    expect(formatShortDeliveryDate('2027-01-02')).toBe('02 Jan');
  });
});
