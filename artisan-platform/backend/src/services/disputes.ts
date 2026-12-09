import { randomUUID } from 'crypto';
import { Server } from 'socket.io';
import { prisma } from '../utils/prisma';
import { AccessError, loadRequestForParty } from '../utils/access';
import { notify } from './notifications';
import { systemMessage } from './chat';
import { recomputeTrustForRequest } from './trust';

// المهلة المعلنة لحل النزاع من قِبل الإدارة.
export const DISPUTE_DEADLINE_MS = 24 * 60 * 60 * 1000;

// حالات الدفع التي تُجمَّد عند فتح نزاع، وتُستعاد إن رُفضت الشكوى.
const FREEZABLE = ['ACKNOWLEDGED', 'AWAITING_CONFIRMATION', 'PAID'];

export const DISPUTE_CATEGORIES: Record<string, string> = {
  PAYMENT_NOT_RECEIVED: 'الحرفي لم يستلم المبلغ',
  WORK_NOT_DONE: 'الشغل لم يُنفَّذ',
  WORK_QUALITY: 'مشكلة في جودة الشغل',
  OTHER: 'سبب آخر',
};

// قرارات الإدارة. المنصة لا تحتفظ بأي مبلغ، فالقرار يحدد حالة الطلب والدفع فقط.
export const DISPUTE_DECISIONS: Record<string, string> = {
  PAYMENT_CONFIRMED: 'ثبت الدفع للحرفي واكتملت الخدمة',
  PAYMENT_NOT_PROVEN: 'لم يثبت الدفع، وعلى العميل الدفع وتوثيقه من جديد',
  CANCEL_REQUEST: 'أُلغي الطلب بقرار الإدارة',
  REJECT: 'رُفضت الشكوى واستُعيدت حالة الطلب السابقة',
  // قرارات قديمة من نظام الضمان الملغى (للعرض فقط)
  REFUND: 'أُعيد المبلغ للعميل',
  RELEASE: 'حُرِّر المبلغ للحرفي',
};

export async function assertNoOpenDispute(requestId: string) {
  const open = await prisma.dispute.findFirst({
    where: { requestId, status: 'OPEN' },
  });
  if (open) {
    throw new AccessError(409, 'الطلب موقوف مؤقتاً بسبب نزاع مفتوح قيد مراجعة الإدارة');
  }
}

function present(dispute: any) {
  return {
    id: dispute.id,
    requestId: dispute.requestId,
    openerId: dispute.openerId,
    reason: dispute.reason,
    category: dispute.category,
    categoryLabel: DISPUTE_CATEGORIES[dispute.category] || dispute.category,
    status: dispute.status,
    decision: dispute.decision,
    decisionLabel: dispute.decision ? DISPUTE_DECISIONS[dispute.decision] || dispute.decision : '',
    decisionNote: dispute.decisionNote,
    previousPaymentStatus: dispute.previousPaymentStatus,
    openedAt: dispute.openedAt,
    deadlineAt: dispute.deadlineAt,
    resolvedAt: dispute.resolvedAt,
  };
}

export async function getRequestDispute(requestId: string, userId: string) {
  const request = await loadRequestForParty(requestId, userId);
  const dispute = await prisma.dispute.findFirst({
    where: { requestId },
    orderBy: { openedAt: 'desc' },
  });
  return {
    requestId,
    paymentStatus: request.paymentStatus,
    dispute: dispute ? present(dispute) : null,
  };
}

// فتح نزاع على طلب، مع تجميد التسوية حتى صدور قرار الإدارة.
export async function openDispute(
  io: Server | undefined,
  requestId: string,
  userId: string,
  reason: string,
  category = 'OTHER'
) {
  const request = await loadRequestForParty(requestId, userId);
  const clean = String(reason || '').trim();
  if (clean.length < 10) {
    throw new AccessError(400, 'اشرح سبب النزاع بعشرة أحرف على الأقل');
  }
  if (!(category in DISPUTE_CATEGORIES)) {
    throw new AccessError(400, 'نوع المشكلة غير معروف');
  }
  if (request.status === 'CANCELLED' || request.agreedPrice === null) {
    throw new AccessError(400, 'النزاع متاح بعد تثبيت السعر وقبل إلغاء الطلب');
  }
  const existing = await prisma.dispute.findFirst({ where: { requestId, status: 'OPEN' } });
  if (existing) throw new AccessError(409, 'يوجد نزاع مفتوح على هذا الطلب بالفعل');

  const freeze = FREEZABLE.includes(request.paymentStatus);

  const dispute = await prisma.dispute.create({
    data: {
      id: randomUUID(),
      requestId,
      openerId: userId,
      reason: clean.slice(0, 500),
      category,
      status: 'OPEN',
      previousPaymentStatus: request.paymentStatus,
      deadlineAt: new Date(Date.now() + DISPUTE_DEADLINE_MS),
    },
  });

  if (freeze) {
    await prisma.serviceRequest.update({
      where: { id: requestId },
      data: { paymentStatus: 'DISPUTED' },
    });
  }

  await systemMessage(io, requestId, 'تم فتح نزاع على الطلب. الإدارة تراجعه خلال 24 ساعة');
  io?.to(`chat_${requestId}`).emit('dispute_update', present(dispute));

  const parties = [request.clientId, request.artisan?.userId].filter(Boolean) as string[];
  for (const partyId of new Set(parties)) {
    await notify(partyId, 'نزاع جديد', 'فُتح نزاع على أحد طلباتك وتتم مراجعته خلال 24 ساعة', requestId);
  }

  // تنبيه الإدارة فوراً حتى يُحسم النزاع داخل مهلة 24 ساعة.
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
  for (const admin of admins) {
    await notify(
      admin.id,
      'نزاع جديد بانتظار القرار',
      `${DISPUTE_CATEGORIES[category]} — يجب الفصل فيه خلال 24 ساعة`,
      requestId
    );
  }

  return { dispute: present(dispute), frozen: freeze };
}

// قائمة النزاعات المفتوحة للوحة الإدارة، مرتبة بالأقرب إلى انتهاء المهلة.
export async function listDisputes(status = 'OPEN') {
  const disputes = await prisma.dispute.findMany({
    where: status === 'ALL' ? {} : { status },
    orderBy: { deadlineAt: 'asc' },
    include: {
      request: {
        select: {
          id: true,
          serviceType: true,
          status: true,
          agreedPrice: true,
          paymentStatus: true,
          settlementMethod: true,
          client: { select: { id: true, fullName: true, phone: true } },
          artisan: { select: { user: { select: { id: true, fullName: true, phone: true } } } },
        },
      },
    },
  });
  return disputes.map((dispute) => ({
    ...present(dispute),
    request: dispute.request,
    overdue: dispute.status === 'OPEN' && dispute.deadlineAt.getTime() < Date.now(),
  }));
}

// أدلة النزاع للإدارة: تفاصيل الاتفاق والدفع، وسجل المحادثة كاملاً.
export async function getDisputeEvidence(disputeId: string) {
  const dispute = await prisma.dispute.findUnique({
    where: { id: disputeId },
    include: {
      request: {
        select: {
          id: true,
          serviceType: true,
          description: true,
          status: true,
          agreedPrice: true,
          priceLockedAt: true,
          settlementMethod: true,
          paymentStatus: true,
          ackStatement: true,
          clientAckAt: true,
          artisanAckAt: true,
          electronicRef: true,
          receiptMime: true,
          paymentClaimedAt: true,
          paymentConfirmedAt: true,
          createdAt: true,
          matchedAt: true,
          client: { select: { id: true, fullName: true, phone: true } },
          artisan: { select: { user: { select: { id: true, fullName: true, phone: true } } } },
        },
      },
    },
  });
  if (!dispute) throw new AccessError(404, 'النزاع غير موجود');

  const [messages, history] = await Promise.all([
    prisma.chatMessage.findMany({
      where: { requestId: dispute.requestId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, senderId: true, senderName: true, text: true, system: true, createdAt: true },
    }),
    prisma.dispute.findMany({
      where: { requestId: dispute.requestId, id: { not: dispute.id } },
      orderBy: { openedAt: 'asc' },
    }),
  ]);

  const { receiptMime, ...request } = dispute.request;
  return {
    dispute: present(dispute),
    request: { ...request, hasReceipt: receiptMime !== '' },
    messages,
    previousDisputes: history.map(present),
  };
}

// قرار الإدارة في نزاع. ملاحظة القرار (سبب المشكلة) إجبارية وتظهر للطرفين.
export async function decideDispute(
  io: Server | undefined,
  disputeId: string,
  decision: string,
  note: string
) {
  const dispute = await prisma.dispute.findUnique({
    where: { id: disputeId },
    include: { request: { include: { artisan: { select: { userId: true } } } } },
  });
  if (!dispute) throw new AccessError(404, 'النزاع غير موجود');
  if (dispute.status !== 'OPEN') throw new AccessError(409, 'النزاع مُغلق بالفعل');

  const allowed = ['PAYMENT_CONFIRMED', 'PAYMENT_NOT_PROVEN', 'CANCEL_REQUEST', 'REJECT'];
  if (!allowed.includes(decision)) throw new AccessError(400, 'القرار غير معروف');

  const cleanNote = String(note || '').trim().slice(0, 500);
  if (cleanNote.length < 5) {
    throw new AccessError(400, 'اكتب سبب المشكلة والقرار (5 أحرف على الأقل)');
  }

  const now = new Date();
  let paymentStatus = dispute.previousPaymentStatus || dispute.request.paymentStatus;
  let requestStatus = dispute.request.status;
  const extra: Record<string, unknown> = {};

  if (decision === 'PAYMENT_CONFIRMED') {
    paymentStatus = 'PAID';
    requestStatus = 'COMPLETED';
    extra.settledAt = now;
    extra.paymentConfirmedAt = now;
  } else if (decision === 'PAYMENT_NOT_PROVEN') {
    paymentStatus = 'ACKNOWLEDGED';
    requestStatus = 'MATCHED';
    extra.paymentClaimedAt = null;
    extra.paymentConfirmedAt = null;
    extra.settledAt = null;
  } else if (decision === 'CANCEL_REQUEST') {
    requestStatus = 'CANCELLED';
    extra.cancelKind = 'ADMIN';
    extra.cancelReason = cleanNote;
    extra.cancelledAt = now;
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: decision === 'REJECT' ? 'REJECTED' : 'RESOLVED',
        decision,
        decisionNote: cleanNote,
        resolvedAt: now,
      },
    }),
    prisma.serviceRequest.update({
      where: { id: dispute.requestId },
      data: { paymentStatus, status: requestStatus, ...extra },
    }),
  ]);

  if (requestStatus !== dispute.request.status) {
    await recomputeTrustForRequest(dispute.requestId);
  }

  const label = DISPUTE_DECISIONS[decision];
  await systemMessage(io, dispute.requestId, `قرار الإدارة في النزاع: ${label}. السبب: ${cleanNote}`);
  io?.to(`chat_${dispute.requestId}`).emit('settlement_update', {
    requestId: dispute.requestId,
    paymentStatus,
    requestStatus,
  });
  io?.to(`chat_${dispute.requestId}`).emit('dispute_update', { requestId: dispute.requestId });
  io?.to(`request_${dispute.requestId}`).emit('request_update', {
    requestId: dispute.requestId,
    paymentStatus,
    status: requestStatus,
  });

  const parties = [dispute.request.clientId, dispute.request.artisan?.userId].filter(Boolean) as string[];
  for (const partyId of new Set(parties)) {
    await notify(partyId, 'قرار نزاع', `${label}. السبب: ${cleanNote}`, dispute.requestId);
  }

  return { message: label, decision, paymentStatus, requestStatus };
}
