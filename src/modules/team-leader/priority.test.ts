import { describe, expect, it } from 'vitest';
import {
  compareBlockingPriority,
  getCurrentYearMonthIST,
  getDeliveryBlockingPriority,
} from './priority';

describe('TL delivery-month blocking priority', () => {
  const currentMonth = '2026-12';

  it('flags overdue and current-month deliveries as urgent blocking priority', () => {
    const overdue = getDeliveryBlockingPriority({ deliveryDate: '2026-11-28', hasAllocation: false }, currentMonth);
    const thisMonth = getDeliveryBlockingPriority({ deliveryDate: '2026-12-26', hasAllocation: false }, currentMonth);
    const upcoming = getDeliveryBlockingPriority({ deliveryDate: '2027-01-12', hasAllocation: false }, currentMonth);
    const blocked = getDeliveryBlockingPriority({ deliveryDate: '2026-12-22', hasAllocation: true }, currentMonth);

    expect(overdue.tier).toBe('overdue');
    expect(overdue.isUrgentMonth).toBe(true);
    expect(thisMonth.tier).toBe('this_month');
    expect(thisMonth.isUrgentMonth).toBe(true);
    expect(upcoming.tier).toBe('upcoming');
    expect(upcoming.isUrgentMonth).toBe(false);
    expect(blocked.tier).toBe('blocked');
    expect(blocked.isUrgentMonth).toBe(false);
  });

  it('sorts overdue & this-month cars strictly above next-month, unscheduled, and already-blocked cars', () => {
    const nextMonth = {
      id: 'next',
      priority: getDeliveryBlockingPriority({ deliveryDate: '2027-01-05', hasAllocation: false }, currentMonth),
      specialRequest: true,
      blockTriggered: false,
      updatedAt: '2026-12-22T10:00:00Z',
    };
    const thisMonthLater = {
      id: 'dec-28',
      priority: getDeliveryBlockingPriority({ deliveryDate: '2026-12-28', hasAllocation: false }, currentMonth),
      specialRequest: false,
      blockTriggered: false,
      updatedAt: '2026-12-22T08:00:00Z',
    };
    const thisMonthEarlier = {
      id: 'dec-24',
      priority: getDeliveryBlockingPriority({ deliveryDate: '2026-12-24', hasAllocation: false }, currentMonth),
      specialRequest: false,
      blockTriggered: false,
      updatedAt: '2026-12-22T07:00:00Z',
    };
    const overdue = {
      id: 'nov-30',
      priority: getDeliveryBlockingPriority({ deliveryDate: '2026-11-30', hasAllocation: false }, currentMonth),
      specialRequest: false,
      blockTriggered: false,
      updatedAt: '2026-12-22T06:00:00Z',
    };
    const alreadyBlocked = {
      id: 'blocked',
      priority: getDeliveryBlockingPriority({ deliveryDate: '2026-12-20', hasAllocation: true }, currentMonth),
      specialRequest: true,
      blockTriggered: true,
      updatedAt: '2026-12-22T11:00:00Z',
    };

    const sorted = [alreadyBlocked, nextMonth, thisMonthLater, overdue, thisMonthEarlier].sort(compareBlockingPriority);
    expect(sorted.map((item) => item.id)).toEqual(['nov-30', 'dec-24', 'dec-28', 'next', 'blocked']);
  });

  it('formats current year-month cleanly in IST', () => {
    expect(getCurrentYearMonthIST(new Date('2026-12-22T06:00:00Z'))).toBe('2026-12');
  });
});
