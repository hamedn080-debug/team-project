import { randomUUID } from 'crypto';
import { Server } from 'socket.io';
import { prisma } from '../utils/prisma';
import { AccessError, loadRequestForParty } from '../utils/access';
import { notify } from './notifications';
import { systemMessage } from './chat';

// المهلة المعلنة لحل النزاع من قِبل الإدارة.
export const DISPUTE_DEADLINE_MS = 24 * 60 * 60 * 1000;

// حالات الدفع التي يمكن تجميدها عند فتح نزاع مالي.
const FREEZABLE = ['HELD', 'PAID'];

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
    status: dispute.status,
    decision: dispute.decision,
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

// فتح نزاع مالي على طلب، مع تجميد أي مبلغ محجوز حتى صدور القرار.
export async function openDispute(
  io: Server | undefined,
  requestId: string,
  userId: string,
  reason: string
) {
  const request = await loadRequestForParty(requestId, userId);
  const clean = String(reason || '').trim();
  if (clean.length < 10) {
    throw new AccessError(400, 'اشرح سبب النزاع بعشرة أحرف على الأقل');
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

// قرار الإدارة في نزاع: إعادة مبلغ، تحرير المبلغ للحرفي، أو رفض الشكوى.
export async function decideDispute(
  io: Server | undefined,
  disputeId: string,
  decision: string,
  note: string
) {
  const dispute = await prisma.dispute.findUnique({
    where: { id: disputeId },
    include: { request: true },
  });
  if (!dispute) throw new AccessError(404, 'النزاع غير موجود');
  if (dispute.status !== 'OPEN') throw new AccessError(409, 'النزاع مُغلق بالفعل');

  const allowed = ['REFUND', 'RELEASE', 'REJECT'];
  if (!allowed.includes(decision)) throw new AccessError(400, 'القرار غير معروف');

  const cleanNote = String(note || '').trim().slice(0, 500);

  let paymentStatus = dispute.previousPaymentStatus;
  let requestStatus = dispute.request.status;
  let settledAt = dispute.request.settledAt;

  if (decision === 'REFUND') {
    paymentStatus = 'REFUNDED';
  } else if (decision === 'RELEASE') {
    paymentStatus = 'RELEASED';
    requestStatus = 'COMPLETED';
    settledAt = new Date();
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: decision === 'REJECT' ? 'REJECTED' : 'RESOLVED',
        decision,
        decisionNote: cleanNote,
        resolvedAt: new Date(),
      },
    }),
    prisma.serviceRequest.update({
      where: { id: dispute.requestId },
      data: { paymentStatus, status: requestStatus, settledAt },
    }),
  ]);

  const label =
    decision === 'REFUND'
      ? 'أُعيد المبلغ للعميل'
      : decision === 'RELEASE'
        ? 'حُرِّر المبلغ للحرفي'
        : 'رُفضت الشكوى واستُعيدت حالة الدفع السابقة';

  await systemMessage(io, dispute.requestId, `قرار الإدارة في النزاع: ${label}`);
  io?.to(`chat_${dispute.requestId}`).emit('settlement_update', {
    requestId: dispute.requestId,
    paymentStatus,
    requestStatus,
  });
  io?.to(`request_${dispute.requestId}`).emit('request_update', {
    requestId: dispute.requestId,
    paymentStatus,
    status: requestStatus,
  });

  const parties = [dispute.request.clientId, dispute.request.artisanId].filter(Boolean) as string[];
  const targetUsers = await prisma.user.findMany({
    where: {
      OR: [
        { id: dispute.request.clientId },
        { artisanProfile: { id: dispute.request.artisanId ?? '__none__' } },
      ],
    },
    select: { id: true },
  });

  for (const user of targetUsers) {
    await notify(user.id, 'قرار نزاع', label, dispute.requestId);
  }

  return { message: label, decision, paymentStatus, requestStatus };
}
