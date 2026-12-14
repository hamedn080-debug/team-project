'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { io, Socket } from 'socket.io-client';
import { api, API_ORIGIN } from '@/lib/api'; // تأكد من استيراد api
import { useToast } from '@/components/Toast';

export default function ArtisanDashboard() {
  const router = useRouter();
  const toast = useToast();
  const [user, setUser] = useState<any>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [loadingId, setLoadingId] = useState<string | null>(null); // لتحديد الطلب الذي يتم قبوله

  useEffect(() => {
    const storedUser = localStorage.getItem('user');
    if (!storedUser) {
      router.push('/login');
      return;
    }
    const parsedUser = JSON.parse(storedUser);
    setUser(parsedUser);

    if (parsedUser.role !== 'ARTISAN') {
      toast('هذه الصفحة مخصصة للحرفيين فقط', 'error');
      router.push('/');
      return;
    }

    // الاتصال بـ Socket.io مع توكن المصادقة
    const newSocket = io(API_ORIGIN, { auth: { token: localStorage.getItem('token') || '' } });
    setSocket(newSocket);

    const loadOffers = () =>
      api.get('/requests/incoming')
        .then(({ data }) => setRequests(data.offers))
        .catch(() => undefined);

    // الانضمام لغرفة الحرفي عند كل اتصال، لأن الغرفة تضيع لو انقطع الاتصال (مثلاً لما السيرفر ينوم ويصحى)،
    // وبعدها نجيب العروض من جديد عشان ما يفوت الحرفي طلب وصل أثناء الانقطاع.
    newSocket.on('connect', () => {
      newSocket.emit('join_artisan');
      loadOffers();
    });
    // احتياط: تحديث العروض كل 30 ثانية لو الاتصال اللحظي ما شغّال
    const poll = setInterval(loadOffers, 30_000);

    newSocket.on('new_request', (data) => {
      setRequests((prev) => [data, ...prev.filter((item) => item.requestId !== data.requestId)]);
      toast('لقد وصلك طلب جديد');
    });
    newSocket.on('offer_expired', (data) => {
      setRequests((prev) => prev.filter((item) => item.requestId !== data.requestId));
    });

    return () => {
      clearInterval(poll);
      newSocket.disconnect();
    };
  }, [router, toast]);

  // دالة قبول الطلب
  const declineRequest = async (requestId: string) => {
    setRequests((prev) => prev.filter((item) => item.requestId !== requestId));
    try {
      await api.post(`/requests/${requestId}/decline`);
    } catch (err: any) {
      toast(err.response?.data?.error || 'تعذر رفض الطلب', 'error');
    }
  };

  const acceptRequest = async (requestId: string) => {
    setLoadingId(requestId);
    try {
      // إرسال طلب القبول للخادم
      await api.post(`/requests/${requestId}/accept`);
      toast('تم قبول الطلب! جاري فتح المحادثة...');
      // الانتقال لصفحة المحادثة
      router.push(`/chat/${requestId}`);
    } catch (err: any) {
      // لو حرفي تاني سبقك أو العرض انتهى، نشيل الطلب من القائمة
      if (err.response?.status === 409 || err.response?.status === 400) {
        setRequests((prev) => prev.filter((item) => item.requestId !== requestId));
      }
      toast(err.response?.data?.error || 'حدث خطأ أثناء قبول الطلب', 'error');
    } finally {
      setLoadingId(null);
    }
  };

  if (!user) return null;

  return (
    <main className="min-h-screen bg-surface p-4 text-ink" dir="rtl">
      {/* رأس موحّد: عنوان بنّي داكن + أزرار ثانوية محدّدة + زر خطر للخروج */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink-strong">لوحة الحرفي</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span data-bell-slot className="inline-flex" />
          <button onClick={() => router.push('/artisan-profile')} className="rounded-xl border border-line bg-card px-3 py-1.5 text-sm text-ink">ملفي</button>
          <button onClick={() => { localStorage.clear(); router.push('/login'); }} className="rounded-xl bg-rose-600 px-3 py-1.5 text-sm text-white">
            خروج
          </button>
        </div>
      </header>

      <div className="mb-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-bold text-ink-strong">مرحباً، {user.fullName}</h2>
        <p className="text-sm text-muted">أنت متصل الآن. بانتظار الطلبات...</p>
      </div>

      <h2 className="mb-3 font-bold text-ink-strong">الطلبات الواردة ({requests.length})</h2>
      
      <div className="space-y-3">
        {requests.map((req, idx) => (
          <div key={idx} className="rounded-2xl border border-line border-r-4 border-r-gold bg-card p-4 shadow-sm">
            <h3 className="text-lg font-bold text-ink-strong">{req.serviceType}</h3>
            <p className="mt-1 text-sm text-ink">{req.description}</p>
            {req.urgent && <p className="mt-1 text-xs font-bold text-accent">طلب عاجل</p>}
            {req.clientVerified && <p className="mt-1 text-xs font-bold text-green-700">✓ عميل موثّق</p>}
            {req.distanceKm !== undefined && <p className="mt-1 text-xs text-muted">يبعد حوالي {req.distanceKm} كم</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => acceptRequest(req.requestId)}
                disabled={loadingId === req.requestId}
                className="rounded-xl bg-primary px-4 py-2 text-sm text-white disabled:opacity-50"
              >
                {loadingId === req.requestId ? 'جاري القبول...' : 'قبول'}
              </button>
              <button
                onClick={() => declineRequest(req.requestId)}
                className="rounded-xl border border-line bg-card px-4 py-2 text-sm text-muted"
              >
                رفض
              </button>
            </div>
          </div>
        ))}
        {requests.length === 0 && (
          <p className="py-10 text-center text-muted">لا توجد طلبات حتى الآن...</p>
        )}
      </div>
    </main>
  );
}