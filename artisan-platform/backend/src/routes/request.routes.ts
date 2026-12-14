import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireRole, AuthRequest } from '../middlewares/auth';
import { offerNextWave } from '../services/matching';
import {
  cancelForPriceDisagreement,
  getNegotiation,
  PriceError,
  proposePrice,
  respondToPrice,
} from '../services/pricing';
import {
  acknowledgeSettlement,
  chooseSettlement,
  claimPayment,
  confirmReceipt,
  getReceipt,
  getSettlement,
  SettlementError,
  SettlementState,
} from '../services/settlement';
import { uploadPhoto, uploadReceipt } from '../utils/upload';
import { createSignedPhotoUrl, uploadRequestPhotoObject } from '../utils/storage';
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
      include: { request: { include: { client: { select: { identityStatus: true } } } } },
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
        clientVerified: offer.request.client.identityStatus === 'VERIFIED',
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
        cancelKind: request.cancelKind,
        cancelReason: request.cancelReason,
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

const MAX_REQUEST_PHOTOS = 4;

// العميل يرفع صور المشكلة لطلبه (حتى 4 صور) طالما الطلب ما اتقفل.
router.post(
  '/:id/photos',
  authenticate,
  requireRole('CLIENT'),
  (req, res, next) => {
    uploadPhoto.array('photos', MAX_REQUEST_PHOTOS)(req, res, (err: any) => {
      if (err) {
        const msg =
          err.code === 'LIMIT_FILE_SIZE'
            ? 'حجم الصورة كبير، الحد 2 ميجابايت'
            : err.code === 'LIMIT_UNEXPECTED_FILE'
              ? `الحد الأقصى ${MAX_REQUEST_PHOTOS} صور`
              : err.message || 'تعذر رفع الصور';
        return res.status(400).json({ error: msg });
      }
      next();
    });
  },
  async (req: AuthRequest, res: Response) => {
    try {
      const id = String(req.params.id);
      const files = (req.files as Express.Multer.File[]) || [];
      if (!files.length) return res.status(400).json({ error: 'اختر صورة للرفع' });

      const request = await prisma.serviceRequest.findUnique({
        where: { id },
        include: { _count: { select: { photos: true } } },
      });
      if (!request || request.clientId !== req.userId) return res.status(404).json({ error: 'الطلب غير موجود' });
      if (!['SEARCHING', 'URGENT', 'MATCHED'].includes(request.status)) {
        return res.status(400).json({ error: 'ما بتقدر تضيف صور لطلب منتهي' });
      }
      if (request._count.photos + files.length > MAX_REQUEST_PHOTOS) {
        return res.status(400).json({ error: `الحد الأقصى ${MAX_REQUEST_PHOTOS} صور للطلب` });
      }

      for (const file of files) {
        const storagePath = await uploadRequestPhotoObject(file.buffer, file.mimetype, id);
        await prisma.requestPhoto.create({ data: { requestId: id, storagePath } });
      }
      res.status(201).json({ message: 'تم رفع الصور', count: files.length });
    } catch (err: any) {
      res.status(500).json({ error: 'تعذر حفظ الصور', details: String(err?.message || err).slice(0, 200) });
    }
  }
);

// صور المشكلة: للعميل صاحب الطلب، والحرفي بعد ما يقبل الطلب، والإدارة.
router.get('/:id/photos', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const request = await prisma.serviceRequest.findUnique({
      where: { id },
      include: { photos: { orderBy: { createdAt: 'asc' } } },
    });
    if (!request) return res.status(404).json({ error: 'الطلب غير موجود' });

    const profile =
      req.role === 'ARTISAN' ? await prisma.artisanProfile.findUnique({ where: { userId: req.userId } }) : null;
    const allowed =
      request.clientId === req.userId ||
      (profile && request.artisanId === profile.id) ||
      req.role === 'ADMIN';
    if (!allowed) return res.status(403).json({ error: 'الصور بتظهر للحرفي بعد قبول الطلب' });

    const photos = await Promise.all(
      request.photos.map(async (photo) => ({
        id: photo.id,
        url: await createSignedPhotoUrl(photo.storagePath).catch(() => ''),
      }))
    );
    res.json({ photos: photos.filter((photo) => photo.url) });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الصور', details: err.message });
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

// يحوّل أخطاء الخدمات إلى ردود HTTP برسالة عربية واضحة.
function sendError(res: Response, err: any, fallback: string) {
  if (err instanceof SettlementError || err instanceof AccessError || err instanceof PriceError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  return res.status(500).json({ error: fallback, details: err?.message });
}

async function emitSettlement(req: AuthRequest, requestId: string, state: SettlementState, text: string) {
  const io = req.app.get('io');
  io?.to(`chat_${requestId}`).emit('settlement_update', state);
  io?.to(`request_${requestId}`).emit('request_update', {
    requestId,
    paymentStatus: state.paymentStatus,
    status: state.requestStatus,
  });
  await systemMessage(io, requestId, text);
}

// إلغاء الطلب عند عدم الاتفاق على السعر (لأي من الطرفين، قبل تثبيت السعر).
router.post('/:id/cancel', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const result = await cancelForPriceDisagreement(requestId, req.userId!, String(req.body?.reason || ''));
    const io = req.app.get('io');
    const text = `ألغى ${result.cancellerName} الطلب لعدم الاتفاق على السعر${result.reason ? ` — ${result.reason}` : ''}`;
    await systemMessage(io, requestId, text);
    io?.to(`chat_${requestId}`).emit('price_update', result.state);
    io?.to(`chat_${requestId}`).emit('request_update', { requestId, status: 'CANCELLED' });
    io?.to(`request_${requestId}`).emit('request_update', { requestId, status: 'CANCELLED' });
    if (result.otherPartyId) {
      await notify(result.otherPartyId, 'أُلغي الطلب', text, requestId);
    }
    res.json({ message: 'تم إلغاء الطلب', negotiation: result.state });
  } catch (err: any) {
    sendError(res, err, 'تعذر إلغاء الطلب');
  }
});

router.get('/:id/settlement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getSettlement(String(req.params.id), req.userId!));
  } catch (err: any) {
    sendError(res, err, 'تعذر جلب التسوية');
  }
});

router.post('/:id/settlement', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await chooseSettlement(requestId, req.userId!, String(req.body?.method || ''));
    await emitSettlement(req, requestId, state, `اختار العميل الدفع عبر ${state.methodLabel}`);
    res.status(201).json({ message: 'تم اختيار طريقة الدفع', settlement: state });
  } catch (err: any) {
    sendError(res, err, 'تعذر حفظ طريقة الدفع');
  }
});

router.post('/:id/settlement/acknowledge', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await acknowledgeSettlement(requestId, req.userId!);
    const text =
      state.paymentStatus === 'ACKNOWLEDGED'
        ? 'أقر الطرفان بالاتفاق. يدفع العميل للحرفي مباشرة بعد إتمام الخدمة ويوثّق الدفع هنا'
        : 'تم تسجيل إقرار أحد الطرفين';
    await emitSettlement(req, requestId, state, text);
    res.json({ message: 'تم حفظ الإقرار', settlement: state });
  } catch (err: any) {
    sendError(res, err, 'تعذر حفظ الإقرار');
  }
});

// العميل يوثّق الدفع: رقم العملية + صورة الإشعار (حقل الملف: receipt).
router.post(
  '/:id/settlement/pay',
  authenticate,
  (req, res, next) => {
    uploadReceipt.single('receipt')(req, res, (err: any) => {
      if (err) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'حجم الصورة أكبر من 3 ميجابايت' : err.message;
        return res.status(400).json({ error: message || 'تعذر رفع صورة الإشعار' });
      }
      next();
    });
  },
  async (req: AuthRequest, res: Response) => {
    try {
      const requestId = String(req.params.id);
      const state = await claimPayment(requestId, req.userId!, String(req.body?.reference || ''), req.file);
      await emitSettlement(
        req,
        requestId,
        state,
        `وثّق العميل الدفع${state.electronicRef ? ` (رقم العملية ${state.electronicRef})` : ''}. بانتظار تأكيد الحرفي للاستلام`
      );
      res.json({ message: 'تم توثيق الدفع، بانتظار تأكيد الحرفي', settlement: state });
    } catch (err: any) {
      sendError(res, err, 'تعذر توثيق الدفع');
    }
  }
);

// الحرفي يؤكد استلام المبلغ فيكتمل الطلب.
router.post('/:id/settlement/confirm-receipt', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await confirmReceipt(requestId, req.userId!);
    await emitSettlement(req, requestId, state, 'أكّد الحرفي استلام المبلغ واكتملت الخدمة');
    res.json({ message: 'تم تأكيد الاستلام', settlement: state });
  } catch (err: any) {
    sendError(res, err, 'تعذر تأكيد الاستلام');
  }
});

// الحرفي يبلغ بعدم استلام المبلغ، فيُفتح نزاع تلقائياً للإدارة.
router.post('/:id/settlement/not-received', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const requestId = String(req.params.id);
    const state = await getSettlement(requestId, req.userId!);
    const request = await prisma.serviceRequest.findUnique({
      where: { id: requestId },
      select: { artisan: { select: { userId: true } } },
    });
    if (request?.artisan?.userId !== req.userId) {
      return res.status(403).json({ error: 'الحرفي هو من يبلغ بعدم الاستلام' });
    }
    if (state.paymentStatus !== 'AWAITING_CONFIRMATION') {
      return res.status(400).json({ error: 'لا يوجد دفع بانتظار تأكيدك' });
    }
    const result = await openDispute(
      req.app.get('io'),
      requestId,
      req.userId!,
      String(req.body?.reason || ''),
      'PAYMENT_NOT_RECEIVED'
    );
    req.app.get('io')?.to(`chat_${requestId}`).emit('settlement_update', { requestId });
    res.status(201).json({ message: 'تم إبلاغ الإدارة وفتح نزاع، وسيُفصل فيه خلال 24 ساعة', ...result });
  } catch (err: any) {
    sendError(res, err, 'تعذر إرسال البلاغ');
  }
});

// صورة إشعار الدفع (للعميل والحرفي فقط).
router.get('/:id/settlement/receipt', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const receipt = await getReceipt(String(req.params.id), req.userId!);
    res.setHeader('Content-Type', receipt.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(receipt.content);
  } catch (err: any) {
    sendError(res, err, 'تعذر جلب صورة الإشعار');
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
      String(req.body?.reason || ''),
      String(req.body?.category || 'OTHER')
    );
    res.status(201).json({ message: 'تم فتح النزاع وسيتواصل فريق المنصة خلال 24 ساعة', ...result });
  } catch (err: any) {
    if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'تعذر فتح النزاع', details: err.message });
  }
});

export default router;
