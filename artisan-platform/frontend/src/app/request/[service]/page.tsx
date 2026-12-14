'use client';
import { useState, Suspense } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

const MAX_PHOTOS = 4;

// نصغّر الصورة قبل الرفع (صور الموبايل كبيرة، والحد في السيرفر 2 ميجابايت).
async function shrinkImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.82, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size < 1.9 * 1024 * 1024) return blob;
  }
  throw new Error('الصورة كبيرة شديد');
}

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
  // صور المشكلة (اختيارية، حتى 4)
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);

  const addPhotos = (list: FileList | null) => {
    if (!list) return;
    const picked = Array.from(list).filter((file) => file.type.startsWith('image/'));
    const room = MAX_PHOTOS - photos.length;
    if (picked.length > room) toast(`تقدر ترفع ${MAX_PHOTOS} صور بس`, 'error');
    setPhotos((prev) => [
      ...prev,
      ...picked.slice(0, room).map((file) => ({ file, preview: URL.createObjectURL(file) })),
    ]);
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  };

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

      if (photos.length) {
        try {
          const form = new FormData();
          for (const photo of photos) form.append('photos', await shrinkImage(photo.file), 'photo.jpg');
          await api.post(`/requests/${data.request.id}/photos`, form);
        } catch (err: any) {
          toast(err?.response?.data?.error || 'الطلب اتسجّل، لكن الصور ما اترفعت', 'error');
        }
      }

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
          <label className="block text-sm font-medium text-ink mb-1">صور المشكلة (اختياري)</label>
          <p className="text-xs text-muted mb-2">حتى {MAX_PHOTOS} صور. الحرفي بيشوفها بعد ما يقبل طلبك.</p>
          <div className="flex flex-wrap gap-2">
            {photos.map((photo, i) => (
              <div key={photo.preview} className="relative h-20 w-20 overflow-hidden rounded-xl border border-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.preview} alt={`صورة ${i + 1}`} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => removePhoto(i)}
                  aria-label="حذف الصورة"
                  className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center !rounded-full bg-black/60 text-xs text-white"
                >
                  ✕
                </button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line text-muted hover:border-primary hover:text-primary">
                <span className="text-2xl">📷</span>
                <span className="text-[11px]">أضف صورة</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    addPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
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