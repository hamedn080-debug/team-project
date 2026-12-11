'use client';

import { useEffect, useState } from 'react';

export type Pending = {
  verifications: { count: number; oldestAt: string | null };
  videos: { count: number; oldestAt: string | null };
  disputes: {
    count: number;
    overdue: number;
    items: { id: string; requestId: string; serviceType: string; category: string; openedAt: string; deadlineAt: string }[];
  };
};

const num = (n: number) => Math.round(n).toLocaleString('ar-SD');

function since(iso: string | null, now: number) {
  if (!iso) return '';
  const h = (now - new Date(iso).getTime()) / 3_600_000;
  if (h < 1) return 'أقدمها من أقل من ساعة';
  if (h < 48) return `أقدمها من ${num(h)} ساعة`;
  return `أقدمها من ${num(h / 24)} يوم`;
}

function left(deadline: string, now: number) {
  const ms = new Date(deadline).getTime() - now;
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  const text = h ? `${num(h)} ساعة و${num(m)} دقيقة` : `${num(m)} دقيقة`;
  return { overdue: ms <= 0, text: ms <= 0 ? `فات الموعد بـ${text}` : `باقي ${text}` };
}

// تنبيهات الشغل المعلّق في أعلى لوحة الإدارة، مع عدّاد مهلة الـ24 ساعة للنزاعات.
export default function PendingPanel({ pending, onOpen }: { pending: Pending | null; onOpen: (tab: 'verifications' | 'videos' | 'disputes') => void }) {
  // الوقت الحالي يُقرأ في المتصفح بس (مش وقت بناء الصفحة)، ويتحدّث كل 30 ثانية
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  if (!pending || now === null) return null;
  const total = pending.verifications.count + pending.videos.count + pending.disputes.count;
  if (total === 0) {
    return <p className="rounded-2xl border border-line bg-card p-4 text-sm text-muted shadow-sm">✓ ما في شغل معلّق: لا توثيق ولا فيديوهات ولا نزاعات.</p>;
  }

  const cards = [
    { tab: 'disputes' as const, label: 'نزاعات مفتوحة', count: pending.disputes.count, note: pending.disputes.overdue ? `${num(pending.disputes.overdue)} فات موعدها (24 ساعة)` : 'كلها جوة المهلة', urgent: pending.disputes.overdue > 0 },
    { tab: 'verifications' as const, label: 'طلبات توثيق', count: pending.verifications.count, note: since(pending.verifications.oldestAt, now), urgent: false },
    { tab: 'videos' as const, label: 'فيديوهات منتظرة', count: pending.videos.count, note: since(pending.videos.oldestAt, now), urgent: false },
  ];

  return (
    <section className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {cards.map((c) => (
          <button
            key={c.tab}
            onClick={() => onOpen(c.tab)}
            disabled={c.count === 0}
            className={`rounded-2xl border bg-card p-4 text-right shadow-sm disabled:opacity-60 ${c.urgent ? 'border-rose-300 border-r-4 border-r-rose-600' : c.count ? 'border-line border-r-4 border-r-gold' : 'border-line'}`}
          >
            <p className="text-xs text-muted">{c.label}</p>
            <p className="mt-1 text-2xl font-bold text-ink-strong">{num(c.count)}</p>
            {c.count > 0 && c.note && (
              <p className={`mt-1 text-xs ${c.urgent ? 'font-bold text-rose-700' : 'text-muted'}`}>
                {c.urgent && '⚠ '}
                {c.note}
              </p>
            )}
          </button>
        ))}
      </div>

      {pending.disputes.items.length > 0 && (
        <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-bold text-ink-strong">مهلة النزاعات</h2>
          <ul className="space-y-2">
            {pending.disputes.items.map((d) => {
              const l = left(d.deadlineAt, now);
              return (
                <li key={d.id}>
                  <button
                    onClick={() => onOpen('disputes')}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-right text-sm ${l.overdue ? 'bg-rose-50' : 'bg-surface'}`}
                  >
                    <span className="text-ink">نزاع على {d.serviceType}</span>
                    <span className={`text-xs ${l.overdue ? 'font-bold text-rose-700' : 'text-muted'}`}>
                      {l.overdue ? '⚠ ' : '⏱ '}
                      {l.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
