'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import EmptyState from '@/components/EmptyState';
import styles from './page.module.css';

const SERVICES = ['كهربائي', 'سباك', 'نجار', 'نقاش', 'حداد', 'فني تكييف'];
const ICONS: Record<string, string> = {
  'كهربائي': '⚡',
  'سباك': '🚰',
  'نجار': '🪚',
  'نقاش': '🎨',
  'حداد': '🔧',
  'فني تكييف': '❄️',
};
const SERVICE_DETAILS: Record<string, string> = {
  'كهربائي': 'تمديدات وصيانة كهربائية',
  'سباك': 'حلول السباكة وتسربات المياه',
  'نجار': 'أعمال الأبواب والأثاث',
  'نقاش': 'دهانات وتشطيبات داخلية',
  'حداد': 'أبواب وهياكل معدنية',
  'فني تكييف': 'تركيب وصيانة المكيفات',
};

// قيم المناطق مطابقة لما هو مخزّن فعلاً (نستخدم جزءاً من الكلمة ليطابق التهجئتين)
const AREAS = [
  { label: 'أم درمان', value: 'درمان' },
  { label: 'بحري', value: 'بحري' },
  { label: 'الخرطوم', value: 'الخرطوم' },
];

// كم حرفي نحمّل في كل دفعة
const PAGE_SIZE = 12;

// رابط واتساب: رقم دولي (249...) بدون صفر أول + رسالة جاهزة مشفّرة
const WA_MESSAGE = 'السلام عليكم، لقيتك في تطبيق حرفيين، عايزك في شغل';
function whatsappLink(phone: string) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  let intl = digits.replace(/^0+/, '');
  if (!intl.startsWith('249')) intl = `249${intl}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(WA_MESSAGE)}`;
}

type Artisan = {
  id: string;
  fullName: string;
  phone: string;
  specialty: string;
  serviceArea: string;
  bio: string;
  trustScore: number;
  averageRating: number;
  isVerified: boolean;
  isTrustedBadge: boolean;
  availabilityStatus: boolean;
  photos: number;
  videos: number;
  completedJobs: number;
};

// نجوم التقييم 1-5 مبنية على متوسط التقييم الحقيقي
function Stars({ value }: { value: number }) {
  const rounded = Math.round(value);
  return (
    <span className={styles.starFilled}>
      {'★'.repeat(rounded)}
      <span className={styles.starEmpty}>{'★'.repeat(Math.max(0, 5 - rounded))}</span>
    </span>
  );
}

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [badgeOnly, setBadgeOnly] = useState(false);
  const [sort, setSort] = useState('trust');
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (stored) setUser(JSON.parse(stored));
  }, []);

  // تفعيل ظل الهيدر بعد تجاوز شريط الإعلان
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const load = useCallback(
    async (pageNum = 1, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const params: Record<string, string> = {
          sort,
          page: String(pageNum),
          limit: String(PAGE_SIZE),
        };
        if (appliedQ) params.q = appliedQ;
        if (specialty) params.specialty = specialty;
        if (serviceArea) params.serviceArea = serviceArea;
        if (verifiedOnly) params.verifiedOnly = 'true';
        if (badgeOnly) params.badgeOnly = 'true';
        const { data } = await api.get('/artisans', { params });
        setArtisans((prev) => (append ? [...prev, ...data.artisans] : data.artisans));
        setPage(data.page ?? pageNum);
        setTotal(data.total ?? data.artisans?.length ?? 0);
        setHasMore(Boolean(data.hasMore));
      } catch {
        if (!append) {
          setArtisans([]);
          setTotal(0);
        }
        setHasMore(false);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [appliedQ, specialty, serviceArea, verifiedOnly, badgeOnly, sort],
  );

  useEffect(() => {
    load(1, false);
  }, [load]);

  const search = () => {
    const next = q.trim();
    if (next === appliedQ) load(1, false);
    else setAppliedQ(next);
  };

  const startRequest = (service: string) => {
    if (!localStorage.getItem('token')) {
      router.push('/login');
      return;
    }
    router.push(`/request/${encodeURIComponent(service)}`);
  };

  return (
    <main className={`${styles.homePage} min-h-screen`}>
      <div className={styles.announcement}>
        🇸🇩 منصة سودانية تجمع الحرفيين بالعملاء في أم درمان والخرطوم وبحري
      </div>
      <header className={`${styles.header} ${scrolled ? styles.headerScrolled : ''}`}>
        <div className={styles.headerInner}>
          <a href="#home" className={styles.brand} aria-label="Artisan الرئيسية">
            <span className={styles.brandMark}>A</span>
            <span>
              <strong className={styles.brandName}>Artisan</strong>
              <span className={styles.brandCaption}>حرفيون بثقة وأمان</span>
            </span>
          </a>
          <nav className={styles.navigation} aria-label="التنقل الرئيسي">
            <a href="#home">الرئيسية</a>
            <a href="#services">الخدمات</a>
            <a href="#artisans">الحرفيون</a>
            <button onClick={() => router.push('/videos')}>الفيديوهات</button>
          </nav>
          <div className={styles.headerActions}>
            {user ? (
              <>
                <span className={styles.welcome}>مرحباً، {user.fullName}</span>
                {user.role === 'ARTISAN' && <span data-bell-slot className="inline-flex" />}
                <button
                  onClick={() => {
                    if (user.role === 'ADMIN') router.push('/admin');
                    else if (user.role === 'ARTISAN') router.push('/artisan-dashboard');
                    else router.push('/');
                  }}
                  className={styles.accountButton}
                >
                  حسابي
                </button>
                <button
                  onClick={() => {
                    localStorage.clear();
                    setUser(null);
                  }}
                  className={styles.logoutButton}
                >
                  خروج
                </button>
              </>
            ) : (
              <button onClick={() => router.push('/login')} className={styles.accountButton}>
                دخول / تسجيل
              </button>
            )}
          </div>
        </div>
      </header>

      <section className={styles.hero} id="home">
        <div className={styles.heroInner}>
          <div className={styles.heroArtwork} aria-hidden="true">
            <div className={styles.artworkCircle}>
              <span className={styles.artworkCenter}>🛠️</span>
            </div>
            <span className={`${styles.artworkFloat} ${styles.artworkTop}`}>⚡</span>
            <span className={`${styles.artworkFloat} ${styles.artworkLeft}`}>🪚</span>
            <span className={`${styles.artworkFloat} ${styles.artworkRight}`}>🔧</span>
            <span className={`${styles.artworkFloat} ${styles.artworkBottom}`}>🎨</span>
          </div>
          <div className={styles.heroCopy}>
            <span className={styles.locationPill}>🇸🇩 حرفيون سودانيون قريبون منك</span>
            <h2 className={styles.heroTitle}>
              اعثر على أفضل <span>حرفي لمشروعك</span>
            </h2>
            <p className={styles.heroDescription}>
              محترفون معتمدون بالقرب منك لجميع احتياجاتك، مع توثيق وتقييمات تساعدك تختار بثقة.
            </p>
            <div className={styles.searchBox}>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && search()}
                placeholder="ابحث باسم الحرفي أو المهنة أو المنطقة..."
                aria-label="ابحث عن حرفي أو خدمة"
                className={styles.searchInput}
              />
              <select
                value={serviceArea}
                onChange={(e) => setServiceArea(e.target.value)}
                aria-label="اختر المنطقة"
                className={styles.heroArea}
              >
                <option value="">كل المناطق</option>
                {AREAS.map((area) => (
                  <option key={area.value} value={area.value}>{area.label}</option>
                ))}
              </select>
              <button onClick={search} className={styles.searchButton}>
                <span aria-hidden="true">⌕</span> بحث
              </button>
            </div>
            <div className={styles.heroActions}>
              <a href="#artisans" className={styles.primaryLink}>استكشف الحرفيين</a>
              <a href="#services" className={styles.secondaryLink}>تصفح الخدمات</a>
            </div>
          </div>
        </div>
        <div className={styles.trustStrip}>
          <div><span>✓</span><strong>حرفيون موثّقون</strong><small>هوية ومعلومات واضحة</small></div>
          <div><span>★</span><strong>تقييمات حقيقية</strong><small>اختيار أسهل وأضمن</small></div>
          <div><span>⌖</span><strong>قريبون منك</strong><small>في مناطق الخرطوم</small></div>
        </div>
      </section>

      <section className={styles.servicesSection} id="services">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.sectionEyebrow}>خدمات موثوقة، على بُعد خطوة</span>
            <h2>اختر الخدمة المطلوبة</h2>
          </div>
          <p>خبرات محلية تساعدك تنجز شغلك بإتقان وراحة بال.</p>
        </div>
        <div className={styles.serviceGrid}>
          {SERVICES.map((service) => (
            <button key={service} onClick={() => startRequest(service)} className={styles.serviceCard}>
              <span className={styles.serviceIcon}>{ICONS[service]}</span>
              <span className={styles.serviceName}>{service}</span>
              <span className={styles.serviceDescription}>{SERVICE_DETAILS[service]}</span>
              <span className={styles.serviceLink}>اعثر على حرفي ←</span>
            </button>
          ))}
        </div>
      </section>

      <section className={styles.artisansSection} id="artisans">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.sectionEyebrow}>اختيروا بعناية من مجتمعنا</span>
            <h2>حرفيون مميزون</h2>
          </div>
          <span className={styles.resultCount}>
            {loading ? 'جاري التحميل...' : `معروض ${artisans.length} من ${total}`}
          </span>
        </div>

        <div className={styles.filters}>
          <select
            value={specialty}
            onChange={(e) => setSpecialty(e.target.value)}
            className={styles.filterControl}
          >
            <option value="">كل المهن</option>
            {SERVICES.map((service) => (
              <option key={service} value={service}>{service}</option>
            ))}
          </select>
          <select
            value={serviceArea}
            onChange={(e) => setServiceArea(e.target.value)}
            className={styles.filterControl}
          >
            <option value="">كل المناطق</option>
            {AREAS.map((area) => (
              <option key={area.value} value={area.value}>{area.label}</option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className={styles.filterControl}
          >
            <option value="trust">الأعلى ثقة</option>
            <option value="rating">الأعلى تقييماً</option>
            <option value="recent">الأحدث</option>
          </select>
          <label className={styles.filterCheck}>
            <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
            موثق فقط
          </label>
          <label className={styles.filterCheck}>
            <input type="checkbox" checked={badgeOnly} onChange={(e) => setBadgeOnly(e.target.checked)} />
            شارة موثوق فقط
          </label>
        </div>

        <div className={styles.artisanGrid}>
          {/* شكل التحميل: 6 كروت رمادية بتلمع (دائرة + خطوط) */}
          {loading && artisans.length === 0 &&
            Array.from({ length: 6 }).map((_, i) => (
              <div key={`sk-${i}`} className={styles.skeletonCard}>
                <div className={styles.skeletonAvatar} />
                <div className={styles.skeletonLines}>
                  <div /><div /><div />
                </div>
              </div>
            ))}

          {artisans.map((artisan, i) => (
            <div
              key={artisan.id}
              role="button"
              tabIndex={0}
              onClick={() => router.push(`/artisan/${artisan.id}`)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') router.push(`/artisan/${artisan.id}`);
              }}
              style={{ animationDelay: `${(i % PAGE_SIZE) * 0.05}s` }}
              className={styles.artisanCard}
            >
              <div className={styles.artisanCover}>
                <span>{ICONS[artisan.specialty] ?? '🛠️'}</span>
                <span className={styles.coverArea}>📍 {artisan.serviceArea}</span>
              </div>
              <div className={styles.artisanInfo}>
                <div className={styles.artisanNameRow}>
                  <div className={styles.artisanIdentity}>
                    <h3>{artisan.fullName}</h3>
                    <span className={styles.artisanSpecialty}>{artisan.specialty}</span>
                  </div>
                  {artisan.isTrustedBadge && (
                    <span className={styles.trustedBadge}>موثوق</span>
                  )}
                  {artisan.isVerified && !artisan.isTrustedBadge && (
                    <span className={styles.verifiedBadge}>موثق</span>
                  )}
                </div>
                {artisan.bio && <p className={styles.artisanBio}>{artisan.bio}</p>}
                <div className={styles.artisanMetrics}>
                  {artisan.averageRating > 0 ? (
                    <span className={styles.metric}>
                      <Stars value={artisan.averageRating} />
                      <span>{artisan.averageRating.toFixed(1)}</span>
                    </span>
                  ) : (
                    <span className={styles.metricMuted}>لا يوجد تقييم بعد</span>
                  )}
                  <span className={styles.metric}>✓ {artisan.completedJobs} طلب منجز</span>
                  <span className={styles.metric}>▧ {artisan.photos} صورة</span>
                  <span className={artisan.availabilityStatus ? styles.available : styles.metricMuted}>
                    {artisan.availabilityStatus ? 'متاح الآن' : 'غير متاح'}
                  </span>
                </div>
                <div className={styles.artisanActions}>
                  <span className={styles.trustScore}>درجة الثقة <strong>{Math.round(artisan.trustScore)}</strong></span>
                  {artisan.phone && (
                    <a
                      href={whatsappLink(artisan.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className={styles.whatsappButton}
                    >
                      تواصل عبر واتساب
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
          {!loading && artisans.length === 0 && (
            <div className={styles.emptySlot}>
              <EmptyState
                icon={
                  <svg viewBox="0 0 24 24" className="h-16 w-16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <circle cx="11" cy="11" r="7" />
                    <line x1="16.5" y1="16.5" x2="21" y2="21" />
                  </svg>
                }
                title="ما لقينا حرفي بالاسم ده"
                hint="جرب اسم تاني، او غير المنطقة، او شوف كل الحرفيين"
                actionLabel="عرض كل الحرفيين"
                onAction={() => {
                  const alreadyAll = !appliedQ && !specialty && !serviceArea && !verifiedOnly && !badgeOnly;
                  setQ('');
                  setAppliedQ('');
                  setSpecialty('');
                  setServiceArea('');
                  setVerifiedOnly(false);
                  setBadgeOnly(false);
                  if (alreadyAll) load(1, false);
                }}
              />
            </div>
          )}
          {hasMore && (
            <div className={styles.loadMore}>
              <button
                onClick={() => load(page + 1, true)}
                disabled={loadingMore}
              >
                {loadingMore ? 'جاري التحميل...' : 'عرض المزيد'}
              </button>
            </div>
          )}
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div>
            <h3>Artisan</h3>
            <p>
              منصة سودانية تربط أصحاب الحرف بالعملاء بثقة وأمان.
            </p>
          </div>
          <div>
            <h4>روابط</h4>
            <ul>
              <li>
                <button onClick={() => router.push('/')}>الرئيسية</button>
              </li>
              <li>
                <button onClick={() => router.push('/videos')}>الفيديوهات</button>
              </li>
              <li>
                <button onClick={() => router.push('/login')}>تسجيل الدخول</button>
              </li>
              <li>
                <button onClick={() => router.push('/artisan-dashboard')}>لوحة الحرفي</button>
              </li>
            </ul>
          </div>
          <div>
            <h4>تواصل</h4>
            <p>support@artisan.sd</p>
            <p>الخرطوم — السودان</p>
          </div>
        </div>
        <div className={styles.copyright}>
          © 2026 Artisan — جميع الحقوق محفوظة
        </div>
      </footer>
    </main>
  );
}
