'use client';
import { Suspense, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { io } from 'socket.io-client';
import { api, API_ORIGIN } from '@/lib/api';

const STATUS_LABEL: Record<string, string> = {
  SEARCHING: 'نبحث عن أفضل ثلاثة حرفيين',
  URGENT: 'طلب عاجل: توسيع البحث',
  MATCHED: 'تم قبول الطلب',
  COMPLETED: 'اكتملت الخدمة',
  CANCELLED: 'أُلغي الطلب بعد 15 دقيقة بلا قبول',
};

function TrackingContent() {
  const { id } = useParams();
  const router = useRouter();
  const [request, setRequest] = useState<any>(null);
  const [message, setMessage] = useState('');
  // نبدأ من صفر (نفس القيمة على السيرفر والمتصفح)، ونقرأ الوقت الفعلي داخل useEffect
  const [now, setNow] = useState(0);

  const load = async () => {
    const { data } = await api.get(`/requests/${id}`);
    setRequest(data.request);
  };

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!stored) {
      router.push('/login');
      return;
    }
    setNow(Date.now());
    load().catch((err) => setMessage(err.response?.data?.error || 'تعذر تحميل الطلب'));

    const socket = io(API_ORIGIN, { auth: { token: localStorage.getItem('token') || '' } });
    socket.emit('join_request', id);
    const refresh = () => load().catch(() => undefined);
    socket.on('request_update', refresh);
    socket.on('request_matched', refresh);

    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(refresh, 10000);
    return () => {
      socket.disconnect();
      clearInterval(clock);
      clearInterval(poll);
    };
  }, [id, router]);

  if (!request) {
    return (
      <main className="min-h-screen bg-surface p-6 text-center text-muted" dir="rtl">
        {message || 'جاري البحث عن حرفي...'}
      </main>
    );
  }

  const deadline = new Date(request.createdAt).getTime() + 15 * 60 * 1000;
  const remainingSec = Math.max(0, Math.floor((deadline - now) / 1000));
  const offerLeft = request.expiresAt
    ? Math.max(0, Math.floor((new Date(request.expiresAt).getTime() - now) / 1000))
    : null;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <main className="min-h-screen bg-surface p-6" dir="rtl">
      <header className="flex items-center flex-wrap gap-y-2 mb-6">
        <button onClick={() => router.push('/')} className="text-primary font-bold ml-4">الرئيسية</button>
        <h1 className="text-xl font-bold text-ink-strong">متابعة الطلب</h1>
      </header>

      <section className="bg-card border border-line p-6 rounded-2xl shadow-sm space-y-3">
        <p className="text-sm text-muted">{request.serviceType}</p>
        <h2 className={`inline-block text-sm font-bold px-3 py-1 rounded-full ${
          request.status === 'COMPLETED'
            ? 'bg-green-100 text-green-800'
            : request.status === 'CANCELLED'
              ? 'bg-rose-100 text-rose-700'
              : request.status === 'MATCHED'
                ? 'bg-primary/10 text-primary'
                : 'bg-amber-100 text-amber-800'
        }`}>
          {STATUS_LABEL[request.status] || request.status}
        </h2>
        <div className="border-r-2 border-line pr-4 space-y-3 text-sm">
          <p className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />
            <span className="text-ink">تم إنشاء الطلب والبحث عن حرفي</span>
          </p>
          <p className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${request.status === 'MATCHED' || request.status === 'COMPLETED' ? 'bg-primary' : 'bg-line'}`} />
            <span className="text-muted">قبول الحرفي للطلب</span>
          </p>
          <p className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${request.status === 'COMPLETED' ? 'bg-primary' : 'bg-line'}`} />
            <span className="text-muted">اكتمال الخدمة</span>
          </p>
        </div>
        <p className="text-sm text-ink">{request.description}</p>
        {request.urgent && request.status !== 'MATCHED' && request.status !== 'CANCELLED' && (
          <p className="text-sm bg-amber-100 text-amber-800 rounded-xl p-3">
            مرّت ست دقائق بلا قبول. الطلب ظاهر الآن كطلب عاجل.
          </p>
        )}
        {(request.status === 'SEARCHING' || request.status === 'URGENT') && (
          <>
            <p className="text-sm">الموجة الحالية: {request.wave || 0} — عروض مفتوحة: {request.offeredCount}</p>
            {offerLeft !== null && <p className="text-sm">ينتهي عرض هذه الموجة خلال {offerLeft} ثانية</p>}
            <p className="text-2xl font-bold text-primary">{mm}:{ss}</p>
            <p className="text-xs text-muted">يُلغى الطلب تلقائياً إذا لم يُقبل خلال 15 دقيقة</p>
          </>
        )}
        {request.artisan && (
          <div className="border border-line rounded-xl p-3 bg-surface">
            <p className="font-bold text-ink-strong">{request.artisan.user.fullName}</p>
            <p className="text-sm mt-1">
              {request.agreedPrice != null
                ? `السعر المثبت: ${Number(request.agreedPrice).toLocaleString('ar-SD')} جنيه`
                : 'السعر قيد التفاوض داخل المحادثة'}
            </p>
            <p className="text-sm text-muted">{request.artisan.specialty}</p>
            <p className="text-sm">درجة الثقة: {Math.round(request.artisan.trustScore)}</p>
            <button
              onClick={() => router.push(`/chat/${request.id}`)}
              className="mt-3 w-full bg-primary text-white py-3 rounded-xl hover:bg-primary-dark"
            >
              فتح المحادثة
            </button>
          </div>
        )}
      </section>
    </main>
  );
}

export default function TrackingPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-surface p-6 text-center text-muted" dir="rtl">جاري التحميل...</main>}>
      <TrackingContent />
    </Suspense>
  );
}
