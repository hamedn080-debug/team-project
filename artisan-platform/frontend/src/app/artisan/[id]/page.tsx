'use client';
import { Suspense, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, API_BASE, mediaUrl } from '@/lib/api';

type Review = {
  id: string;
  reviewerName: string;
  stars: number;
  comment: string;
  createdAt: string;
};

// رسالة واتساب الجاهزة (مشفّرة) — نفس صيغة الصفحة الرئيسية
const WA_MESSAGE = 'السلام عليكم، لقيتك في تطبيق حرفيين، عايزك في شغل';
function whatsappLink(phone: string) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  let intl = digits.replace(/^0+/, '');
  if (!intl.startsWith('249')) intl = `249${intl}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(WA_MESSAGE)}`;
}

// سنين الخبرة: تُحسب من تاريخ انضمام الحرفي للمنصة (بيانات حقيقية)
function experienceLabel(joinedAt?: string) {
  if (!joinedAt) return null;
  const days = Math.floor((Date.now() - new Date(joinedAt).getTime()) / 86400000);
  if (Number.isNaN(days) || days < 0) return null;
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  if (years >= 1) return months > 0 ? `${years} سنة و${months} شهر` : `${years} سنة`;
  if (months >= 1) return `${months} شهر`;
  return 'جديد على المنصة';
}

function Stars({ value }: { value: number }) {
  const rounded = Math.round(value);
  return (
    <span className="text-gold">
      {'★'.repeat(rounded)}
      <span className="text-line">{'★'.repeat(Math.max(0, 5 - rounded))}</span>
    </span>
  );
}

function ArtisanPublicContent() {
  const { id } = useParams();
  const router = useRouter();
  const [profile, setProfile] = useState<any>(null);
  const [reviews, setReviews] = useState<{ count: number; average: number }>({ count: 0, average: 0 });
  const [reviewList, setReviewList] = useState<Review[]>([]);
  const [message, setMessage] = useState('');
  const [activeVideo, setActiveVideo] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get(`/artisans/${id}`),
      api.get(`/artisans/${id}/reviews`).catch(() => ({ data: { summary: { count: 0, average: 0 }, reviews: [] } })),
    ])
      .then(([profileRes, reviewsRes]) => {
        setProfile(profileRes.data.profile);
        setReviews(reviewsRes.data.summary);
        setReviewList(reviewsRes.data.reviews);
      })
      .catch((err) => setMessage(err.response?.data?.error || 'تعذر تحميل ملف الحرفي'));
  }, [id]);

  const startRequest = () => {
    if (!localStorage.getItem('token')) {
      router.push('/login');
      return;
    }
    router.push(`/request/${encodeURIComponent(profile.specialty)}`);
  };

  if (!profile) {
    return (
      <main className="min-h-screen bg-surface pb-10 text-ink">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 bg-primary px-4 py-3 text-white shadow">
          <button onClick={() => router.push('/')} className="rounded-xl bg-white/15 px-3 py-1.5 text-sm text-white">
            ← الرئيسية
          </button>
          <h1 className="font-bold text-white">ملف الحرفي</h1>
        </header>

        {message ? (
          <p className="p-6 text-center text-muted">{message}</p>
        ) : (
          <section className="mx-auto max-w-3xl px-4 pt-4">
            {/* شكل التحميل: دائرة + خطوط */}
            <div className="rounded-3xl bg-white p-5 shadow">
              <div className="flex items-center gap-4">
                <div className="skeleton h-16 w-16 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-5 w-1/2 rounded-full" />
                  <div className="skeleton h-3 w-1/3 rounded-full" />
                </div>
              </div>
              <div className="mt-5 space-y-3">
                <div className="skeleton h-3 w-full rounded-full" />
                <div className="skeleton h-3 w-5/6 rounded-full" />
                <div className="skeleton h-3 w-2/3 rounded-full" />
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="skeleton h-16 rounded-2xl" />
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    );
  }

  const phone: string = profile.user?.phone || '';
  const wa = whatsappLink(phone);
  const experience = experienceLabel(profile.user?.createdAt);
  const coverPhoto = mediaUrl(profile.portfolioPhotos?.[0]?.url);
  const trustParts = [
    { label: 'معدل الإكمال', value: profile.completionRate },
    { label: 'متوسط التقييم', value: profile.averageRating / 5 },
    { label: 'التحقق الوطني', value: profile.isVerified ? 1 : 0 },
    { label: 'الأقدمية والنشاط', value: profile.tenureFactor },
    { label: 'سرعة الاستجابة', value: profile.responseRate },
    { label: 'إعادة التوظيف', value: profile.repeatHireRate },
  ];

  return (
    <main className="min-h-screen bg-surface pb-10 text-ink">
      {/* هيدر */}
      <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 bg-primary px-4 py-3 text-white shadow">
        <button onClick={() => router.push('/')} className="rounded-xl bg-white/15 px-3 py-1.5 text-sm text-white">
          ← الرئيسية
        </button>
        <h1 className="font-bold text-white">ملف الحرفي</h1>
      </header>

      {/* الغلاف: الصورة الكبيرة */}
      <section className="mx-auto max-w-3xl px-4 pt-4">
        <div className="overflow-hidden rounded-3xl bg-white shadow">
          {coverPhoto ? (
            <img src={coverPhoto} alt={`عمل ${profile.user.fullName}`} className="h-56 w-full object-cover sm:h-72" />
          ) : (
            <div className="flex h-56 w-full items-center justify-center bg-primary/90 sm:h-72">
              <span className="text-6xl font-bold text-gold">
                {(profile.user.fullName || '؟').charAt(0)}
              </span>
            </div>
          )}
          <div className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-xl font-bold text-primary">{profile.user.fullName}</h2>
                  {profile.isTrustedBadge && (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">
                      موثوق
                    </span>
                  )}
                  {profile.isVerified && (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">
                      موثق بالرقم الوطني
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted">
                  {profile.specialty} — {profile.serviceArea}
                </p>
              </div>
              <div className="shrink-0 text-center">
                <p className="text-3xl font-bold text-primary">{Math.round(profile.trustScore)}</p>
                <p className="text-xs text-muted">درجة الثقة</p>
              </div>
            </div>

            {/* إحصائيات سريعة (كلها من بيانات حقيقية) */}
            <div className="mt-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <div className="rounded-2xl border bg-surface py-3">
                <p className="text-lg font-bold text-primary">{experience ?? '—'}</p>
                <p className="text-[11px] text-muted">سنين الخبرة</p>
              </div>
              <div className="rounded-2xl border bg-surface py-3">
                <p className="text-lg font-bold text-primary">
                  {reviews.count > 0 ? Number(profile.averageRating).toFixed(1) : 'جديد'}
                </p>
                <p className="text-[11px] text-muted">التقييم ({reviews.count})</p>
              </div>
              <div className="rounded-2xl border bg-surface py-3">
                <p className="text-lg font-bold text-primary">{profile.completedJobs ?? 0}</p>
                <p className="text-[11px] text-muted">طلب منجز</p>
              </div>
              <div className="rounded-2xl border bg-surface py-3">
                <p className="text-lg font-bold text-primary">{profile.portfolioPhotos?.length ?? 0}</p>
                <p className="text-[11px] text-muted">صور الأعمال</p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {reviews.count > 0 ? (
                <span className="flex items-center gap-2 rounded-full bg-surface px-3 py-1 text-muted">
                  <Stars value={Number(profile.averageRating)} />
                  {Number(profile.averageRating).toFixed(1)} من 5 ({reviews.count} تقييم)
                </span>
              ) : (
                <span className="rounded-full bg-surface px-3 py-1 text-muted">لا يوجد تقييم بعد</span>
              )}
              <span
                className={`rounded-full px-3 py-1 ${
                  profile.availabilityStatus ? 'bg-green-100 text-green-800' : 'bg-sand text-muted'
                }`}
              >
                {profile.availabilityStatus ? 'متاح لاستقبال الطلبات' : 'غير متاح حالياً'}
              </span>
            </div>

            {profile.availabilityNote && (
              <p className="mt-3 text-sm text-muted">أوقات العمل: {profile.availabilityNote}</p>
            )}
            {profile.bio && <p className="mt-3 text-sm leading-7 text-ink">{profile.bio}</p>}
          </div>
        </div>
      </section>

      {/* أزرار الإجراءات: اتصل / واتساب / اطلب الآن */}
      <section className="mx-auto mt-4 max-w-3xl px-4">
        <div className="grid grid-cols-2 gap-3">
          <a
            href={phone ? `tel:${phone}` : undefined}
            className={`flex items-center justify-center gap-2 rounded-2xl border-2 border-primary py-4 text-base font-bold text-primary ${
              phone ? '' : 'pointer-events-none opacity-50'
            }`}
          >
            📞 اتصل
          </a>
          <a
            href={wa || undefined}
            target="_blank"
            rel="noopener noreferrer"
            className={`flex items-center justify-center gap-2 rounded-2xl bg-[#25D366] py-4 text-base font-bold text-white ${
              wa ? '' : 'pointer-events-none opacity-50'
            }`}
          >
            واتساب
          </a>
          <button
            onClick={startRequest}
            className="col-span-2 rounded-2xl bg-gold py-4 text-base font-bold text-primary shadow"
          >
            اطلب الآن
          </button>
        </div>
        {!phone && (
          <p className="mt-2 text-center text-sm text-muted">
            <a href="/login" className="font-bold text-primary underline">سجّل دخول</a> عشان تشوف رقم الحرفي وتتواصل معاهو.
          </p>
        )}
      </section>

      {/* تفصيل درجة الثقة */}
      <section className="mx-auto mt-4 max-w-3xl px-4">
        <div className="rounded-3xl bg-white p-5 shadow">
          <h3 className="mb-3 font-bold text-primary">تفصيل درجة الثقة</h3>
          <div className="space-y-2">
            {trustParts.map((part) => {
              const ratio = Math.max(0, Math.min(1, Number(part.value) || 0));
              return (
                <div key={part.label}>
                  <div className="mb-1 flex justify-between text-xs text-muted">
                    <span>{part.label}</span>
                    <span>{Math.round(ratio * 100)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-sand">
                    <div className="h-full bg-primary" style={{ width: `${ratio * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* صور شغله القديم */}
      {profile.portfolioPhotos?.length > 0 && (
        <section className="mx-auto mt-4 max-w-3xl px-4">
          <div className="rounded-3xl bg-white p-5 shadow">
            <h3 className="mb-3 font-bold text-primary">صور شغله القديم</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {profile.portfolioPhotos.map((photo: any) => (
                <img
                  key={photo.id}
                  src={mediaUrl(photo.url)}
                  alt={`عمل سابق لـ ${profile.user.fullName}`}
                  loading="lazy"
                  decoding="async"
                  className="h-32 w-full rounded-2xl object-cover sm:h-36"
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* فيديوهات موثقة */}
      {profile.videos?.length > 0 && (
        <section className="mx-auto mt-4 max-w-3xl px-4">
          <div className="rounded-3xl bg-white p-5 shadow">
            <h3 className="mb-3 font-bold text-primary">فيديوهات موثقة</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {profile.videos.map((video: any) => (
                <div key={video.id} className="overflow-hidden rounded-2xl border">
                  {activeVideo === video.id ? (
                    <video
                      src={`${API_BASE}/artisans/videos/${video.id}/content`}
                      controls
                      autoPlay
                      className="h-40 w-full bg-black object-contain"
                    />
                  ) : (
                    <button
                      onClick={() => setActiveVideo(video.id)}
                      className="flex h-40 w-full flex-col items-center justify-center gap-2 bg-primary text-white"
                    >
                      <span className="text-3xl">▶️</span>
                      <span className="text-xs">تشغيل {video.durationSeconds} ثانية</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* التقييمات */}
      <section className="mx-auto mt-4 max-w-3xl px-4">
        <div className="rounded-3xl bg-white p-5 shadow">
          <h3 className="mb-3 font-bold text-primary">
            التقييمات
            {reviews.count > 0 && (
              <span className="text-sm font-normal text-muted">
                {' '}
                ({reviews.count} — بمتوسط {reviews.average})
              </span>
            )}
          </h3>
          <div className="space-y-3">
            {reviewList.map((review) => (
              <article key={review.id} className="border-b pb-3 last:border-0 last:pb-0">
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{review.reviewerName || 'عميل'}</span>
                  <Stars value={review.stars} />
                </div>
                {review.comment && <p className="mt-1 text-sm text-ink">{review.comment}</p>}
              </article>
            ))}
            {reviewList.length === 0 && (
              <p className="py-4 text-center text-sm text-muted">لا توجد تقييمات بعد</p>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

export default function ArtisanPublicPage() {
  return (
    <Suspense
      fallback={<main className="min-h-screen bg-surface p-6 text-center text-muted">جاري التحميل...</main>}
    >
      <ArtisanPublicContent />
    </Suspense>
  );
}
