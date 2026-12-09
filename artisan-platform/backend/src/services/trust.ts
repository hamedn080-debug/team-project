import { prisma } from '../utils/prisma';

// المعادلة الرياضية لدرجة الثقة (على مقياس 0-100) مع أوزان معلنة في خطة البحث.
const WEIGHTS = {
  completionRate: 0.3,
  averageRating: 0.25,
  verification: 0.15,
  tenure: 0.1,
  response: 0.1,
  repeatHires: 0.1,
};

export const TRUSTED_BADGE_THRESHOLD = 80;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function monthsBetween(from: Date, to: Date) {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
}

export type TrustComponents = {
  completionRate: number;
  averageRating: number;
  verification: number;
  tenure: number;
  response: number;
  repeatHires: number;
  trustScore: number;
  isTrustedBadge: boolean;
};

// حساب درجة الثقة لحرفي واحد من بياناته الفعلية داخل المنصة.
export async function computeTrustComponents(profileId: string): Promise<TrustComponents | null> {
  const profile = await prisma.artisanProfile.findUnique({
    where: { id: profileId },
    select: { id: true, userId: true, isVerified: true, user: { select: { createdAt: true } } },
  });
  if (!profile) return null;

  const [assigned, reviews, offers, completed] = await Promise.all([
    // الطلبات الملغاة لعدم الاتفاق على السعر لا تُحسب على الحرفي.
    prisma.serviceRequest.findMany({
      where: { artisanId: profileId, NOT: { cancelKind: 'PRICE_DISAGREEMENT' } },
      select: { status: true, clientId: true },
    }),
    prisma.review.aggregate({
      where: { targetId: profile.userId },
      _avg: { stars: true },
      _count: { _all: true },
    }),
    prisma.requestOffer.findMany({
      where: { artisanId: profileId },
      select: { status: true },
    }),
    prisma.serviceRequest.findMany({
      where: { artisanId: profileId, status: 'COMPLETED' },
      select: { clientId: true },
    }),
  ]);

  // CR: نسبة المهام المكتملة إلى إجمالي الطلبات التي أُسندت للحرفي.
  const completionRate = assigned.length === 0
    ? 0
    : completed.length / assigned.length;

  // AR: متوسط تقييمات العملاء (من 5) مُطبَّعاً بقسمته على 5.
  const averageRating = (reviews._avg.stars ?? 0) / 5;

  // VF: عامل التحقق (1 موثق، 0 غير موثق).
  const verification = profile.isVerified ? 1 : 0;

  // TF: عامل الأقدمية، يرتفع حتى يبلغ سنة كاملة من النشاط.
  const tenure = clamp01(monthsBetween(profile.user.createdAt, new Date()) / 12);

  // RR: نسبة العروض التي ردّ عليها الحرفي (قبول أو رفض) من إجمالي العروض الواردة.
  const responded = offers.filter((offer) => offer.status === 'ACCEPTED' || offer.status === 'DECLINED').length;
  const response = offers.length === 0 ? 0 : responded / offers.length;

  // RHR: نسبة العملاء الذين أعادوا التعامل مع نفس الحرفي أكثر من مرة.
  const perClient = new Map<string, number>();
  for (const item of completed) {
    perClient.set(item.clientId, (perClient.get(item.clientId) ?? 0) + 1);
  }
  const repeatClients = [...perClient.values()].filter((count) => count > 1).length;
  const repeatHires = perClient.size === 0 ? 0 : repeatClients / perClient.size;

  const trustScore = Math.round(
    100 *
      (WEIGHTS.completionRate * completionRate +
        WEIGHTS.averageRating * averageRating +
        WEIGHTS.verification * verification +
        WEIGHTS.tenure * tenure +
        WEIGHTS.response * response +
        WEIGHTS.repeatHires * repeatHires) *
      100
  ) / 100;

  return {
    completionRate: Math.round(completionRate * 1000) / 1000,
    averageRating: Math.round((reviews._avg.stars ?? 0) * 100) / 100,
    verification,
    tenure: Math.round(tenure * 1000) / 1000,
    response: Math.round(response * 1000) / 1000,
    repeatHires: Math.round(repeatHires * 1000) / 1000,
    trustScore,
    isTrustedBadge: trustScore >= TRUSTED_BADGE_THRESHOLD,
  };
}

// إعادة احتساب درجة الثقة وحفظها في الملف الشخصي.
export async function recomputeTrust(profileId: string) {
  const components = await computeTrustComponents(profileId);
  if (!components) return null;

  await prisma.artisanProfile.update({
    where: { id: profileId },
    data: {
      trustScore: components.trustScore,
      isTrustedBadge: components.isTrustedBadge,
      completionRate: components.completionRate,
      averageRating: components.averageRating,
      responseRate: components.response,
      repeatHireRate: components.repeatHires,
      tenureFactor: components.tenure,
    },
  });

  return components;
}

// إعادة الاحتساب لأصحاب العلاقة في طلب بعد اكتماله أو تقييمه.
export async function recomputeTrustForRequest(requestId: string) {
  const request = await prisma.serviceRequest.findUnique({
    where: { id: requestId },
    select: { artisanId: true },
  });
  if (!request?.artisanId) return;
  await recomputeTrust(request.artisanId);
}
