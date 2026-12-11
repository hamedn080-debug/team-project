import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireRole, AuthRequest } from '../middlewares/auth';
import { recomputeTrust } from '../services/trust';
import { decideDispute, getDisputeEvidence, listDisputes } from '../services/disputes';
import { getReceipt, SettlementError } from '../services/settlement';
import { getIdentityImage, listIdentityRequests, reviewIdentity } from '../services/verification';
import { AccessError } from '../utils/access';
import { createSignedVideoUrl } from '../utils/storage';
import { notify } from '../services/notifications';
import { artisanStats, Granularity, Metric, overviewStats, pendingStats, Range, seriesStats } from '../services/stats';

const router = Router();

// مؤشرات الأداء الرئيسية للمنصة (لوحة الإدارة).
router.get('/dashboard', authenticate, requireRole('ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    const [
      totalArtisans,
      verifiedArtisans,
      trustedArtisans,
      totalClients,
      totalRequests,
      matchedRequests,
      completedRequests,
      cancelledRequests,
      openDisputes,
      totalDisputes,
      pwaInstalls,
      reviewAgg,
      trustAgg,
      matched,
    ] = await Promise.all([
      prisma.artisanProfile.count(),
      prisma.artisanProfile.count({ where: { isVerified: true } }),
      prisma.artisanProfile.count({ where: { isTrustedBadge: true } }),
      prisma.user.count({ where: { role: 'CLIENT' } }),
      prisma.serviceRequest.count(),
      prisma.serviceRequest.count({ where: { artisanId: { not: null } } }),
      prisma.serviceRequest.count({ where: { status: 'COMPLETED' } }),
      prisma.serviceRequest.count({ where: { status: 'CANCELLED' } }),
      prisma.dispute.count({ where: { status: 'OPEN' } }),
      prisma.dispute.count(),
      prisma.pwaInstall.count(),
      prisma.review.aggregate({ _avg: { stars: true }, _count: { _all: true } }),
      prisma.artisanProfile.aggregate({ _avg: { trustScore: true } }),
      prisma.serviceRequest.findMany({
        where: { matchedAt: { not: null } },
        select: { createdAt: true, matchedAt: true },
      }),
    ]);

    const matchSeconds = matched
      .map((item) => (item.matchedAt!.getTime() - item.createdAt.getTime()) / 1000)
      .filter((value) => value >= 0);
    const averageMatchSeconds =
      matchSeconds.length === 0
        ? 0
        : Math.round(matchSeconds.reduce((sum, value) => sum + value, 0) / matchSeconds.length);

    res.json({
      metrics: {
        totalArtisans,
        verifiedArtisans,
        trustedArtisans,
        totalClients,
        totalRequests,
        matchedRequests,
        completedRequests,
        cancelledRequests,
        openDisputes,
        totalDisputes,
        pwaInstalls,
        reviewCount: reviewAgg._count._all,
        averageReviewStars: Math.round((reviewAgg._avg.stars ?? 0) * 100) / 100,
        averageTrustScore: Math.round((trustAgg._avg.trustScore ?? 0) * 100) / 100,
        averageMatchSeconds,
        matchUnderFiveMinutesRate:
          matchSeconds.length === 0
            ? 0
            : Math.round((matchSeconds.filter((value) => value < 300).length / matchSeconds.length) * 100),
        noDisputeRate:
          completedRequests === 0
            ? 0
            : Math.round(((completedRequests - totalDisputes) / completedRequests) * 100),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب المؤشرات', details: err.message });
  }
});

// أحدث الطلبات لمتابعتها في لوحة الإدارة.
// سلسلة زمنية بالأيام (آخر 30) أو الأسابيع (آخر 12) أو الأشهر (آخر 12)، مع مقارنة الشهر الحالي بالماضي.
// metric: completed (الطلبات المنفّذة) | value (قيمة الشغل المنفّذ) | signups (تسجيلات جديدة، role: ALL|CLIENT|ARTISAN)
router.get('/stats/series', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  const g = String(req.query.granularity || 'month');
  const m = String(req.query.metric || 'completed');
  const granularity: Granularity = g === 'day' || g === 'week' ? g : 'month';
  const metric: Metric = m === 'value' || m === 'signups' ? m : 'completed';
  try {
    res.json(await seriesStats(metric, granularity, String(req.query.role || 'ALL')));
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الإحصائيات', details: err.message });
  }
});

// مسار الطلب، أسباب الإلغاء، الطلبات الما لقت حرفي، والطلبات حسب التخصص. range: this_month | last_month | 90d
router.get('/stats/overview', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  const r = String(req.query.range || 'this_month');
  const range: Range = r === 'last_month' || r === '90d' ? r : 'this_month';
  try {
    res.json(await overviewStats(range));
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الإحصائيات', details: err.message });
  }
});

router.get('/stats/pending', authenticate, requireRole('ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    res.json(await pendingStats());
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الشغل المعلّق', details: err.message });
  }
});

router.get('/stats/artisans', authenticate, requireRole('ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    res.json(await artisanStats());
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب ترتيب الحرفيين', details: err.message });
  }
});

router.get('/requests', authenticate, requireRole('ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    const requests = await prisma.serviceRequest.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        serviceType: true,
        status: true,
        urgent: true,
        wave: true,
        paymentStatus: true,
        agreedPrice: true,
        createdAt: true,
        matchedAt: true,
        client: { select: { fullName: true, phone: true } },
        artisan: { select: { user: { select: { fullName: true } }, trustScore: true } },
        _count: { select: { disputes: true, reviews: true } },
      },
    });
    res.json({ requests });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الطلبات', details: err.message });
  }
});

// فحص الفيديوهات القصيرة قبل نشرها.
router.get('/videos', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const status = String(req.query.status || 'PENDING');
    const videos = await prisma.portfolioVideo.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        mimeType: true,
        durationSeconds: true,
        status: true,
        reviewNote: true,
        createdAt: true,
        artisan: {
          select: { id: true, specialty: true, user: { select: { fullName: true, phone: true } } },
        },
      },
    });
    res.json({ videos });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديوهات', details: err.message });
  }
});

// بث محتوى فيديو للمعاينة في لوحة الإدارة (أي حالة، ليطّلع المشرف قبل التوثيق).
router.get('/videos/:id/content', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const video = await prisma.portfolioVideo.findUnique({
      where: { id: String(req.params.id) },
      select: { content: true, mimeType: true, storagePath: true },
    });
    if (!video) {
      return res.status(404).json({ error: 'الفيديو غير متاح' });
    }
    // الفيديوهات الجديدة على Supabase Storage: نوجّه لرابط موقّع مؤقت.
    if (video.storagePath) {
      const url = await createSignedVideoUrl(video.storagePath, 900);
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.redirect(302, url);
    }
    if (!video.content) {
      return res.status(404).json({ error: 'الفيديو غير متاح' });
    }
    res.setHeader('Content-Type', video.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(video.content));
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديو', details: err.message });
  }
});

router.post('/videos/:id/review', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const decision = req.body?.decision;
    if (decision !== 'VERIFIED' && decision !== 'REJECTED') {
      return res.status(400).json({ error: 'القرار يجب أن يكون توثيقاً أو رفضاً' });
    }
    const reviewNote = String(req.body?.reviewNote || '').trim().slice(0, 300);

    const video = await prisma.portfolioVideo.findUnique({
      where: { id },
      include: { artisan: { select: { user: { select: { id: true } } } } },
    });
    if (!video) return res.status(404).json({ error: 'الفيديو غير موجود' });

    await prisma.portfolioVideo.update({
      where: { id },
      data: { status: decision, reviewNote, reviewedAt: new Date() },
    });

    await notify(
      video.artisan.user.id,
      decision === 'VERIFIED' ? 'تم توثيق الفيديو' : 'رُفض الفيديو',
      decision === 'VERIFIED' ? 'ظهر فيديوك الموثق في ملفك العام' : reviewNote || 'لم يُعتمد الفيديو',
    );

    res.json({ message: decision === 'VERIFIED' ? 'تم توثيق الفيديو' : 'تم رفض الفيديو' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر حفظ القرار', details: err.message });
  }
});

// النزاعات المفتوحة والقرار فيها.
router.get('/disputes', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    res.json({ disputes: await listDisputes(String(req.query.status || 'OPEN')) });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب النزاعات', details: err.message });
  }
});

// أدلة النزاع: تفاصيل الاتفاق والدفع وسجل المحادثة.
router.get('/disputes/:id/evidence', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getDisputeEvidence(String(req.params.id)));
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب أدلة النزاع', details: err.message });
  }
});

// صورة إشعار الدفع لطلب ما (للإدارة).
router.get('/requests/:id/receipt', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const receipt = await getReceipt(String(req.params.id), null);
    res.setHeader('Content-Type', receipt.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(receipt.content);
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب صورة الإشعار', details: err.message });
  }
});

router.post('/disputes/:id/decide', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await decideDispute(
      req.app.get('io'),
      String(req.params.id),
      String(req.body?.decision || ''),
      String(req.body?.note || '')
    );
    res.json(result);
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر حفظ قرار النزاع', details: err.message });
  }
});

// طلبات توثيق الهوية (عملاء وحرفيون): القائمة والصور والقرار.
router.get('/verifications', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    res.json({ requests: await listIdentityRequests(String(req.query.status || 'PENDING')) });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب طلبات التوثيق', details: err.message });
  }
});

router.get('/verifications/:id/:kind', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    const image = await getIdentityImage(String(req.params.id), String(req.params.kind));
    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(image.content);
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب الصورة', details: err.message });
  }
});

router.post('/verifications/:id/review', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    res.json(await reviewIdentity(String(req.params.id), String(req.body?.decision || ''), String(req.body?.reviewNote || '')));
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر حفظ قرار التوثيق', details: err.message });
  }
});

export default router;
