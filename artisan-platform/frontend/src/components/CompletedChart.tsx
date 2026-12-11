'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

type Granularity = 'day' | 'week' | 'month';
type Bucket = { start: string; count: number; current: boolean };
type Stats = {
  granularity: Granularity;
  buckets: Bucket[];
  total: number;
  months: { thisMonth: number; lastMonth: number; lastMonthToDate: number };
};

const OPTIONS: { id: Granularity; label: string; span: string }[] = [
  { id: 'day', label: 'أيام', span: 'آخر 30 يوم' },
  { id: 'week', label: 'أسابيع', span: 'آخر 12 أسبوع' },
  { id: 'month', label: 'أشهر', span: 'آخر 12 شهر' },
];

const TZ = 'Africa/Khartoum';
const num = (n: number) => n.toLocaleString('ar-SD');

function shortLabel(iso: string, g: Granularity) {
  const d = new Date(iso);
  if (g === 'month') return d.toLocaleDateString('ar-SD', { month: 'short', timeZone: TZ });
  if (g === 'day') return d.toLocaleDateString('ar-SD', { day: 'numeric', month: 'short', timeZone: TZ });
  return d.toLocaleDateString('ar-SD', { day: 'numeric', month: 'numeric', timeZone: TZ });
}

function fullLabel(iso: string, g: Granularity) {
  const d = new Date(iso);
  if (g === 'month') return d.toLocaleDateString('ar-SD', { month: 'long', year: 'numeric', timeZone: TZ });
  if (g === 'week') return `أسبوع ${d.toLocaleDateString('ar-SD', { day: 'numeric', month: 'long', timeZone: TZ })}`;
  return d.toLocaleDateString('ar-SD', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
}

// تقريب أعلى المحور لرقم نظيف (1، 2، 5 × 10^n) مع 4 خطوط تقريباً
function niceMax(max: number) {
  if (max <= 4) return 4;
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) as number;
  return step * 4;
}

function Tile({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold text-ink-strong">{value}</p>
      {note && <p className="mt-1 text-xs">{note}</p>}
    </div>
  );
}

export default function CompletedChart() {
  const [granularity, setGranularity] = useState<Granularity>('month');
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get('/admin/stats/completed', { params: { granularity } })
      .then(({ data }) => {
        if (!alive) return;
        setStats(data);
        setError('');
        setHover(null);
      })
      .catch((err) => alive && setError(err.response?.data?.error || 'تعذر جلب الإحصائيات'));
    return () => {
      alive = false;
    };
  }, [granularity]);

  const view = useMemo(() => {
    if (!stats || stats.granularity !== granularity) return null;
    const max = Math.max(0, ...stats.buckets.map((b) => b.count));
    const top = niceMax(max);
    const peak = max > 0 ? stats.buckets.findIndex((b) => b.count === max) : -1;
    return { max, top, peak };
  }, [stats, granularity]);

  const months = stats?.months;
  const delta = months ? months.thisMonth - months.lastMonthToDate : 0;
  const option = OPTIONS.find((o) => o.id === granularity)!;

  return (
    <section className="space-y-3">
      {months && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Tile
            label="المنفّذة هذا الشهر"
            value={num(months.thisMonth)}
            note={
              <span className="text-muted">
                {delta === 0 ? 'نفس ' : delta > 0 ? `▲ ${num(delta)} أكتر من ` : `▼ ${num(-delta)} أقل من `}
                نفس الفترة الشهر الماضي ({num(months.lastMonthToDate)})
              </span>
            }
          />
          <Tile label="المنفّذة الشهر الماضي (كامل)" value={num(months.lastMonth)} />
          {stats && <Tile label={`المجموع (${option.span})`} value={num(stats.total)} />}
        </div>
      )}

      <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-ink-strong">الطلبات المنفّذة</h2>
            <p className="text-xs text-muted">{option.span} — بتوقيت الخرطوم</p>
          </div>
          <div className="flex items-center gap-2">
            <div role="radiogroup" aria-label="تقسيم الفترة" className="flex rounded-xl border border-line bg-surface p-1">
              {OPTIONS.map((o) => (
                <button
                  key={o.id}
                  role="radio"
                  aria-checked={granularity === o.id}
                  onClick={() => setGranularity(o.id)}
                  className={`rounded-lg px-3 py-1 text-sm ${granularity === o.id ? 'bg-primary text-white' : 'text-ink'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowTable((v) => !v)}
              className="rounded-xl border border-line px-3 py-1.5 text-sm text-ink"
            >
              {showTable ? 'الرسم' : 'جدول'}
            </button>
          </div>
        </div>

        {error && <p className="py-8 text-center text-sm text-rose-700">{error}</p>}
        {!error && (!stats || !view) && <p className="py-16 text-center text-sm text-muted">جاري التحميل...</p>}

        {!error && stats && view && showTable && (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-2 text-right font-medium">الفترة</th>
                  <th className="py-2 text-left font-medium">المنفّذة</th>
                </tr>
              </thead>
              <tbody>
                {[...stats.buckets].reverse().map((b) => (
                  <tr key={b.start} className="border-b border-line/60">
                    <td className="py-1.5">
                      {fullLabel(b.start, granularity)}
                      {b.current && <span className="text-muted"> (لحد هسي)</span>}
                    </td>
                    <td className="py-1.5 text-left tabular-nums">{num(b.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!error && stats && view && !showTable && (
          <figure className="relative" aria-label={`الطلبات المنفّذة، ${option.span}`}>
            {stats.total === 0 && (
              <p className="absolute inset-x-0 top-1/3 z-10 text-center text-sm text-muted">ما في طلبات منفّذة في الفترة دي</p>
            )}
            <div className="flex gap-2" dir="ltr">
              {/* المحور الرأسي */}
              <div className="relative h-56 w-8 shrink-0 text-[11px] tabular-nums text-muted">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - i * 25}%` }}>
                    {num((view.top / 4) * i)}
                  </span>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <div className="relative h-56">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="absolute inset-x-0 h-px bg-line" style={{ top: `${100 - i * 25}%` }} />
                  ))}
                  <div className="absolute inset-0 flex items-end">
                    {stats.buckets.map((b, i) => {
                      const h = (b.count / view.top) * 100;
                      const label = i === view.peak || (b.current && b.count > 0);
                      return (
                        <button
                          key={b.start}
                          type="button"
                          aria-label={`${fullLabel(b.start, granularity)}: ${num(b.count)} طلب منفّذ`}
                          onPointerEnter={() => setHover(i)}
                          onPointerLeave={() => setHover((v) => (v === i ? null : v))}
                          onFocus={() => setHover(i)}
                          onBlur={() => setHover((v) => (v === i ? null : v))}
                          className={`relative flex h-full flex-1 items-end justify-center outline-none focus-visible:bg-sand/60 ${hover === i ? 'bg-sand/50' : ''}`}
                        >
                          {label && (
                            <span
                              className="absolute text-[11px] font-bold text-ink"
                              style={{ bottom: `calc(${h}% + 4px)` }}
                            >
                              {num(b.count)}
                            </span>
                          )}
                          <span
                            className="block w-[70%] max-w-6 rounded-t bg-primary"
                            style={{ height: b.count ? `max(${h}%, 2px)` : 0 }}
                          />
                        </button>
                      );
                    })}
                  </div>
                  {hover !== null && stats.buckets[hover] && (
                    <div
                      role="status"
                      className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 whitespace-nowrap rounded-xl border border-line bg-card px-3 py-2 text-right shadow-lg"
                      dir="rtl"
                      style={{
                        left: `clamp(4.5rem, ${((hover + 0.5) / stats.buckets.length) * 100}%, calc(100% - 4.5rem))`,
                      }}
                    >
                      <p className="text-base font-bold text-ink-strong">{num(stats.buckets[hover].count)} طلب</p>
                      <p className="text-xs text-muted">
                        {fullLabel(stats.buckets[hover].start, granularity)}
                        {stats.buckets[hover].current && ' (لحد هسي)'}
                      </p>
                    </div>
                  )}
                </div>
                {/* المحور الأفقي: نكتب بعض التسميات بس عشان ما تتزاحم */}
                <div className="mt-1 flex text-[11px] text-muted">
                  {stats.buckets.map((b, i) => {
                    const every = granularity === 'day' ? 7 : granularity === 'week' ? 3 : 2;
                    const step = (stats.buckets.length - 1 - i) % every === 0;
                    // في الشاشات الواسعة نكتب كل الأشهر والأسابيع، وفي الموبايل بعضها بس
                    const show = step || granularity !== 'day';
                    return (
                      <span key={b.start} className="relative h-4 flex-1">
                        {show && (
                          <span
                            className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap ${step ? '' : 'hidden md:inline'}`}
                          >
                            {b.current && granularity === 'day'
                              ? 'اليوم'
                              : b.current && granularity === 'week'
                                ? 'الحالي'
                                : shortLabel(b.start, granularity)}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </figure>
        )}
      </div>
    </section>
  );
}
