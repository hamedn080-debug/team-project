import { prisma } from '../utils/prisma';

// إحصائيات لوحة الإدارة. التواريخ بتوقيت الخرطوم (UTC+2، بدون توقيت صيفي)، والأسبوع يبدأ يوم الأحد.

export type Granularity = 'day' | 'week' | 'month';
export type Metric = 'completed' | 'value' | 'signups';
export type Range = 'this_month' | 'last_month' | '90d';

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

type Point = { at: Date; value: number };

async function points(metric: Metric, from: Date, role: string): Promise<Point[]> {
  if (metric === 'signups') {
    const roles = role === 'CLIENT' || role === 'ARTISAN' ? [role] : ['CLIENT', 'ARTISAN'];
    const users = await prisma.user.findMany({
      where: { role: { in: roles }, createdAt: { gte: from } },
      select: { createdAt: true },
    });
    return users.map((u) => ({ at: u.createdAt, value: 1 }));
  }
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
  return rows.map((r) => ({ at: completedAt(r), value: metric === 'value' ? r.agreedPrice ?? 0 : 1 }));
}

// سلسلة زمنية: الطلبات المنفّذة، أو قيمة الشغل المنفّذ (مجموع الأسعار المتفق عليها)، أو التسجيلات الجديدة.
export async function seriesStats(metric: Metric, granularity: Granularity, role = 'ALL', now = new Date()) {
  const span = SPAN[granularity];
  const first = shift(periodStart(now, granularity), granularity, -(span - 1));
  const thisMonth = periodStart(now, 'month');
  const lastMonth = shift(thisMonth, 'month', -1);
  const from = first < lastMonth ? first : lastMonth;

  const buckets = Array.from({ length: span }, (_, i) => ({
    start: shift(first, granularity, i).toISOString(),
    count: 0,
    current: i === span - 1,
  }));
  const index = new Map(buckets.map((b, i) => [b.start, i]));

  const months = { thisMonth: 0, lastMonth: 0, lastMonthToDate: 0 };
  const elapsed = now.getTime() - thisMonth.getTime();

  for (const { at, value } of await points(metric, from, role)) {
    const i = index.get(periodStart(at, granularity).toISOString());
    if (i !== undefined) buckets[i].count += value;
    if (at >= thisMonth && at <= now) months.thisMonth += value;
    else if (at >= lastMonth && at < thisMonth) {
      months.lastMonth += value;
      if (at.getTime() - lastMonth.getTime() <= elapsed) months.lastMonthToDate += value;
    }
  }

  return {
    metric,
    granularity,
    timezone: 'Africa/Khartoum',
    buckets,
    total: buckets.reduce((sum, b) => sum + b.count, 0),
    months,
  };
}

// حدود الفترة المختارة، والفترة السابقة بنفس الطول للمقارنة.
function rangeBounds(range: Range, now: Date) {
  const thisMonth = periodStart(now, 'month');
  if (range === 'last_month') {
    const from = shift(thisMonth, 'month', -1);
    return { from, to: thisMonth, prevFrom: shift(thisMonth, 'month', -2), prevTo: from };
  }
  if (range === '90d') {
    const from = new Date(now.getTime() - 90 * DAY_MS);
    return { from, to: now, prevFrom: new Date(from.getTime() - 90 * DAY_MS), prevTo: from };
  }
  // هذا الشهر لحد هسي، مقارنة بنفس عدد الأيام من الشهر الماضي
  const prevFrom = shift(thisMonth, 'month', -1);
  return { from: thisMonth, to: now, prevFrom, prevTo: new Date(prevFrom.getTime() + (now.getTime() - thisMonth.getTime())) };
}

// المنطقة التقريبية من موقع الطلب: أقرب مركز من المدن التلاتة.
const AREAS = [
  { name: 'أم درمان', lat: 15.6445, lng: 32.4777 },
  { name: 'بحري', lat: 15.6386, lng: 32.5326 },
  { name: 'الخرطوم', lat: 15.5007, lng: 32.5599 },
];
function areaOf(lat: number, lng: number) {
  if (!lat && !lng) return 'غير محدد';
  let best = AREAS[0];
  let bestD = Infinity;
  for (const a of AREAS) {
    const d = (a.lat - lat) ** 2 + ((a.lng - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  // أبعد من ~40 كم من كل المراكز: خارج العاصمة
  return Math.sqrt(bestD) * 111 > 40 ? 'خارج العاصمة' : best.name;
}

// سبب الإلغاء. الطلبات القديمة اللي اتلغت تلقائياً كانت بدون نوع، فنعرفها بأنها بدون حرفي.
function cancelReason(r: { cancelKind: string; artisanId: string | null }) {
  if (r.cancelKind === 'PRICE_DISAGREEMENT') return 'price';
  if (r.cancelKind === 'ADMIN') return 'admin';
  if (r.cancelKind === 'NO_ARTISAN' || !r.artisanId) return 'noArtisan';
  return 'other';
}

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// مسار الطلب، أسباب الإلغاء، وقت القبول، الطلبات الما لقت حرفي، والطلبات حسب التخصص — للطلبات المُنشأة في الفترة.
export async function overviewStats(range: Range, now = new Date()) {
  const { from, to, prevFrom, prevTo } = rangeBounds(range, now);
  const select = {
    serviceType: true,
    status: true,
    artisanId: true,
    cancelKind: true,
    createdAt: true,
    matchedAt: true,
    locationLat: true,
    locationLng: true,
  } as const;
  const [rows, prevRows] = await Promise.all([
    prisma.serviceRequest.findMany({ where: { createdAt: { gte: from, lt: to } }, select }),
    prisma.serviceRequest.findMany({ where: { createdAt: { gte: prevFrom, lt: prevTo } }, select: { serviceType: true } }),
  ]);

  const funnel = { created: rows.length, matched: 0, completed: 0, inProgress: 0, searching: 0 };
  const cancelled = { total: 0, noArtisan: 0, price: 0, admin: 0, other: 0 };
  const acceptSeconds: number[] = [];
  const unmet = new Map<string, { specialty: string; count: number; areas: Record<string, number> }>();
  const bySpecialty = new Map<string, { specialty: string; count: number; previous: number }>();

  for (const r of rows) {
    if (r.artisanId) funnel.matched += 1;
    if (r.status === 'COMPLETED') funnel.completed += 1;
    if (r.status === 'MATCHED') funnel.inProgress += 1;
    if (r.status === 'SEARCHING' || r.status === 'URGENT') funnel.searching += 1;
    if (r.matchedAt) {
      const s = (r.matchedAt.getTime() - r.createdAt.getTime()) / 1000;
      if (s >= 0) acceptSeconds.push(s);
    }
    if (r.status === 'CANCELLED') {
      const reason = cancelReason(r);
      cancelled.total += 1;
      cancelled[reason] += 1;
      if (reason === 'noArtisan') {
        const entry = unmet.get(r.serviceType) ?? { specialty: r.serviceType, count: 0, areas: {} };
        const area = areaOf(r.locationLat, r.locationLng);
        entry.count += 1;
        entry.areas[area] = (entry.areas[area] ?? 0) + 1;
        unmet.set(r.serviceType, entry);
      }
    }
    const s = bySpecialty.get(r.serviceType) ?? { specialty: r.serviceType, count: 0, previous: 0 };
    s.count += 1;
    bySpecialty.set(r.serviceType, s);
  }
  for (const r of prevRows) {
    const s = bySpecialty.get(r.serviceType) ?? { specialty: r.serviceType, count: 0, previous: 0 };
    s.previous += 1;
    bySpecialty.set(r.serviceType, s);
  }

  return {
    range,
    from: from.toISOString(),
    to: to.toISOString(),
    funnel,
    cancelled,
    accept: {
      count: acceptSeconds.length,
      averageSeconds: acceptSeconds.length ? Math.round(acceptSeconds.reduce((a, b) => a + b, 0) / acceptSeconds.length) : 0,
      medianSeconds: Math.round(median(acceptSeconds)),
      underFiveMinutesRate: acceptSeconds.length
        ? Math.round((acceptSeconds.filter((s) => s < 300).length / acceptSeconds.length) * 100)
        : 0,
    },
    unmet: [...unmet.values()]
      .sort((a, b) => b.count - a.count)
      .map((u) => ({ ...u, areas: Object.entries(u.areas).sort((a, b) => b[1] - a[1]).map(([area, count]) => ({ area, count })) })),
    bySpecialty: [...bySpecialty.values()].sort((a, b) => b.count - a.count || b.previous - a.previous),
  };
}

// الشغل المعلّق: التوثيق والفيديوهات والنزاعات (مع مهلة الـ24 ساعة).
export async function pendingStats(now = new Date()) {
  const [verifications, oldestVerification, videos, oldestVideo, disputes] = await Promise.all([
    prisma.identityVerification.count({ where: { status: 'PENDING' } }),
    prisma.identityVerification.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.portfolioVideo.count({ where: { status: 'PENDING' } }),
    prisma.portfolioVideo.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.dispute.findMany({
      where: { status: 'OPEN' },
      orderBy: { deadlineAt: 'asc' },
      select: { id: true, requestId: true, category: true, openedAt: true, deadlineAt: true, request: { select: { serviceType: true } } },
    }),
  ]);
  return {
    verifications: { count: verifications, oldestAt: oldestVerification?.createdAt ?? null },
    videos: { count: videos, oldestAt: oldestVideo?.createdAt ?? null },
    disputes: {
      count: disputes.length,
      overdue: disputes.filter((d) => d.deadlineAt <= now).length,
      items: disputes.map((d) => ({
        id: d.id,
        requestId: d.requestId,
        serviceType: d.request.serviceType,
        category: d.category,
        openedAt: d.openedAt,
        deadlineAt: d.deadlineAt,
      })),
    },
  };
}

// ترتيب الحرفيين: الأفضل، الأكتر رفضاً، تقييمهم نازل، والما استلموا أي طلب.
export async function artisanStats(now = new Date()) {
  const since90 = new Date(now.getTime() - 90 * DAY_MS);
  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const [artisans, offers, reviews] = await Promise.all([
    prisma.artisanProfile.findMany({
      select: {
        id: true,
        userId: true,
        specialty: true,
        serviceArea: true,
        trustScore: true,
        averageRating: true,
        availabilityStatus: true,
        user: { select: { fullName: true, createdAt: true } },
        _count: { select: { offers: true, acceptedRequests: { where: { status: 'COMPLETED' } } } },
      },
    }),
    prisma.requestOffer.groupBy({
      by: ['artisanId', 'status'],
      where: { createdAt: { gte: since90 } },
      _count: { _all: true },
    }),
    prisma.review.findMany({
      where: { target: { role: 'ARTISAN' } },
      select: { targetId: true, stars: true, createdAt: true },
    }),
  ]);

  const base = (a: (typeof artisans)[number]) => ({
    id: a.id,
    fullName: a.user.fullName,
    specialty: a.specialty,
    serviceArea: a.serviceArea,
    trustScore: Math.round(a.trustScore * 10) / 10,
    averageRating: Math.round(a.averageRating * 10) / 10,
    completed: a._count.acceptedRequests,
  });

  const top = [...artisans]
    .sort((a, b) => b.trustScore - a.trustScore || b.averageRating - a.averageRating || b._count.acceptedRequests - a._count.acceptedRequests)
    .slice(0, 5)
    .map(base);

  const offerStats = new Map<string, { total: number; declined: number; expired: number; accepted: number }>();
  for (const o of offers) {
    const s = offerStats.get(o.artisanId) ?? { total: 0, declined: 0, expired: 0, accepted: 0 };
    s.total += o._count._all;
    if (o.status === 'DECLINED') s.declined += o._count._all;
    if (o.status === 'EXPIRED') s.expired += o._count._all;
    if (o.status === 'ACCEPTED') s.accepted += o._count._all;
    offerStats.set(o.artisanId, s);
  }
  const declines = artisans
    .map((a) => ({ a, s: offerStats.get(a.id) }))
    .filter((x) => x.s && x.s.total >= 3 && x.s.declined + x.s.expired > 0)
    .map(({ a, s }) => ({
      ...base(a),
      offers: s!.total,
      declined: s!.declined,
      expired: s!.expired,
      missRate: Math.round(((s!.declined + s!.expired) / s!.total) * 100),
    }))
    .sort((a, b) => b.missRate - a.missRate || b.offers - a.offers)
    .slice(0, 5);

  const byUser = new Map<string, { recent: number[]; older: number[] }>();
  for (const r of reviews) {
    const e = byUser.get(r.targetId) ?? { recent: [], older: [] };
    (r.createdAt >= since30 ? e.recent : e.older).push(r.stars);
    byUser.set(r.targetId, e);
  }
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const ratingDrops = artisans
    .map((a) => ({ a, e: byUser.get(a.userId) }))
    .filter((x) => x.e && x.e.recent.length >= 2 && x.e.older.length >= 2)
    .map(({ a, e }) => ({
      ...base(a),
      recentRating: Math.round(avg(e!.recent) * 10) / 10,
      olderRating: Math.round(avg(e!.older) * 10) / 10,
      recentReviews: e!.recent.length,
    }))
    .filter((x) => x.olderRating - x.recentRating >= 0.5)
    .sort((a, b) => b.olderRating - b.recentRating - (a.olderRating - a.recentRating))
    .slice(0, 5);

  const neverOffered = artisans
    .filter((a) => a._count.offers === 0)
    .sort((a, b) => a.user.createdAt.getTime() - b.user.createdAt.getTime());

  return {
    top,
    declines,
    ratingDrops,
    neverOffered: {
      count: neverOffered.length,
      items: neverOffered.slice(0, 10).map((a) => ({
        ...base(a),
        available: a.availabilityStatus,
        joinedAt: a.user.createdAt,
      })),
    },
  };
}
