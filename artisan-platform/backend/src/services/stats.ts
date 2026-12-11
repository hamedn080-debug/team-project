import { prisma } from '../utils/prisma';

// إحصائيات الطلبات المنفّذة (COMPLETED) للوحة الإدارة، مقسّمة بالأيام أو الأسابيع أو الأشهر.
// التواريخ بتوقيت الخرطوم (UTC+2، بدون توقيت صيفي)، والأسبوع يبدأ يوم الأحد.

export type Granularity = 'day' | 'week' | 'month';

const OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SPAN: Record<Granularity, number> = { day: 30, week: 12, month: 12 };

// بداية الفترة بتوقيت الخرطوم، مُعادة كلحظة UTC.
function periodStart(date: Date, g: Granularity): Date {
  const local = new Date(date.getTime() + OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  let d = local.getUTCDate();
  if (g === 'month') d = 1;
  if (g === 'week') d -= local.getUTCDay();
  return new Date(Date.UTC(y, m, d) - OFFSET_MS);
}

function shift(start: Date, g: Granularity, steps: number): Date {
  if (g === 'day') return new Date(start.getTime() + steps * DAY_MS);
  if (g === 'week') return new Date(start.getTime() + steps * 7 * DAY_MS);
  const local = new Date(start.getTime() + OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + steps, 1) - OFFSET_MS);
}

// تاريخ التنفيذ: لحظة تأكيد الدفع (settledAt)، وللطلبات القديمة بدونه نرجع لتاريخ التطابق أو الإنشاء.
function completedAt(r: { settledAt: Date | null; matchedAt: Date | null; createdAt: Date }) {
  return r.settledAt ?? r.matchedAt ?? r.createdAt;
}

export async function completedStats(granularity: Granularity, now = new Date()) {
  const span = SPAN[granularity];
  const current = periodStart(now, granularity);
  const first = shift(current, granularity, -(span - 1));
  const thisMonth = periodStart(now, 'month');
  const lastMonth = shift(thisMonth, 'month', -1);
  const from = first < lastMonth ? first : lastMonth;

  const rows = await prisma.serviceRequest.findMany({
    where: {
      status: 'COMPLETED',
      OR: [
        { settledAt: { gte: from } },
        { settledAt: null, matchedAt: { gte: from } },
        { settledAt: null, matchedAt: null, createdAt: { gte: from } },
      ],
    },
    select: { settledAt: true, matchedAt: true, createdAt: true, agreedPrice: true },
  });

  const buckets = Array.from({ length: span }, (_, i) => {
    const start = shift(first, granularity, i);
    return { start: start.toISOString(), count: 0, current: i === span - 1 };
  });
  const index = new Map(buckets.map((b, i) => [b.start, i]));

  let thisMonthCount = 0;
  let lastMonthCount = 0;
  let lastMonthToDate = 0;
  const elapsed = now.getTime() - thisMonth.getTime();

  for (const row of rows) {
    const at = completedAt(row);
    const i = index.get(periodStart(at, granularity).toISOString());
    if (i !== undefined) buckets[i].count += 1;
    if (at >= thisMonth && at <= now) thisMonthCount += 1;
    else if (at >= lastMonth && at < thisMonth) {
      lastMonthCount += 1;
      if (at.getTime() - lastMonth.getTime() <= elapsed) lastMonthToDate += 1;
    }
  }

  return {
    granularity,
    timezone: 'Africa/Khartoum',
    buckets,
    total: buckets.reduce((sum, b) => sum + b.count, 0),
    months: { thisMonth: thisMonthCount, lastMonth: lastMonthCount, lastMonthToDate },
  };
}
