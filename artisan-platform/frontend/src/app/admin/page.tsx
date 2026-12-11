'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import ActivityChart from '@/components/ActivityChart';
import { ArtisanInsights, RequestInsights } from '@/components/AdminInsights';
import PendingPanel, { Pending } from '@/components/PendingPanel';

type Tab = 'dashboard' | 'verifications' | 'videos' | 'disputes' | 'requests';

// معاينة الفيديو مع إرسال رمز الدخول (لا يمكن لوسم <video> إرسال ترويسة المصادقة).
function VideoPreview({ videoId }: { videoId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    api
      .get(`/admin/videos/${videoId}/content`, { responseType: 'blob' })
      .then((res) => {
        objectUrl = URL.createObjectURL(res.data);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoId]);

  if (failed) {
    return (
      <div className="w-full h-48 bg-black/80 rounded-lg mt-3 grid place-items-center text-white text-sm">
        تعذّر تحميل المعاينة
      </div>
    );
  }
  if (!src) {
    return (
      <div className="w-full h-48 bg-black/80 rounded-lg mt-3 grid place-items-center text-white text-sm">
        جارٍ تحميل المعاينة…
      </div>
    );
  }
  return <video src={src} controls preload="metadata" className="w-full h-48 bg-black object-contain rounded-lg mt-3" />;
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'المؤشرات' },
  { id: 'verifications', label: 'التوثيق' },
  { id: 'videos', label: 'الفيديوهات' },
  { id: 'disputes', label: 'النزاعات' },
  { id: 'requests', label: 'الطلبات' },
];

const REQUEST_STATUS: Record<string, string> = {
  SEARCHING: 'بيدوّر على حرفي',
  URGENT: 'عاجل، بيدوّر على حرفي',
  MATCHED: 'متطابق، الشغل جاري',
  COMPLETED: 'منفّذ',
  CANCELLED: 'ملغي',
};

const PAYMENT_LABEL: Record<string, string> = {
  UNSET: 'غير محدّد',
  PENDING_ACK: 'بانتظار الإقرار',
  ACKNOWLEDGED: 'بانتظار الدفع',
  AWAITING_CONFIRMATION: 'العميل وثّق الدفع، بانتظار تأكيد الحرفي',
  PAID: 'الحرفي أكّد الاستلام',
  DISPUTED: 'موقوف بسبب نزاع',
  // حالات قديمة من نظام الضمان الملغى
  HELD: 'محجوز (نظام قديم)',
  RELEASED: 'مكتمل (نظام قديم)',
  REFUNDED: 'مُعاد (نظام قديم)',
};

const METHOD_LABEL: Record<string, string> = {
  ON_COMPLETION: 'كاش عند الإتمام',
  ELECTRONIC: 'تحويل بنكي',
  GUARANTEE: 'ضمان (نظام قديم)',
};

const DECISIONS: { id: string; label: string; className: string }[] = [
  { id: 'PAYMENT_CONFIRMED', label: 'الدفع ثابت — إكمال الطلب', className: 'bg-primary text-white' },
  { id: 'PAYMENT_NOT_PROVEN', label: 'الدفع غير ثابت — العميل يدفع من جديد', className: 'bg-amber-600 text-white' },
  { id: 'CANCEL_REQUEST', label: 'إلغاء الطلب', className: 'bg-rose-600 text-white' },
  { id: 'REJECT', label: 'رفض الشكوى', className: 'bg-card border border-line' },
];

const when = (value?: string | null) => (value ? new Date(value).toLocaleString('ar-SD') : '—');

// صورة خاصة (بطاقة، صورة شخصية) تُجلب بالتوكن وتُعرض من الذاكرة.
function AdminImage({ url, alt }: { url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    api
      .get(url, { responseType: 'blob' })
      .then((res) => {
        objectUrl = URL.createObjectURL(res.data);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  if (failed) return <p className="text-xs text-rose-700">تعذر تحميل الصورة</p>;
  if (!src) return <p className="text-xs text-muted">جاري التحميل...</p>;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={alt} className="w-full h-40 object-contain rounded-lg border border-line bg-white" />
    </a>
  );
}

// صورة إشعار الدفع تُجلب بالتوكن لأنها خاصة.
function ReceiptPreview({ requestId }: { requestId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    api
      .get(`/admin/requests/${requestId}/receipt`, { responseType: 'blob' })
      .then((res) => {
        objectUrl = URL.createObjectURL(res.data);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requestId]);
  if (failed) return <p className="text-xs text-rose-700">تعذر تحميل صورة الإشعار</p>;
  if (!src) return <p className="text-xs text-muted">جاري تحميل صورة الإشعار...</p>;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt="صورة إشعار الدفع" className="w-full max-h-80 object-contain rounded-lg border border-line bg-white" />
    </a>
  );
}

// الأدلة الكاملة للنزاع: الاتفاق، مراحل الدفع، صورة الإشعار، وسجل المحادثة.
function DisputeEvidence({ disputeId }: { disputeId: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get(`/admin/disputes/${disputeId}/evidence`)
      .then((res) => setData(res.data))
      .catch((err) => setError(err.response?.data?.error || 'تعذر تحميل الأدلة'));
  }, [disputeId]);
  if (error) return <p className="text-sm text-rose-700 mt-3">{error}</p>;
  if (!data) return <p className="text-sm text-muted mt-3">جاري تحميل الأدلة...</p>;
  const r = data.request;
  const clientId = r.client.id;
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      <div className="bg-surface rounded-lg p-3 space-y-1">
        <p className="font-bold">الاتفاق</p>
        <p>وصف الطلب: {r.description}</p>
        <p>طريقة الدفع: {METHOD_LABEL[r.settlementMethod] || r.settlementMethod || '—'}</p>
        {r.ackStatement && <p className="text-muted">نص الإقرار: {r.ackStatement}</p>}
      </div>
      <div className="bg-surface rounded-lg p-3 space-y-1">
        <p className="font-bold">التسلسل الزمني</p>
        <p>إنشاء الطلب: {when(r.createdAt)}</p>
        <p>قبول الحرفي: {when(r.matchedAt)}</p>
        <p>تثبيت السعر: {when(r.priceLockedAt)}</p>
        <p>إقرار العميل: {when(r.clientAckAt)} — إقرار الحرفي: {when(r.artisanAckAt)}</p>
        <p>توثيق العميل للدفع: {when(r.paymentClaimedAt)}</p>
        <p>تأكيد الحرفي للاستلام: {when(r.paymentConfirmedAt)}</p>
      </div>
      <div className="bg-surface rounded-lg p-3 space-y-2">
        <p className="font-bold">إثبات الدفع</p>
        <p>رقم العملية: {r.electronicRef || '—'}</p>
        {r.hasReceipt ? <ReceiptPreview requestId={r.id} /> : <p className="text-muted">لم يرفع العميل صورة إشعار</p>}
      </div>
      {data.previousDisputes.length > 0 && (
        <div className="bg-surface rounded-lg p-3 space-y-1">
          <p className="font-bold">نزاعات سابقة على نفس الطلب</p>
          {data.previousDisputes.map((d: any) => (
            <p key={d.id} className="text-xs">
              {when(d.openedAt)} — {d.categoryLabel}: {d.reason} ← {d.decisionLabel || d.status} {d.decisionNote ? `(${d.decisionNote})` : ''}
            </p>
          ))}
        </div>
      )}
      <div className="bg-surface rounded-lg p-3">
        <p className="font-bold mb-2">سجل المحادثة ({data.messages.length})</p>
        <ul className="space-y-1 max-h-72 overflow-y-auto text-xs">
          {data.messages.map((m: any) => (
            <li key={m.id} className={m.system ? 'text-amber-800' : ''}>
              <span className="text-muted">{when(m.createdAt)}</span>{' '}
              <span className="font-bold">
                {m.system ? 'النظام' : `${m.senderName} (${m.senderId === clientId ? 'العميل' : 'الحرفي'})`}:
              </span>{' '}
              {m.text}
            </li>
          ))}
          {data.messages.length === 0 && <li className="text-muted">لا توجد رسائل</li>}
        </ul>
      </div>
    </div>
  );
}

export default function AdminPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('dashboard');
  const [metrics, setMetrics] = useState<any>(null);
  const [verifications, setVerifications] = useState<any[]>([]);
  const [videos, setVideos] = useState<any[]>([]);
  const [disputes, setDisputes] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const loadDashboard = useCallback(async () => {
    const { data } = await api.get('/admin/dashboard');
    setMetrics(data.metrics);
  }, []);

  const loadVerifications = useCallback(async () => {
    const { data } = await api.get('/admin/verifications');
    setVerifications(data.requests);
  }, []);

  const loadVideos = useCallback(async () => {
    const { data } = await api.get('/admin/videos?status=PENDING');
    setVideos(data.videos);
  }, []);

  const loadDisputes = useCallback(async () => {
    const { data } = await api.get('/admin/disputes?status=OPEN');
    setDisputes(data.disputes);
  }, []);

  const loadRequests = useCallback(async () => {
    const { data } = await api.get('/admin/requests');
    setRequests(data.requests);
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!stored) {
      router.push('/login');
      return;
    }
    if (JSON.parse(stored).role !== 'ADMIN') {
      router.push('/');
    }
  }, [router]);

  // الشغل المعلّق: يتحدّث كل دقيقة، وكل ما تتغيّر التبويبة (بعد أي قرار)
  const loadPending = useCallback(() => {
    api
      .get('/admin/stats/pending')
      .then(({ data }) => setPending(data))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadPending();
    const t = setInterval(loadPending, 60_000);
    return () => clearInterval(t);
  }, [loadPending, tab, verifications, videos, disputes]);

  useEffect(() => {
    setMessage('');
    const run =
      tab === 'dashboard'
        ? loadDashboard
        : tab === 'verifications'
          ? loadVerifications
          : tab === 'videos'
            ? loadVideos
            : tab === 'disputes'
              ? loadDisputes
              : loadRequests;
    run().catch((err) => setMessage(err.response?.data?.error || 'تعذر تحميل البيانات'));
  }, [tab, loadDashboard, loadVerifications, loadVideos, loadDisputes, loadRequests]);

  const reviewVerification = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    setBusy(id);
    setMessage('');
    try {
      const { data } = await api.post(`/admin/verifications/${id}/review`, { decision, reviewNote: notes[id] || '' });
      setMessage(data.message);
      await loadVerifications();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر حفظ القرار');
    } finally {
      setBusy(null);
    }
  };

  const reviewVideo = async (id: string, decision: 'VERIFIED' | 'REJECTED') => {
    setBusy(id);
    setMessage('');
    try {
      const { data } = await api.post(`/admin/videos/${id}/review`, { decision, reviewNote: notes[id] || '' });
      setMessage(data.message);
      await loadVideos();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر حفظ القرار');
    } finally {
      setBusy(null);
    }
  };

  const decideDispute = async (id: string, decision: string) => {
    if ((notes[id] || '').trim().length < 5) {
      setMessage('اكتب سبب المشكلة والقرار قبل الفصل في النزاع');
      return;
    }
    setBusy(id);
    setMessage('');
    try {
      const { data } = await api.post(`/admin/disputes/${id}/decide`, { decision, note: notes[id] || '' });
      setMessage(data.message);
      await loadDisputes();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر حفظ قرار النزاع');
    } finally {
      setBusy(null);
    }
  };

  const kpis = metrics
    ? [
        { label: 'الحرفيون', value: metrics.totalArtisans },
        { label: 'حرفيون موثقون', value: metrics.verifiedArtisans },
        { label: 'شارة موثوق', value: metrics.trustedArtisans },
        { label: 'العملاء', value: metrics.totalClients },
        { label: 'إجمالي الطلبات', value: metrics.totalRequests },
        { label: 'طلبات تمت مطابقتها', value: metrics.matchedRequests },
        { label: 'طلبات مكتملة', value: metrics.completedRequests },
        { label: 'طلبات ملغاة', value: metrics.cancelledRequests },
        { label: 'نزاعات مفتوحة', value: metrics.openDisputes },
        { label: 'إجمالي النزاعات', value: metrics.totalDisputes },
        { label: 'تثبيت PWA', value: metrics.pwaInstalls },
        { label: 'عدد التقييمات', value: metrics.reviewCount },
        { label: 'متوسط النجوم', value: metrics.averageReviewStars },
        { label: 'متوسط درجة الثقة', value: metrics.averageTrustScore },
        { label: 'متوسط زمن المطابقة (ثانية)', value: metrics.averageMatchSeconds },
        { label: 'نسبة المطابقة < 5 دقائق', value: `${metrics.matchUnderFiveMinutesRate}%` },
        { label: 'نسبة المعاملات بلا نزاع', value: `${metrics.noDisputeRate}%` },
      ]
    : [];

  return (
    <main className="min-h-screen bg-surface p-4 text-ink">
      <header className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold text-ink-strong">لوحة إدارة Artisan</h1>
        <button
          onClick={() => {
            localStorage.clear();
            router.push('/login');
          }}
          className="text-rose-600 text-sm"
        >
          خروج
        </button>
      </header>

      <div className="flex flex-wrap gap-2 mb-4 text-sm">
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`px-4 py-2 rounded-lg ${tab === item.id ? 'bg-primary text-white' : 'bg-card border border-line'}`}
          >
            {item.label}
            {(() => {
              const count =
                item.id === 'verifications'
                  ? pending?.verifications.count
                  : item.id === 'videos'
                    ? pending?.videos.count
                    : item.id === 'disputes'
                      ? pending?.disputes.count
                      : 0;
              if (!count) return null;
              const urgent = item.id === 'disputes' && (pending?.disputes.overdue ?? 0) > 0;
              return (
                <span
                  aria-label={`${count} منتظرة`}
                  className={`mr-2 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white ${urgent ? 'bg-rose-600' : 'bg-gold'}`}
                >
                  {count}
                </span>
              );
            })()}
          </button>
        ))}
      </div>

      {message && <p className="bg-card border border-line rounded-xl p-3 mb-4 text-sm">{message}</p>}

      {tab === 'dashboard' && (
        <div className="space-y-6">
        <PendingPanel pending={pending} onOpen={setTab} />
        <ActivityChart />
        <RequestInsights />
        <ArtisanInsights />
        <h2 className="text-lg font-bold text-ink-strong">مؤشرات عامة</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="bg-card border border-line rounded-2xl p-4 shadow-sm">
              <p className="text-2xl font-bold text-primary">{kpi.value}</p>
              <p className="text-xs text-muted mt-1">{kpi.label}</p>
            </div>
          ))}
        </div>
        </div>
      )}

      {tab === 'verifications' && (
        <div className="space-y-3">
          {verifications.map((item) => (
            <article key={item.id} className="bg-card border border-line border-r-4 border-r-amber-500 rounded-2xl p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">{item.user.fullName}</h2>
                <span className="text-xs bg-sand px-2 py-0.5 rounded-full">{item.user.role === 'ARTISAN' ? 'حرفي' : 'عميل'}</span>
              </div>
              <p className="text-sm text-muted mt-1">الهاتف: {item.user.phone}</p>
              <p className="text-sm mt-2">الاسم في البطاقة: <span className="font-bold">{item.fullNameOnId}</span></p>
              <p className="text-xs text-muted">أُرسل: {new Date(item.createdAt).toLocaleString('ar-SD')}</p>
              <div className="grid grid-cols-2 gap-2 mt-3">
                <div>
                  <p className="text-xs text-muted mb-1">صورة البطاقة</p>
                  <AdminImage url={`/admin/verifications/${item.id}/id`} alt="صورة البطاقة" />
                </div>
                <div>
                  <p className="text-xs text-muted mb-1">الصورة الشخصية</p>
                  <AdminImage url={`/admin/verifications/${item.id}/selfie`} alt="الصورة الشخصية" />
                </div>
              </div>
              <input
                value={notes[item.id] || ''}
                onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                placeholder="ملاحظة (إجبارية عند الرفض)"
                className="w-full border border-line rounded-lg p-3 mt-3"
              />
              <div className="flex gap-2 mt-3">
                <button
                  onClick={() => reviewVerification(item.id, 'APPROVED')}
                  disabled={busy === item.id}
                  className="flex-1 bg-primary text-white py-2 rounded-lg disabled:opacity-50"
                >
                  قبول
                </button>
                <button
                  onClick={() => reviewVerification(item.id, 'REJECTED')}
                  disabled={busy === item.id || (notes[item.id] || '').trim().length < 3}
                  className="flex-1 bg-rose-600 text-white py-2 rounded-lg disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            </article>
          ))}
          {verifications.length === 0 && <p className="text-center text-muted py-10">لا توجد طلبات توثيق معلّقة</p>}
        </div>
      )}

      {tab === 'videos' && (
        <div className="space-y-3">
          {videos.map((video) => (
            <article key={video.id} className="bg-card border border-line rounded-2xl p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">{video.artisan.user.fullName}</h2>
                <span className="text-xs text-muted">{video.artisan.specialty} — {video.durationSeconds} ثانية</span>
              </div>
              <p className="text-sm text-muted">الهاتف: {video.artisan.user.phone}</p>
              <VideoPreview videoId={video.id} />
              <input
                value={notes[video.id] || ''}
                onChange={(e) => setNotes({ ...notes, [video.id]: e.target.value })}
                placeholder="ملاحظة للحرفي (اختياري)"
                className="w-full border border-line rounded-lg p-3 mt-3"
              />
              <div className="flex gap-2 mt-3">
                <button
                  onClick={() => reviewVideo(video.id, 'VERIFIED')}
                  disabled={busy === video.id}
                  className="flex-1 bg-primary text-white py-2 rounded-lg disabled:opacity-50"
                >
                  توثيق ونشر
                </button>
                <button
                  onClick={() => reviewVideo(video.id, 'REJECTED')}
                  disabled={busy === video.id}
                  className="flex-1 bg-rose-600 text-white py-2 rounded-lg disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            </article>
          ))}
          {videos.length === 0 && <p className="text-center text-muted py-10">لا توجد فيديوهات بانتظار المراجعة</p>}
        </div>
      )}

      {tab === 'disputes' && (
        <div className="space-y-3">
          {disputes.map((item) => (
            <article key={item.id} className={`bg-card border border-line border-r-4 rounded-2xl p-4 shadow-sm ${item.overdue ? 'border-r-rose-500' : 'border-r-amber-500'}`}>
              <div className="flex items-center justify-between">
                <h2 className="font-bold">نزاع على خدمة {item.request.serviceType}</h2>
                <span className={`text-xs px-2 py-0.5 rounded-full ${item.overdue ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>
                  {item.overdue ? 'تجاوز المهلة' : 'داخل المهلة'}
                </span>
              </div>
              <p className="text-sm text-muted mt-1">العميل: {item.request.client.fullName} ({item.request.client.phone})</p>
              {item.request.artisan && (
                <p className="text-sm text-muted">
                  الحرفي: {item.request.artisan.user.fullName} ({item.request.artisan.user.phone})
                </p>
              )}
              <p className="text-sm mt-2">السعر المتفق: {item.request.agreedPrice?.toLocaleString('ar-SD')} جنيه</p>
              <p className="text-sm">طريقة الدفع: {METHOD_LABEL[item.request.settlementMethod] || '—'}</p>
              <p className="text-sm">حالة الدفع عند فتح النزاع: {PAYMENT_LABEL[item.previousPaymentStatus] || item.previousPaymentStatus}</p>
              <p className="text-sm mt-2">
                <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">{item.categoryLabel}</span>{' '}
                فتحه: {item.openerId === item.request.client.id ? 'العميل' : 'الحرفي'}
              </p>
              <p className="text-sm mt-2 bg-sand rounded-lg p-2">الشكوى: {item.reason}</p>
              <p className="text-xs text-muted mt-1">
                فُتح: {when(item.openedAt)} — آخر موعد للقرار: {when(item.deadlineAt)}
              </p>
              <button
                onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                className="mt-3 text-sm text-primary underline"
              >
                {expanded === item.id ? 'إخفاء الأدلة' : 'عرض الأدلة (إثبات الدفع وسجل المحادثة)'}
              </button>
              {expanded === item.id && <DisputeEvidence disputeId={item.id} />}
              <textarea
                value={notes[item.id] || ''}
                onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                placeholder="سبب المشكلة والقرار (إجباري، يظهر للطرفين)"
                rows={2}
                className="w-full border border-line rounded-lg p-3 mt-3"
              />
              <div className="grid grid-cols-2 gap-2 mt-3">
                {DECISIONS.map((decision) => (
                  <button
                    key={decision.id}
                    onClick={() => decideDispute(item.id, decision.id)}
                    disabled={busy === item.id || (notes[item.id] || '').trim().length < 5}
                    className={`py-2 px-2 rounded-lg text-sm disabled:opacity-50 ${decision.className}`}
                  >
                    {decision.label}
                  </button>
                ))}
              </div>
            </article>
          ))}
          {disputes.length === 0 && <p className="text-center text-muted py-10">لا توجد نزاعات مفتوحة</p>}
        </div>
      )}

      {tab === 'requests' && (
        <div className="space-y-2">
          {requests.map((item) => (
            <article key={item.id} className="bg-card border border-line border-r-4 border-r-primary rounded-2xl p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">{item.serviceType}</h2>
                <span className="text-xs text-muted">{REQUEST_STATUS[item.status] || item.status}{item.urgent ? ' — عاجل' : ''}</span>
              </div>
              <p className="text-sm text-muted mt-1">
                العميل: {item.client.fullName} — {item.client.phone}
              </p>
              <p className="text-sm text-muted">
                الحرفي: {item.artisan ? item.artisan.user.fullName : 'لم يُسند بعد'}
                {item.artisan ? ` — ثقة ${Math.round(item.artisan.trustScore)}` : ''}
              </p>
              <p className="text-xs text-muted mt-1">
                الدفع: {PAYMENT_LABEL[item.paymentStatus] || item.paymentStatus} — نزاعات {item._count.disputes} — تقييمات {item._count.reviews}
              </p>
            </article>
          ))}
          {requests.length === 0 && <p className="text-center text-muted py-10">لا توجد طلبات</p>}
        </div>
      )}
    </main>
  );
}
