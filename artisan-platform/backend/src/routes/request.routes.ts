import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireRole, AuthRequest } from '../middlewares/auth';
import { offerNextWave } from '../services/matching';
import { getNegotiation, PriceError, proposePrice, respondToPrice } from '../services/pricing';
import {
  acknowledgeSettlement,
  chooseSettlement,
  confirmPayment,
  getSettlement,
  releaseGuarantee,
  SettlementError,
} from '../services/settlement';
import { listMessages, systemMessage } from '../services/chat';
import { getRequestReviews, submitReview } from '../services/reviews';
import { getRequestDispute, openDispute } from '../services/disputes';
import { recomputeTrust } from '../services/trust';
import { notify } from '../services/notifications';
import { AccessError } from '../utils/access';

const router = Router();

router.post('/', authenticate, requireRole('CLIENT'), async (req: AuthRequest, res: Response) => {
  try {
    const { serviceType, description, locationLat, locationLng, budget, preferredAt } = req.body;
    if (!req.userId) return res.status(401).json({ error: 'غير مصرح' });
    if (!serviceType || !String(description || '').trim()) {
      return res.status(400).json({ error: 'نوع الخدمة والوصف مطلوبان' });
    }
    if (locationLat === undefined || locationLng === undefined) {
      return res.status(400).json({ error: 'حدد موقع الطلب' });
    }

    const parsedBudget =
      budget === '' || budget === undefined || budget === null ? null : Number(budget);
    if (parsedBudget !== null && Number.isNaN(parsedBudget)) {
      return res.status(400).json({ error: 'الميزانية غير صالحة' });
    }

    const request = await prisma.serviceRequest.create({
      data: {
        clientId: req.userId,
        serviceType: String(serviceType),
        description: String(description).trim(),
        locationLat: Number(locationLat),
        locationLng: Number(locationLng),
        budget: parsedBudget,
        preferredAt: preferredAt ? new Date(preferredAt) : null,
        status: 'SEARCHING',
      },
    });

    await offerNextWave(request.id, req.app.get('io'));
    const fresh = await prisma.serviceRequest.findUnique({
      where: { id: request.id },
      include: { offers: true },
    });

    res.status(201).json({
      message: 'تم إنشاء الطلب وبدأت المطابقة',
      request: fresh,
      matchedArtisans: fresh?.offers.length ?? 0,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: 'خطأ في إنشاء الطلب', details: err.message });
  }
});

router.get('/incoming', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });

    const offers = await prisma.requestOffer.findMany({
      where: { artisanId: profile.id, status: 'OFFERED', expiresAt: { gt: new Date() } },
      include: { request: true },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      offers: offers.map((offer) => ({
        requestId: offer.requestId,
        serviceType: offer.request.serviceType,
        description: offer.request.description,
        locationLat: offer.request.locationLat,
        locationLng: offer.request.locationLng,
        budget: offer.request.budget,
        expiresAt: offer.expiresAt,
        wave: offer.wave,
        urgent: offer.request.urgent,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب العروض', details: err.message });
  }
});

router.get('/:id', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const request = await prisma.serviceRequest.findUnique({
      where: { id },
      include: {
        offers: { select: { artisanId: true, status: true, expiresAt: true, wave: true } },
        artisan: {
          select: {
            id: true,
            specialty: true,
            isVerified: true,
            trustScore: true,
            isTrustedBadge: true,
            user: { select: { fullName: true } },
          },
        },
      },
    });
    if (!request) return res.status(404).json({ error: 'الطلب غير موجود' });

    const profile =
      req.role === 'ARTISAN'
        ? await prisma.artisanProfile.findUnique({ where: { userId: req.userId } })
        : null;
    const allowed =
      request.clientId === req.userId ||
      request.artisanId === profile?.id ||
      request.offers.some((offer) => offer.artisanId === profile?.id) ||
      req.role === 'ADMIN';
    if (!allowed) return res.status(403).json({ error: 'ليست لديك صلاحية لرؤية هذا الطلب' });

    const active = request.offers
      .filter((offer) => offer.status === 'OFFERED' && offer.expiresAt.getTime() > Date.now())
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())[0];

    res.json({
      request: {
        id: request.id,
        serviceType: request.serviceType,
        description: request.description,
        status: request.status,
        urgent: request.urgent,
        wave: request.wave,
        budget: request.budget,
        agreedPrice: request.agreedPrice,
        priceLockedAt: request.priceLockedAt,
        settlementMethod: request.settlementMethod,
        paymentStatus: request.paymentStatus,
        guaranteeReleaseAt: request.guaranteeReleaseAt,
        preferredAt: request.preferredAt,
        createdAt: request.createdAt,
        offeredCount: request.offers.filter((offer) => offer.status === 'OFFERED').length,
        expiresAt: active?.expiresAt ?? null,
        artisan:
          request.status === 'MATCHED' || request.status === 'COMPLETED' ? request.artisan : null,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الطلب', details: err.message });
  }
});

router.post('/:id/accept', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const profile = await prisma.artisanProfile.findUnique({
      where: { userId: req.userId },
      include: { user: { select: { fullName: true } } },
    });
    if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });

    const offer = await prisma.requestOffer.findUnique({
      where: { requestId_artisanId: { requestId, artisanId: profile.id } },
    });
    if (!offer || offer.status !== 'OFFERED' || offer.expiresAt < new Date()) {
      return res.status(400).json({ error: 'هذا العرض غير متاح أو انتهت مدته' });
    }

    const updated = await prisma.serviceRequest.updateMany({
      where: { id: requestId, status: { in: ['SEARCHING', 'URGENT'] } },
      data: { status: 'MATCHED', artisanId: profile.id, matchedAt: new Date() },
    });
    if (updated.count === 0) {
      return res.status(409).json({ error: 'تم إسناد الطلب لحرفي آخر' });
    }

    await prisma.requestOffer.update({
      where: { id: offer.id },
      data: { status: 'ACCEPTED' },
    });
    const others = await prisma.requestOffer.findMany({
      where: { requestId, status: 'OFFERED', id: { not: offer.id } },
      include: { artisan: { select: { userId: true } } },
    });
    await prisma.requestOffer.updateMany({
      where: { requestId, status: 'OFFERED' },
      data: { status: 'EXPIRED' },
    });

    const io = req.app.get('io');
    io?.to(`request_${requestId}`).emit('request_matched', {
      requestId,
      artisanName: profile.user.fullName,
    });
    for (const other of others) {
      io?.to(`artisan_${other.artisan.userId}`).emit('offer_expired', { requestId });
    }

    const matched = await prisma.serviceRequest.findUnique({ where: { id: requestId } });
    if (matched) {
      await notify(matched.clientId, 'تم قبول طلبك', `قبل ${profile.user.fullName} طلبك. افتح المحادثة للاتفاق على السعر`, requestId);
    }
    await recomputeTrust(profile.id);

    res.json({ message: 'تم قبول الطلب', requestId });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: 'خطأ في قبول الطلب', details: err.message });
  }
});

function priceMessage(kind: 'propose' | 'accept' | 'reject', state: Awaited<ReturnType<typeof getNegotiation>>) {
  const pending = [...state.proposals].reverse().find((item) => item.status === 'PENDING');
  const accepted = [...state.proposals].reverse().find((item) => item.status === 'ACCEPTED');
  const rejected = [...state.proposals].reverse().find((item) => item.status === 'REJECTED');
  const money = (value: number) => `${value.toLocaleString('ar-SD')} جنيه`;
  if (kind === 'propose' && pending) {
    return `${pending.proposerName} اقترح ${money(pending.amount)}${pending.note ? ` — ${pending.note}` : ''}`;
  }
  if (kind === 'accept' && accepted) return `تم تثبيت السعر على ${money(accepted.amount)}`;
  if (kind === 'reject' && rejected) return `رُفض عرض ${money(rejected.amount)}. يمكن تقديم عرض جديد`;
  return 'تحدّث عرض السعر';
}

async function emitPrice(req: AuthRequest, requestId: string, state: Awaited<ReturnType<typeof getNegotiation>>, text: string) {
  const io = req.app.get('io');
  io?.to(`chat_${requestId}`).emit('price_update', state);
  await systemMessage(io, requestId, text);
}

router.get('/:id/price', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const state = await getNegotiation(String(req.params.id), req.userId!);
    res.json(state);
  } catch (err: any) {
    if (err instanceof PriceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب المفاوضة', details: err.message });
  }
});

router.post('/:id/price', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await proposePrice(requestId, req.userId!, Number(req.body?.amount), String(req.body?.note || ''));
    await emitPrice(req, requestId, state, priceMessage('propose', state));
    res.status(201).json({ message: 'تم إرسال عرض السعر', negotiation: state });
  } catch (err: any) {
    if (err instanceof PriceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر إرسال عرض السعر', details: err.message });
  }
});

router.post('/:id/price/:proposalId/accept', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await respondToPrice(requestId, String(req.params.proposalId), req.userId!, true);
    await emitPrice(req, requestId, state, priceMessage('accept', state));
    res.json({ message: 'تم تثبيت السعر', negotiation: state });
  } catch (err: any) {
    if (err instanceof PriceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر تثبيت السعر', details: err.message });
  }
});

router.post('/:id/price/:proposalId/reject', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await respondToPrice(requestId, String(req.params.proposalId), req.userId!, false);
    await emitPrice(req, requestId, state, priceMessage('reject', state));
    res.json({ message: 'تم رفض عرض السعر', negotiation: state });
  } catch (err: any) {
    if (err instanceof PriceError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر رفض عرض السعر', details: err.message });
  }
});

async function emitSettlement(req: AuthRequest, requestId: string, state: Awaited<ReturnType<typeof getSettlement>>, text: string) {
  const io = req.app.get('io');
  io?.to(`chat_${requestId}`).emit('settlement_update', state);
  io?.to(`request_${requestId}`).emit('request_update', { requestId, paymentStatus: state.paymentStatus });
  await systemMessage(io, requestId, text);
}

router.get('/:id/settlement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getSettlement(String(req.params.id), req.userId!));
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب التسوية', details: err.message });
  }
});

router.post('/:id/settlement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await chooseSettlement(requestId, req.userId!, String(req.body?.method || ''));
    await emitSettlement(req, requestId, state, `اختار العميل التسوية عبر ${state.methodLabel}`);
    res.status(201).json({ message: 'تم اختيار طريقة التسوية', settlement: state });
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر حفظ طريقة التسوية', details: err.message });
  }
});

router.post('/:id/settlement/acknowledge', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await acknowledgeSettlement(requestId, req.userId!);
    const text =
      state.paymentStatus === 'HELD'
        ? 'أقر الطرفان بالاتفاق. المبلغ محجوز كضمان لمدة 72 ساعة'
        : state.paymentStatus === 'ACKNOWLEDGED'
          ? 'أقر الطرفان بالاتفاق'
          : 'تم تسجيل إقرار أحد الطرفين';
    await emitSettlement(req, requestId, state, text);
    res.json({ message: 'تم حفظ الإقرار', settlement: state });
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر حفظ الإقرار', details: err.message });
  }
});

router.post('/:id/settlement/pay', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await confirmPayment(requestId, req.userId!, String(req.body?.reference || ''));
    await emitSettlement(req, requestId, state, 'تم تأكيد الدفع واكتملت الخدمة');
    res.json({ message: 'تم تأكيد الدفع', settlement: state });
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر تأكيد الدفع', details: err.message });
  }
});

router.post('/:id/settlement/release', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await releaseGuarantee(requestId, req.userId!);
    await emitSettlement(req, requestId, state, 'حرر العميل الضمان للحرفي واكتملت الخدمة');
    res.json({ message: 'تم تحرير الضمان', settlement: state });
  } catch (err: any) {
    if (err instanceof SettlementError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر تحرير الضمان', details: err.message });
  }
});

router.post('/:id/decline', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });

    const offer = await prisma.requestOffer.findUnique({
      where: { requestId_artisanId: { requestId, artisanId: profile.id } },
    });
    if (!offer || offer.status !== 'OFFERED') {
      return res.status(400).json({ error: 'لا يوجد عرض مفتوح لهذا الطلب' });
    }

    await prisma.requestOffer.update({
      where: { id: offer.id },
      data: { status: 'DECLINED' },
    });

    const stillOpen = await prisma.requestOffer.count({
      where: { requestId, status: 'OFFERED', expiresAt: { gt: new Date() } },
    });
    if (stillOpen === 0) {
      await offerNextWave(requestId, req.app.get('io'));
    }

    await recomputeTrust(profile.id);
    res.json({ message: 'تم رفض الطلب' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر رفض الطلب', details: err.message });
  }
});

// سجل المحادثة الكامل للطلب (يُستخدم كدليل في النزاعات).
router.get('/:id/messages', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json({ messages: await listMessages(String(req.params.id), req.userId!) });
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب المحادثة', details: err.message });
  }
});

// التقييم الثنائي داخل الطلب.
router.get('/:id/reviews', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getRequestReviews(String(req.params.id), req.userId!));
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب التقييمات', details: err.message });
  }
});

router.post('/:id/reviews', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const state = await submitReview(
      String(req.params.id),
      req.userId!,
      Number(req.body?.stars),
      String(req.body?.comment || '')
    );
    res.status(201).json({ message: 'تم حفظ التقييم', ...state });
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر حفظ التقييم', details: err.message });
  }
});

// النزاعات والوساطة.
router.get('/:id/disputes', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getRequestDispute(String(req.params.id), req.userId!));
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر جلب النزاع', details: err.message });
  }
});

router.post('/:id/disputes', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const result = await openDispute(
      req.app.get('io'),
      String(req.params.id),
      req.userId!,
      String(req.body?.reason || '')
    );
    res.status(201).json({ message: 'تم فتح النزاع وسيتواصل فريق المنصة خلال 24 ساعة', ...result });
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر فتح النزاع', details: err.message });
  }
});

export default router;
