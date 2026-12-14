'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, mediaUrl } from '@/lib/api';

const SPECIALTIES = ['كهربائي', 'سباك', 'نجار', 'نقاش', 'حداد', 'فني تكييف'];

const STATUS_LABEL: Record<string, string> = {
  NONE: 'غير موثق',
  PENDING: 'قيد المراجعة',
  VERIFIED: 'موثق',
  REJECTED: 'مرفوض',
};

const VIDEO_STATUS_LABEL: Record<string, string> = {
  PENDING: 'قيد مراجعة الإدارة',
  VERIFIED: 'فيديو موثق',
  REJECTED: 'مرفوض',
};

export default function ArtisanProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<any>(null);
  const [form, setForm] = useState({
    specialty: 'كهربائي',
    bio: '',
    serviceArea: 'أم درمان',
    availabilityNote: '',
    availabilityStatus: true,
    locationLat: 0,
    locationLng: 0,
  });
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const load = async () => {
    const { data } = await api.get('/artisans/me');
    setProfile(data.profile);
    setForm({
      specialty: data.profile.specialty,
      bio: data.profile.bio || '',
      serviceArea: data.profile.serviceArea || '',
      availabilityNote: data.profile.availabilityNote || '',
      availabilityStatus: data.profile.availabilityStatus,
      locationLat: data.profile.locationLat || 0,
      locationLng: data.profile.locationLng || 0,
    });
  };

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!stored) {
      router.push('/login');
      return;
    }
    const user = JSON.parse(stored);
    if (user.role !== 'ARTISAN') {
      router.push('/');
      return;
    }
    load().catch((err) => setMessage(err.response?.data?.error || 'تعذر تحميل الملف'));
  }, [router]);

  const saveProfile = async () => {
    setSaving(true);
    setMessage('');
    try {
      const { data } = await api.put('/artisans/me', form);
      setProfile((prev: any) => ({ ...prev, ...data.profile }));
      setMessage('تم حفظ الملف');
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر الحفظ');
    } finally {
      setSaving(false);
    }
  };

  const uploadPhoto = async (file: File) => {
    const body = new FormData();
    body.append('photo', file);
    setSaving(true);
    setMessage('');
    try {
      await api.post('/artisans/me/photos', body);
      await load();
      setMessage('تمت إضافة الصورة');
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر رفع الصورة');
    } finally {
      setSaving(false);
    }
  };

  const deletePhoto = async (photoId: string) => {
    setSaving(true);
    try {
      await api.delete(`/artisans/me/photos/${photoId}`);
      await load();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر حذف الصورة');
    } finally {
      setSaving(false);
    }
  };

  // يقرأ مدة الفيديو من الملف المختار قبل الرفع (5-35 ثانية).
  const pickVideo = (file: File) => {
    setMessage('');
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      setVideoFile(file);
      setVideoDuration(Math.round(el.duration));
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      setMessage('تعذر قراءة الفيديو. جرّب ملفاً بصيغة mp4.');
    };
    el.src = url;
  };

  const uploadVideo = async () => {
    if (!videoFile || !videoDuration) return;
    const body = new FormData();
    body.append('video', videoFile);
    body.append('durationSeconds', String(videoDuration));
    setSaving(true);
    setMessage('');
    try {
      const { data } = await api.post('/artisans/me/videos', body);
      setVideoFile(null);
      setVideoDuration(0);
      setMessage(data.message);
      await load();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر رفع الفيديو');
    } finally {
      setSaving(false);
    }
  };

  // معاينة الحرفي لفيديوهاته حتى قبل موافقة الإدارة.
  const previewVideo = async (videoId: string) => {
    try {
      const { data } = await api.get(`/artisans/me/videos/${videoId}/url`);
      setPreviews((prev) => ({ ...prev, [videoId]: data.url }));
      if (!data.url) setMessage('المعاينة غير متاحة لهذا الفيديو');
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر تحميل الفيديو');
    }
  };

  const deleteVideo = async (videoId: string) => {
    setSaving(true);
    try {
      await api.delete(`/artisans/me/videos/${videoId}`);
      await load();
    } catch (err: any) {
      setMessage(err.response?.data?.error || 'تعذر حذف الفيديو');
    } finally {
      setSaving(false);
    }
  };

  if (!profile) {
    return (
      <main className="min-h-screen bg-surface p-4 text-ink" dir="rtl">
        <p className="py-16 text-center text-muted">{message || 'جاري التحميل...'}</p>
      </main>
    );
  }

  const latest = profile.verificationRequests?.[0];
  const canVerify = profile.verificationStatus === 'NONE' || profile.verificationStatus === 'REJECTED';

  return (
    <main className="min-h-screen bg-surface p-4 text-ink" dir="rtl">
      {/* رأس موحّد: عنوان بنّي داكن + زر ثانوي محدّد */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink-strong">ملف الحرفي</h1>
        <div className="flex items-center gap-3">
          <span data-bell-slot className="inline-flex" />
          <button onClick={() => router.push('/artisan-dashboard')} className="rounded-xl border border-line bg-card px-3 py-1.5 text-sm text-ink">
            لوحة الطلبات
          </button>
        </div>
      </header>

      {message && <p className="mb-4 rounded-2xl border border-line bg-card p-3 text-sm text-ink">{message}</p>}

      <section className="mb-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-ink-strong">درجة الثقة</h2>
          <div className="flex items-center gap-2">
            {profile.isTrustedBadge && (
              <span className="rounded-full bg-green-100 px-3 py-1 text-xs text-green-800">شارة موثوق</span>
            )}
            <span className="text-2xl font-bold text-primary">{Math.round(profile.trustScore)}</span>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted">
          تُحسب درجة الثقة من: معدل الإكمال 30%، ومتوسط التقييم 25%، وعامل التحقق 15%، والأقدمية 10%، وسرعة الاستجابة 10%، وإعادة التوظيف 10%.
        </p>
      </section>

      <section className="mb-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-ink-strong">التوثيق</h2>
          <span className={`rounded-full px-3 py-1 text-sm ${profile.isVerified ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
            {STATUS_LABEL[profile.verificationStatus] || profile.verificationStatus}
          </span>
        </div>
        {latest?.reviewNote && <p className="mb-3 text-sm text-ink">ملاحظة المراجعة: {latest.reviewNote}</p>}
        <p className="mb-3 text-sm text-muted">
          وثّق حسابك بصورة البطاقة وصورتك الشخصية. العملاء بيشوفوا علامة «موثّق» في ملفك.
        </p>
        {canVerify && (
          <button
            onClick={() => router.push('/verify')}
            className="w-full rounded-xl bg-accent py-3 font-bold text-white"
          >
            توثيق الحساب
          </button>
        )}
      </section>

      <section className="mb-4 space-y-3 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="font-bold text-ink-strong">بيانات العمل</h2>
        <select
          value={form.specialty}
          onChange={(e) => setForm({ ...form, specialty: e.target.value })}
          className="w-full rounded-xl border border-line bg-card p-3 text-ink"
        >
          {SPECIALTIES.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <input
          value={form.serviceArea}
          onChange={(e) => setForm({ ...form, serviceArea: e.target.value })}
          placeholder="نطاق الخدمة، مثل أم درمان"
          className="w-full rounded-xl border border-line bg-card p-3 text-ink"
        />
        <input
          value={form.availabilityNote}
          onChange={(e) => setForm({ ...form, availabilityNote: e.target.value })}
          placeholder="أوقات الفراغ، مثل بعد العصر يومياً"
          className="w-full rounded-xl border border-line bg-card p-3 text-ink"
        />
        <textarea
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
          placeholder="نبذة قصيرة عن خبرتك"
          className="w-full rounded-xl border border-line bg-card p-3 text-ink"
          rows={3}
        />
        <button
          type="button"
          onClick={() => {
            navigator.geolocation.getCurrentPosition(
              (pos) => setForm((prev) => ({
                ...prev,
                locationLat: pos.coords.latitude,
                locationLng: pos.coords.longitude,
              })),
              () => setMessage('تعذر قراءة الموقع. اسمح للمتصفح بالوصول إليه ثم أعد المحاولة.')
            );
          }}
          className="w-full rounded-xl border border-line bg-card py-3 text-sm text-primary"
        >
          {form.locationLat ? 'تم تحديد موقع العمل، اضغط للتحديث' : 'تحديد موقع العمل الحالي'}
        </button>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={form.availabilityStatus}
            onChange={(e) => setForm({ ...form, availabilityStatus: e.target.checked })}
          />
          متاح لاستقبال الطلبات
        </label>
        <button
          onClick={saveProfile}
          disabled={saving}
          className="w-full rounded-xl bg-primary py-3 font-bold text-white disabled:opacity-50"
        >
          حفظ الملف
        </button>
      </section>

      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="mb-3 font-bold text-ink-strong">معرض الأعمال</h2>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadPhoto(file);
            e.target.value = '';
          }}
          className="mb-3 w-full text-sm"
        />
        <div className="grid grid-cols-2 gap-3">
          {profile.portfolioPhotos?.map((photo: any) => (
            <div key={photo.id} className="relative">
              {photo.storagePath ? (
                <img src={mediaUrl(photo.url)} alt="عمل سابق" className="h-32 w-full rounded-xl object-cover" />
              ) : (
                <div className="flex h-32 w-full items-center justify-center rounded-xl bg-sand p-2 text-center text-xs text-muted">
                  صورة قديمة ضاعت من السيرفر. احذفها وارفعها من جديد
                </div>
              )}
              <button
                onClick={() => deletePhoto(photo.id)}
                className="absolute left-2 top-2 rounded-lg bg-card px-2 py-1 text-xs text-rose-600"
              >
                حذف
              </button>
            </div>
          ))}
        </div>
        {profile.portfolioPhotos?.length === 0 && (
          <p className="py-6 text-center text-sm text-muted">لا توجد صور بعد</p>
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="mb-1 font-bold text-ink-strong">فيديوهات قصيرة موثقة</h2>
        <p className="mb-3 text-xs text-muted">
          ارفع فيديو مدته 5-35 ثانية لأعمالك الفعلية. الفيديو ما بيظهر للعملاء إلا بعد ما الإدارة توافق عليهو، لكن إنت بتقدر تعاينو هنا.
        </p>
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) pickVideo(file);
            e.target.value = '';
          }}
          className="mb-2 w-full text-sm"
        />
        {videoFile && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm text-ink">
            <span>
              المدة: {videoDuration} ثانية {videoDuration >= 5 && videoDuration <= 35 ? '✓' : '(يجب أن تكون بين 5 و35 ثانية)'}
            </span>
            <button
              onClick={uploadVideo}
              disabled={saving || videoDuration < 5 || videoDuration > 35}
              className="rounded-xl bg-accent px-3 py-1.5 text-white disabled:opacity-50"
            >
              رفع الفيديو
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {(profile.videos || []).map((video: any) => (
            <div key={video.id} className="rounded-2xl border border-line p-3">
              {previews[video.id] ? (
                <video src={previews[video.id] || undefined} controls autoPlay className="mb-2 h-32 w-full rounded-lg bg-black object-contain" />
              ) : (
                <button
                  onClick={() => previewVideo(video.id)}
                  className="mb-2 flex h-32 w-full flex-col items-center justify-center gap-1 rounded-lg bg-primary text-white"
                >
                  <span className="text-2xl">▶</span>
                  <span className="text-xs">معاينة</span>
                </button>
              )}
              <p className="text-xs text-muted">🎬 {video.durationSeconds} ثانية</p>
              <span
                className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${
                  video.status === 'VERIFIED'
                    ? 'bg-green-100 text-green-800'
                    : video.status === 'REJECTED'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                {VIDEO_STATUS_LABEL[video.status] || video.status}
              </span>
              {video.reviewNote && <p className="mt-1 text-xs text-muted">ملاحظة: {video.reviewNote}</p>}
              <button
                onClick={() => deleteVideo(video.id)}
                disabled={saving}
                className="mt-2 block text-xs text-rose-600 disabled:opacity-50"
              >
                حذف
              </button>
            </div>
          ))}
        </div>
        {(profile.videos || []).length === 0 && (
          <p className="py-6 text-center text-sm text-muted">لا توجد فيديوهات بعد</p>
        )}
      </section>
    </main>
  );
}
