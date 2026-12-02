'use client';
import { useState, Suspense } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

// 1. المكون الداخلي الذي يستخدم useParams
function RequestForm() {
  const { service } = useParams(); // جلب اسم الخدمة من الرابط
  const router = useRouter();
  const toast = useToast();
  const [description, setDescription] = useState('');
  const [budget, setBudget] = useState('');
  const [preferredAt, setPreferredAt] = useState('');
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [loading, setLoading] = useState(false);

  const getLocation = () => {
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => toast('تعذر الحصول على الموقع. تأكد من السماح للمتصفح بالوصول للموقع.', 'error')
    );
  };

  const submitRequest = async () => {
    if (!location) return toast('يرجى تحديد موقعك أولاً', 'error');
    setLoading(true);
    try {
      // إرسال الطلب للخادم
      const { data } = await api.post('/requests', {
        serviceType: decodeURIComponent(service as string),
        description,
        locationLat: location.lat,
        locationLng: location.lng,
        budget: budget ? Number(budget) : null,
        preferredAt: preferredAt || null,
      });

      toast('تم استلام طلبك، الحرفي حيتواصل معاك');
      router.push(`/tracking/${data.request.id}`);
    } catch (err: any) {
      console.error(err);
      toast('حصل خطأ، حاول تاني', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-surface p-6" dir="rtl">
      <header className="flex items-center flex-wrap gap-y-2 mb-6">
        <button onClick={() => router.back()} className="text-primary font-bold ml-4">
          ← رجوع
        </button>
        <h1 className="text-xl font-bold text-ink-strong">طلب خدمة: {decodeURIComponent(service as string)}</h1>
      </header>

      <div className="bg-card border border-line p-6 rounded-2xl shadow-sm space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink mb-2">وصف المشكلة</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full border border-line rounded-xl p-3 h-32 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
            placeholder="اشرح المشكلة بالتفصيل..."
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-2">الميزانية التقديرية (اختياري)</label>
          <input
            type="number"
            min="0"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            className="w-full border border-line rounded-xl p-3 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
            placeholder="بالجنيه السوداني"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-2">الموعد المفضل (اختياري)</label>
          <input
            type="datetime-local"
            value={preferredAt}
            onChange={(e) => setPreferredAt(e.target.value)}
            className="w-full border border-line rounded-xl p-3 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-2">موقعك</label>
          <button
            onClick={getLocation}
            className={`w-full py-3 rounded-xl border-2 ${location ? 'border-primary text-primary bg-primary/10' : 'border-line text-muted bg-card'}`}
          >
            {location ? '✅ تم تحديد موقعك بنجاح' : '📍 اضغط لتحديد موقعك الحالي'}
          </button>
        </div>

        <button
          onClick={submitRequest}
          disabled={loading}
          className="w-full bg-accent text-white py-4 rounded-xl font-bold text-lg disabled:opacity-50 hover:bg-accent-dark mt-4"
        >
          {loading ? 'جاري البحث عن حرفي...' : 'ابحث عن حرفي'}
        </button>
      </div>
    </main>
  );
}

// 2. المكون الرئيسي الذي يغلف النموذج بـ Suspense
export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-surface text-muted">جاري التحميل...</div>}>
      <RequestForm />
    </Suspense>
  );
}