export type DeliveryScheduleBucket =
  | 'tomorrow'
  | 'next_week'
  | 'today_or_overdue'
  | 'later'
  | 'unscheduled';

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getIstYmd(now: Date = new Date()): string {
  return IST_DATE_FORMATTER.format(now);
}

export function addDaysToYmd(ymd: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export function normalizeDeliveryYmd(...candidates: Array<string | null | undefined>): string {
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
    if (match) return match[1];
  }
  return '';
}

export function classifyDeliveryBucket(
  deliveryYmd: string,
  todayYmd: string = getIstYmd(),
): DeliveryScheduleBucket {
  const clean = normalizeDeliveryYmd(deliveryYmd);
  if (!clean) return 'unscheduled';
  const tomorrow = addDaysToYmd(todayYmd, 1);
  const weekEnd = addDaysToYmd(todayYmd, 7);
  if (clean === tomorrow) return 'tomorrow';
  if (clean > tomorrow && clean <= weekEnd) return 'next_week';
  if (clean <= todayYmd) return 'today_or_overdue';
  return 'later';
}

export function formatShortDeliveryDate(ymd: string): string {
  const clean = normalizeDeliveryYmd(ymd);
  if (!clean) return '';
  const [y, m, d] = clean.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export interface DeliveryScheduleGroups<T> {
  todayYmd: string;
  tomorrowYmd: string;
  weekStartYmd: string;
  weekEndYmd: string;
  tomorrow: T[];
  nextWeek: T[];
  other: T[];
}

export function groupByDeliverySchedule<T>(
  items: T[],
  getDeliveryYmd: (item: T) => string,
  todayYmd: string = getIstYmd(),
): DeliveryScheduleGroups<T> {
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);
  const weekStartYmd = addDaysToYmd(todayYmd, 2);
  const weekEndYmd = addDaysToYmd(todayYmd, 7);

  const tomorrow: T[] = [];
  const nextWeek: T[] = [];
  const other: T[] = [];

  const withDates = items.map(item => ({
    item,
    ymd: normalizeDeliveryYmd(getDeliveryYmd(item)),
  }));

  withDates.sort((a, b) => {
    if (a.ymd && b.ymd) return a.ymd.localeCompare(b.ymd);
    if (a.ymd) return -1;
    if (b.ymd) return 1;
    return 0;
  });

  for (const entry of withDates) {
    const bucket = classifyDeliveryBucket(entry.ymd, todayYmd);
    if (bucket === 'tomorrow') tomorrow.push(entry.item);
    else if (bucket === 'next_week') nextWeek.push(entry.item);
    else other.push(entry.item);
  }

  return {
    todayYmd,
    tomorrowYmd,
    weekStartYmd,
    weekEndYmd,
    tomorrow,
    nextWeek,
    other,
  };
}
