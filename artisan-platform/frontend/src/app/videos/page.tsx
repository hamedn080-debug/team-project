'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, API_BASE } from '@/lib/api';
import { useToast } from '@/components/Toast';
import EmptyState from '@/components/EmptyState';

// رسالة واتساب الجاهزة (نفس صيغة باقي الموقع)
const WA_MESSAGE = 'السلام عليكم، لقيتك في تطبيق حرفيين، عايزك في شغل';
function whatsappLink(phone: string) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  let intl = digits.replace(/^0+/, '');
  if (!intl.startsWith('249')) intl = `249${intl}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(WA_MESSAGE)}`;
}

const PAGE_SIZE = 10;
const LIKES_KEY = 'artisan_video_likes';

type FeedVideo = {
  id: string;
  durationSeconds: number;
  artisanId: string;
  fullName: string;
  phone: string;
  specialty: string;
  serviceArea: string;
  bio: string;
  isVerified: boolean;
  isTrustedBadge: boolean;
};

function IconHeart({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill={filled ? '#ef4444' : 'none'} stroke={filled ? '#ef4444' : 'currentColor'} strokeWidth="2">
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z" />
    </svg>
  );
}

function IconComment() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 21l1.9-4.9A8.4 8.4 0 0 1 4 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 8 8.4z" />
    </svg>
  );
}

function IconShare() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

function IconWhatsApp() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 1 1 12 20zm4.5-5.9c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.1-.2 0-.4.1-.5l.6-.7c.1-.2.1-.3 0-.5l-.7-1.7c-.1-.3-.3-.3-.5-.3h-.5c-.2 0-.5.1-.7.4-.3.3-.9 1-.9 2.3 0 1.3.9 2.6 1 2.8.1.2 1.7 2.7 4.2 3.7 2.1.8 2.5.7 3 .6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2z" />
    </svg>
  );
}

// بطاقة فيديو واحدة: تشتغل بس لما تكون هي الظاهرة على الشاشة
function VideoCard({
  video,
  liked,
  onToggleLike,
}: {
  video: FeedVideo;
  liked: boolean;
  onToggleLike: (id: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const el = videoRef.current;
          if (!el) return;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            el.play().catch(() => undefined);
          } else {
            el.pause();
          }
        });
      },
      { threshold: [0, 0.6, 1] },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const share = async () => {
    const url = `${window.location.origin}/artisan/${video.artisanId}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: video.fullName, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast('تم نسخ الرابط', 'info');
    } catch {
      toast('تعذر المشاركة', 'error');
    }
  };

  return (
    <section className="flex h-[100dvh] snap-start snap-always items-center justify-center">
      <div
        ref={cardRef}
        className="relative h-[88vh] w-[49.5vh] max-w-[92vw] overflow-hidden rounded-[20px] bg-black"
      >
        <video
          ref={videoRef}
          src={`${API_BASE}/artisans/videos/${video.id}/content`}
          className="h-full w-full object-cover"
          loop
          muted
          playsInline
          preload="metadata"
        />

        {/* تدرّجات خفيفة عشان الكتابة تبان */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/70 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/70 to-transparent" />

        {/* زر الرجوع */}
        <button
          onClick={() => router.push('/')}
          className="absolute right-3 top-3 rounded-full bg-white/20 px-3 py-1.5 text-xs text-white backdrop-blur"
        >
          ← الرئيسية
        </button>

        {/* فوق على اليسار: صورة الحرفي واسمه ومهنته، ثم الوصف، ثم زر الطلب */}
        <div className="absolute left-4 top-4 max-w-[70%] text-left">
          <div className="mr-auto flex w-fit items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/25 text-lg font-bold text-white ring-2 ring-white/70 backdrop-blur">
              {(video.fullName || '؟').charAt(0)}
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1 truncate font-bold text-white">
                {video.fullName}
                {video.isTrustedBadge && <span className="text-xs text-gold">موثوق</span>}
              </p>
              <p className="truncate text-xs text-white/80">
                {video.specialty} — {video.serviceArea}
              </p>
            </div>
          </div>

          {video.bio && <p className="mt-3 line-clamp-3 text-sm leading-6 text-white">{video.bio}</p>}

          <button
            onClick={() => router.push(`/artisan/${video.artisanId}`)}
            className="mt-3 rounded-2xl bg-gold px-5 py-2.5 text-sm font-bold text-primary"
          >
            اطلب الحرفي ده
          </button>
        </div>

        {/* أزرار عائمة على اليمين */}
        <div className="absolute bottom-6 right-3 flex flex-col items-center gap-3">
          <button
            onClick={() => onToggleLike(video.id)}
            aria-label="إعجاب"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur"
          >
            <span key={liked ? 'on' : 'off'} className={liked ? 'animate-heart' : ''}>
              <IconHeart filled={liked} />
            </span>
          </button>

          <button
            onClick={() => toast('التعليقات قريباً', 'info')}
            aria-label="تعليق"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur"
          >
            <IconComment />
          </button>

          <button
            onClick={share}
            aria-label="مشاركة"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur"
          >
            <IconShare />
          </button>

          {video.phone && (
            <a
              href={whatsappLink(video.phone)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="واتساب"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur"
            >
              <IconWhatsApp />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

export default function VideosPage() {
  const router = useRouter();
  const [videos, setVideos] = useState<FeedVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [isArtisan, setIsArtisan] = useState(false);
  const toast = useToast();
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setLiked(JSON.parse(localStorage.getItem(LIKES_KEY) || '{}'));
    } catch {
      setLiked({});
    }
    const stored = localStorage.getItem('user');
    if (stored) {
      try {
        setIsArtisan(JSON.parse(stored).role === 'ARTISAN');
      } catch {
        setIsArtisan(false);
      }
    }
  }, []);

  const load = useCallback(async (pageNum: number, append: boolean) => {
    setLoading(true);
    try {
      const { data } = await api.get('/artisans/videos', {
        params: { page: String(pageNum), limit: String(PAGE_SIZE) },
      });
      setVideos((prev) => (append ? [...prev, ...data.videos] : data.videos));
      setPage(data.page ?? pageNum);
      setHasMore(Boolean(data.hasMore));
    } catch {
      if (!append) setVideos([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1, false);
  }, [load]);

  // تحميل المزيد تلقائياً عند الوصول لآخر فيديو
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) load(page + 1, true);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, page, load]);

  const toggleLike = (id: string) => {
    setLiked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      localStorage.setItem(LIKES_KEY, JSON.stringify(next));
      return next;
    });
    if (!liked[id]) toast('تمت الإضافة للمفضلة');
  };

  return (
    <main className="fixed inset-0 bg-[#0A0A0A]">
      <div className="h-full snap-y snap-mandatory overflow-y-scroll">
        {loading && videos.length === 0 && (
          <div className="flex h-[100dvh] snap-start items-center justify-center">
            {/* شكل التحميل: مستطيل رمادي بحجم 9:16 يلمع */}
            <div
              className="skeleton h-[88vh] w-[49.5vh] max-w-[92vw] rounded-[20px]"
              style={{ background: '#2a2a2a' }}
            />
          </div>
        )}

        {videos.map((video) => (
          <VideoCard
            key={video.id}
            video={video}
            liked={Boolean(liked[video.id])}
            onToggleLike={toggleLike}
          />
        ))}

        {!loading && videos.length === 0 && (
          <div className="flex h-[100dvh] items-center justify-center px-4">
            <EmptyState
              variant="dark"
              icon={
                <svg viewBox="0 0 24 24" className="h-16 w-16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="5" width="13" height="14" rx="2" />
                  <path d="M16 10l5-3v10l-5-3z" />
                </svg>
              }
              title="لسه ما في فيديوهات هنا"
              actionLabel="ارفع أول فيديو"
              onAction={() => router.push('/videos/upload')}
            />
          </div>
        )}

        {hasMore && <div ref={sentinelRef} className="h-24" />}
      </div>

      {/* زر عائم + يفتح صفحة الرفع (للحرفي فقط) */}
      {isArtisan && (
        <button
          onClick={() => router.push('/videos/upload')}
          aria-label="ارفع فيديو"
          className="fixed bottom-6 left-1/2 z-40 flex h-14 w-14 -translate-x-1/2 items-center justify-center rounded-full bg-primary text-3xl leading-none text-white shadow-lg"
        >
          +
        </button>
      )}
    </main>
  );
}
