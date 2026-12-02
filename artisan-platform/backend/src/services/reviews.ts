import { randomUUID } from 'crypto';
import { prisma } from '../utils/prisma';
import { AccessError, loadRequestForParty } from '../utils/access';
import { recomputeTrustForRequest } from './trust';
import { notify } from './notifications';

type ReviewWithPeople = {
  id: string;
  reviewerId: string;
  targetId: string;
  stars: number;
  comment: string;
  createdAt: Date;
  reviewer?: { id: string; fullName: string } | null;
  target?: { id: string; fullName: string } | null;
};

function present(review: ReviewWithPeople) {
  return {
    id: review.id,
    reviewerId: review.reviewerId,
    reviewerName: review.reviewer?.fullName ?? '',
    targetId: review.targetId,
    targetName: review.target?.fullName ?? '',
    stars: review.stars,
    comment: review.comment,
    createdAt: review.createdAt,
  };
}

// يعيد حالة التقييم داخل الطلب: تقييمي، وهل قيّم الطرف الآخر، وهل يمكنني التقييم الآن.
export async function getRequestReviews(requestId: string, userId: string) {
  const request = await loadRequestForParty(requestId, userId);
  const reviews = await prisma.review.findMany({
    where: { requestId },
    orderBy: { createdAt: 'asc' },
    include: {
      reviewer: { select: { id: true, fullName: true } },
      target: { select: { id: true, fullName: true } },
    },
  });

  const mine = reviews.find((review) => review.reviewerId === userId) ?? null;

  return {
    requestId,
    status: request.status,
    canReview: request.status === 'COMPLETED' && !mine,
    myReview: mine ? present(mine) : null,
    counterpartReviewed: reviews.some((review) => review.reviewerId !== userId),
    reviews: reviews.map(present),
  };
}

// إرسال تقييم ثنائي (العميل ← الحرفي أو الحرفي ← العميل) بعد اكتمال الخدمة.
export async function submitReview(
  requestId: string,
  userId: string,
  stars: number,
  comment: string
) {
  const request = await loadRequestForParty(requestId, userId);
  if (request.status !== 'COMPLETED') {
    throw new AccessError(400, 'التقييم يتاح بعد اكتمال الخدمة');
  }
  if (!request.artisan) {
    throw new AccessError(400, 'لا يوجد حرفي مقبول في هذا الطلب');
  }
  const rating = Math.round(Number(stars));
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new AccessError(400, 'التقييم من 1 إلى 5 نجوم');
  }

  const targetId = request.clientId === userId ? request.artisan.userId : request.clientId;
  const clean = String(comment || '').trim().slice(0, 300);

  try {
    await prisma.review.create({
      data: {
        id: randomUUID(),
        requestId,
        reviewerId: userId,
        targetId,
        stars: rating,
        comment: clean,
      },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') throw new AccessError(409, 'سبق أن قيّمت هذه الخدمة');
    throw err;
  }

  await recomputeTrustForRequest(requestId);
  await notify(targetId, 'تقييم جديد', `حصلت على تقييم ${rating} من 5 في خدمة «${request.serviceType}»`, requestId);

  return getRequestReviews(requestId, userId);
}

// تقييمات حرفي معيّن الظاهرة للعامة مع الملخص.
export async function listArtisanReviews(profileId: string) {
  const profile = await prisma.artisanProfile.findUnique({
    where: { id: profileId },
    select: { userId: true },
  });
  if (!profile) throw new AccessError(404, 'الحرفي غير موجود');

  const reviews = await prisma.review.findMany({
    where: { targetId: profile.userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      reviewer: { select: { id: true, fullName: true } },
      target: { select: { id: true, fullName: true } },
    },
  });

  const count = reviews.length;
  const average = count === 0 ? 0 : reviews.reduce((sum, review) => sum + review.stars, 0) / count;

  return {
    summary: { count, average: Math.round(average * 100) / 100 },
    reviews: reviews.map(present),
  };
}
