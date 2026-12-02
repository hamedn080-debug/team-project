'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';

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

const PAYMENT_LABEL: Record<string, string> = {
  UNSET: 'غير محدّد',
  PENDING_ACK: 'بانتظار الإقرار',
  ACKNOWLEDGED: 'مُقرّ',
  HELD: 'محجوز كضمان',
  PAID: 'مدفوع',
  RELEASED: 'حُرِّر الضمان',
  REFUNDED: 'مُعاد',
  DISPUTED: 'مُجمَّد',
};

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

  const decideDispute = async (id: string, decision: 'REFUND' | 'RELEASE' | 'REJECT') => {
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
          </button>
        ))}
      </div>

      {message && <p className="bg-card border border-line rounded-xl p-3 mb-4 text-sm">{message}</p>}

      {tab === 'dashboard' && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="bg-card border border-line rounded-2xl p-4 shadow-sm">
              <p className="text-2xl font-bold text-primary">{kpi.value}</p>
              <p className="text-xs text-muted mt-1">{kpi.label}</p>
            </div>
          ))}
        </div>
      )}

      {tab === 'verifications' && (
        <div className="space-y-3">
          {verifications.map((item) => (
            <article key={item.id} className="bg-card border border-line border-r-4 border-r-amber-500 rounded-2xl p-4 shadow-sm">
              <h2 className="font-bold">{item.artisan.user.fullName}</h2>
              <p className="text-sm text-muted mt-1">{item.artisan.specialty} — {item.artisan.serviceArea}</p>
              <p className="text-sm mt-2">الاسم في البطاقة: {item.fullNameOnId}</p>
              <p className="text-sm">الرقم الوطني: {item.nationalId}</p>
              <p className="text-sm text-muted">الهاتف: {item.artisan.user.phone}</p>
              <input
                value={notes[item.id] || ''}
                onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                placeholder="ملاحظة للحرفي (اختياري)"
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
                  disabled={busy === item.id}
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
              <p className="text-sm">حالة الدفع السابقة: {PAYMENT_LABEL[item.previousPaymentStatus] || item.previousPaymentStatus}</p>
              <p className="text-sm mt-2 bg-sand rounded-lg p-2">سبب النزاع: {item.reason}</p>
              <p className="text-xs text-muted mt-1">المهلة: {new Date(item.deadlineAt).toLocaleString('ar-SD')}</p>
              <input
                value={notes[item.id] || ''}
                onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                placeholder="ملاحظة القرار (اختياري)"
                className="w-full border border-line rounded-lg p-3 mt-3"
              />
              <div className="flex gap-2 mt-3">
                <button
                  onClick={() => decideDispute(item.id, 'REFUND')}
                  disabled={busy === item.id}
                  className="flex-1 bg-rose-600 text-white py-2 rounded-lg text-sm disabled:opacity-50"
                >
                  إعادة المبلغ للعميل
                </button>
                <button
                  onClick={() => decideDispute(item.id, 'RELEASE')}
                  disabled={busy === item.id}
                  className="flex-1 bg-primary text-white py-2 rounded-lg text-sm disabled:opacity-50"
                >
                  تحرير المبلغ للحرفي
                </button>
                <button
                  onClick={() => decideDispute(item.id, 'REJECT')}
                  disabled={busy === item.id}
                  className="flex-1 bg-card border border-line py-2 rounded-lg text-sm disabled:opacity-50"
                >
                  رفض الشكوى
                </button>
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
                <span className="text-xs text-muted">{item.status}{item.urgent ? ' — عاجل' : ''}</span>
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
