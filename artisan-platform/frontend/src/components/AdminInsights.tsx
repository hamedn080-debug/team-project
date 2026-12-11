'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// لوحات تحليل الطلبات والحرفيين في لوحة الإدارة.

type Range = 'this_month' | 'last_month' | '90d';
const RANGES: { id: Range; label: string; prev: string }[] = [
  { id: 'this_month', label: 'هذا الشهر', prev: 'نفس الفترة الشهر الماضي' },
  { id: 'last_month', label: 'الشهر الماضي', prev: 'الشهر القبلو' },
  { id: '90d', label: 'آخر 90 يوم', prev: 'الـ90 يوم القبلها' },
];

type Overview = {
  funnel: { created: number; matched: number; completed: number; inProgress: number; searching: number };
  cancelled: { total: number; noArtisan: number; price: number; admin: number; other: number };
  accept: { count: number; averageSeconds: number; medianSeconds: number; underFiveMinutesRate: number };
  unmet: { specialty: string; count: number; areas: { area: string; count: number }[] }[];
  bySpecialty: { specialty: string; count: number; previous: number }[];
};

type ArtisanRow = {
  id: string;
  fullName: string;
  specialty: string;
  serviceArea: string;
  trustScore: number;
  averageRating: number;
  completed: number;
};
type Artisans = {
  top: ArtisanRow[];
  declines: (ArtisanRow & { offers: number; declined: number; expired: number; missRate: number })[];
  ratingDrops: (ArtisanRow & { recentRating: number; olderRating: number; recentReviews: number })[];
  neverOffered: { count: number; items: (ArtisanRow & { available: boolean; joinedAt: string })[] };
};

const num = (n: number) => Math.round(n).toLocaleString('ar-SD');
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

function duration(seconds: number) {
  if (!seconds) return '—';
  if (seconds < 60) return `${num(seconds)} ثانية`;
  if (seconds < 3600) return `${num(seconds / 60)} دقيقة`;
  return `${(seconds / 3600).toLocaleString('ar-SD', { maximumFractionDigits: 1 })} ساعة`;
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
      <h2 className="font-bold text-ink-strong">{title}</h2>
      {subtitle && <p className="mb-3 text-xs text-muted">{subtitle}</p>}
      {!subtitle && <div className="mb-3" />}
      {children}
    </section>
  );
}

// أعمدة أفقية بلون واحد: الاسم فوق، والعمود والرقم تحت
function Bars({ rows, max }: { rows: { label: string; value: number; display: string; note?: string }[]; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-ink">{r.label}</span>
            {r.note && <span className="text-xs text-muted">{r.note}</span>}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <div className="h-3 flex-1 rounded-full bg-sand/60">
              <div
                className="h-3 rounded-full bg-primary"
                style={{ width: r.value ? `max(${(r.value / top) * 100}%, 4px)` : 0 }}
              />
            </div>
            <span className="w-16 shrink-0 text-left text-sm font-bold tabular-nums text-ink-strong">{r.display}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-6 text-center text-sm text-muted">{text}</p>;
}

export function RequestInsights() {
  const [range, setRange] = useState<Range>('this_month');
  const [data, setData] = useState<{ range: Range; overview: Overview } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .get('/admin/stats/overview', { params: { range } })
      .then(({ data: overview }) => alive && (setData({ range, overview }), setError('')))
      .catch((err) => alive && setError(err.response?.data?.error || 'تعذر جلب الإحصائيات'));
    return () => {
      alive = false;
    };
  }, [range]);

  const o = data?.range === range ? data.overview : null;
  const r = RANGES.find((x) => x.id === range)!;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink-strong">تحليل الطلبات</h2>
        <div role="radiogroup" aria-label="الفترة" className="flex rounded-xl border border-line bg-card p-1">
          {RANGES.map((x) => (
            <button
              key={x.id}
              role="radio"
              aria-checked={range === x.id}
              onClick={() => setRange(x.id)}
              className={`rounded-lg px-3 py-1 text-sm ${range === x.id ? 'bg-primary text-white' : 'text-ink'}`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {!error && !o && <p className="py-8 text-center text-sm text-muted">جاري التحميل...</p>}

      {o && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Card title="مسار الطلب" subtitle={`الطلبات اللي اتعملت في ${r.label}، ونسبتها من الكل`}>
              {o.funnel.created === 0 ? (
                <Empty text="ما في طلبات في الفترة دي" />
              ) : (
                <Bars
                  max={o.funnel.created}
                  rows={[
                    { label: 'اتعملت', value: o.funnel.created, display: num(o.funnel.created), note: '١٠٠٪' },
                    { label: 'حرفي قبلها', value: o.funnel.matched, display: num(o.funnel.matched), note: `${num(pct(o.funnel.matched, o.funnel.created))}٪` },
                    { label: 'اتنفّذت', value: o.funnel.completed, display: num(o.funnel.completed), note: `${num(pct(o.funnel.completed, o.funnel.created))}٪` },
                    { label: 'اتلغت', value: o.cancelled.total, display: num(o.cancelled.total), note: `${num(pct(o.cancelled.total, o.funnel.created))}٪` },
                  ]}
                />
              )}
              {(o.funnel.inProgress > 0 || o.funnel.searching > 0) && (
                <p className="mt-3 text-xs text-muted">
                  لسه شغّالة: {num(o.funnel.inProgress)} متطابقة ما اكتملت، و{num(o.funnel.searching)} بتدوّر على حرفي.
                </p>
              )}
            </Card>

            <Card title="أسباب الإلغاء" subtitle={`من ${num(o.cancelled.total)} طلب اتلغى`}>
              {o.cancelled.total === 0 ? (
                <Empty text="ما في طلبات ملغاة" />
              ) : (
                <Bars
                  max={o.cancelled.total}
                  rows={[
                    { label: 'ما لقى حرفي خلال 15 دقيقة', value: o.cancelled.noArtisan, display: num(o.cancelled.noArtisan) },
                    { label: 'ما اتفقوا في السعر', value: o.cancelled.price, display: num(o.cancelled.price) },
                    { label: 'الإدارة لغته (نزاع)', value: o.cancelled.admin, display: num(o.cancelled.admin) },
                    ...(o.cancelled.other ? [{ label: 'تاني', value: o.cancelled.other, display: num(o.cancelled.other) }] : []),
                  ]}
                />
              )}
            </Card>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
              <p className="text-xs text-muted">متوسط الوقت لحد ما حرفي يقبل</p>
              <p className="mt-1 text-2xl font-bold text-ink-strong">{duration(o.accept.averageSeconds)}</p>
              <p className="mt-1 text-xs text-muted">الوسيط: {duration(o.accept.medianSeconds)}</p>
            </div>
            <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
              <p className="text-xs text-muted">اتقبلت في أقل من 5 دقائق</p>
              <p className="mt-1 text-2xl font-bold text-ink-strong">{num(o.accept.underFiveMinutesRate)}٪</p>
              <p className="mt-1 text-xs text-muted">من {num(o.accept.count)} طلب اتقبل</p>
            </div>
            <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
              <p className="text-xs text-muted">طلبات ما لقت حرفي</p>
              <p className="mt-1 text-2xl font-bold text-ink-strong">{num(o.cancelled.noArtisan)}</p>
              <p className="mt-1 text-xs text-muted">{num(pct(o.cancelled.noArtisan, o.funnel.created))}٪ من الطلبات</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Card title="الطلبات الما لقت حرفي" subtitle="حسب التخصص والمنطقة — دي الأماكن المحتاجة حرفيين">
              {o.funnel.created === 0 ? (
                <Empty text="ما في طلبات في الفترة دي" />
              ) : o.unmet.length === 0 ? (
                <Empty text="كل الطلبات لقت حرفي 👍" />
              ) : (
                <Bars
                  rows={o.unmet.map((u) => ({
                    label: u.specialty,
                    value: u.count,
                    display: num(u.count),
                    note: u.areas.map((a) => `${a.area} ${num(a.count)}`).join('، '),
                  }))}
                />
              )}
              <p className="mt-3 text-[11px] text-muted">المنطقة تقريبية، محسوبة من موقع الطلب على الخريطة.</p>
            </Card>

            <Card title="الطلبات حسب التخصص" subtitle={`${r.label}، مقارنة بـ${r.prev}`}>
              {o.bySpecialty.length === 0 ? (
                <Empty text="ما في طلبات في الفترة دي" />
              ) : (
                <Bars
                  rows={o.bySpecialty.map((s) => {
                    const d = s.count - s.previous;
                    return {
                      label: s.specialty,
                      value: s.count,
                      display: num(s.count),
                      note: d === 0 ? `نفس العدد (${num(s.previous)})` : d > 0 ? `▲ ${num(d)} (كان ${num(s.previous)})` : `▼ ${num(-d)} (كان ${num(s.previous)})`,
                    };
                  })}
                />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function ArtisanTable<T extends ArtisanRow>({
  rows,
  columns,
  empty,
}: {
  rows: T[];
  columns: { label: string; value: (row: T) => string }[];
  empty: string;
}) {
  if (rows.length === 0) return <Empty text={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-muted">
            <th className="py-2 text-right font-medium">الحرفي</th>
            {columns.map((c) => (
              <th key={c.label} className="py-2 text-left font-medium">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-line/60">
              <td className="py-2">
                <a href={`/artisan/${row.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                  {row.fullName}
                </a>
                <p className="text-xs text-muted">
                  {row.specialty} · {row.serviceArea}
                </p>
              </td>
              {columns.map((c) => (
                <td key={c.label} className="py-2 text-left tabular-nums">
                  {c.value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ArtisanInsights() {
  const [data, setData] = useState<Artisans | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/admin/stats/artisans')
      .then(({ data: d }) => setData(d))
      .catch((err) => setError(err.response?.data?.error || 'تعذر جلب ترتيب الحرفيين'));
  }, []);

  const stars = (n: number) => (n ? `${n.toLocaleString('ar-SD')} ★` : '—');

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold text-ink-strong">ترتيب الحرفيين</h2>
      {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {!error && !data && <p className="py-8 text-center text-sm text-muted">جاري التحميل...</p>}
      {data && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="الأعلى ثقة" subtitle="حسب درجة الثقة، وبعدها التقييم">
            <ArtisanTable
              rows={data.top}
              empty="ما في حرفيين"
              columns={[
                { label: 'الثقة', value: (r) => num(r.trustScore) },
                { label: 'التقييم', value: (r) => stars(r.averageRating) },
                { label: 'منفّذة', value: (r) => num(r.completed) },
              ]}
            />
          </Card>

          <Card title="بيرفضوا أو بيفوّتوا الطلبات" subtitle="آخر 90 يوم، للي وصلتهم 3 طلبات أو أكتر">
            <ArtisanTable
              rows={data.declines}
              empty="ما في حرفي بيرفض كتير"
              columns={[
                { label: 'وصلتهم', value: (r) => num(r.offers) },
                { label: 'رفض', value: (r) => num(r.declined) },
                { label: 'فاتت', value: (r) => num(r.expired) },
                { label: 'النسبة', value: (r) => `${num(r.missRate)}٪` },
              ]}
            />
          </Card>

          <Card title="تقييمهم نازل" subtitle="متوسط آخر 30 يوم أقل بنص نجمة أو أكتر من القبلو">
            <ArtisanTable
              rows={data.ratingDrops}
              empty="ما في حرفي تقييمو نازل"
              columns={[
                { label: 'قبل', value: (r) => stars(r.olderRating) },
                { label: 'آخر 30 يوم', value: (r) => stars(r.recentRating) },
                { label: 'تقييمات', value: (r) => num(r.recentReviews) },
              ]}
            />
          </Card>

          <Card
            title={`ما استلموا أي طلب (${num(data.neverOffered.count)})`}
            subtitle="مسجّلين لكن ما وصلهم ولا طلب — غالباً تخصصهم ما مطلوب، أو مقفلين التوفّر"
          >
            <ArtisanTable
              rows={data.neverOffered.items}
              empty="كل الحرفيين وصلتهم طلبات"
              columns={[
                { label: 'متاح', value: (r) => (r.available ? 'أيوه' : 'لا') },
                {
                  label: 'سجّل',
                  value: (r) => new Date(r.joinedAt).toLocaleDateString('ar-SD', { day: 'numeric', month: 'short', timeZone: 'Africa/Khartoum' }),
                },
              ]}
            />
            {data.neverOffered.count > data.neverOffered.items.length && (
              <p className="mt-2 text-xs text-muted">بنعرض أقدم {num(data.neverOffered.items.length)} بس.</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
