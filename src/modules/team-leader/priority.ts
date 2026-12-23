export type BlockingPriorityTier =
  | 'overdue'
  | 'this_month'
  | 'upcoming'
  | 'unscheduled'
  | 'blocked';

export interface BlockingPriorityInfo {
  tier: BlockingPriorityTier;
  rank: number;
  label: string;
  deliveryDate: string;
  monthKey: string;
  isUrgentMonth: boolean;
}

export function getCurrentYearMonthIST(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value || String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value || String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function getDeliveryBlockingPriority(
  input: {
    deliveryDate?: string | null;
    hasAllocation?: boolean;
  },
  currentMonthKey: string = getCurrentYearMonthIST(),
): BlockingPriorityInfo {
  const deliveryDate = (input.deliveryDate || '').trim();
  const monthKey = /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate) ? deliveryDate.slice(0, 7) : '';

  if (input.hasAllocation) {
    return {
      tier: 'blocked',
      rank: 99,
      label: 'VIN Blocked',
      deliveryDate,
      monthKey,
      isUrgentMonth: false,
    };
  }

  if (monthKey && monthKey < currentMonthKey) {
    return {
      tier: 'overdue',
      rank: 0,
      label: 'Overdue Priority',
      deliveryDate,
      monthKey,
      isUrgentMonth: true,
    };
  }

  if (monthKey && monthKey === currentMonthKey) {
    return {
      tier: 'this_month',
      rank: 1,
      label: 'This Month Priority',
      deliveryDate,
      monthKey,
      isUrgentMonth: true,
    };
  }

  if (monthKey) {
    return {
      tier: 'upcoming',
      rank: 2,
      label: 'Upcoming Month',
      deliveryDate,
      monthKey,
      isUrgentMonth: false,
    };
  }

  return {
    tier: 'unscheduled',
    rank: 3,
    label: 'No Delivery Date',
    deliveryDate: '',
    monthKey: '',
    isUrgentMonth: false,
  };
}

export interface PrioritySortable {
  priority: BlockingPriorityInfo;
  specialRequest?: boolean;
  blockTriggered?: boolean;
  updatedAt?: string;
}

export function compareBlockingPriority(a: PrioritySortable, b: PrioritySortable): number {
  if (a.priority.rank !== b.priority.rank) {
    return a.priority.rank - b.priority.rank;
  }

  // Within the same priority tier, place not-yet-triggered orders before already-triggered orders
  const aTrig = a.blockTriggered ? 1 : 0;
  const bTrig = b.blockTriggered ? 1 : 0;
  if (aTrig !== bTrig) return aTrig - bTrig;

  // Earlier confirmed delivery date comes first
  const aDate = a.priority.deliveryDate || '9999-12-31';
  const bDate = b.priority.deliveryDate || '9999-12-31';
  if (aDate !== bDate) return aDate.localeCompare(bDate);

  // Special requests get priority for the same date
  const aSpec = a.specialRequest ? 0 : 1;
  const bSpec = b.specialRequest ? 0 : 1;
  if (aSpec !== bSpec) return aSpec - bSpec;

  return (b.updatedAt || '').localeCompare(a.updatedAt || '');
}
