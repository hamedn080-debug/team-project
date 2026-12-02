import { prisma } from '../utils/prisma';
import { assertNoOpenDispute } from './disputes';
import { recomputeTrustForRequest } from './trust';
import { notify } from './notifications';

export class SettlementError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const SETTLEMENT_METHODS = {
  ON_COMPLETION: 'الدفع عند الإتمام',
  ELECTRONIC: 'دفع إلكتروني',
  GUARANTEE: 'ضمان',
} as const;

export type SettlementMethod = keyof typeof SETTLEMENT_METHODS;

const HOLD_MS = 72 * 60 * 60 * 1000;

const requestInclude = {
  client: { select: { id: true, fullName: true } },
  artisan: { select: { user: { select: { id: true, fullName: true } } } },
};

type SettlementRequest = NonNullable<Awaited<ReturnType<typeof loadRequest>>>;

async function loadRequest(requestId: string) {
  return prisma.serviceRequest.findUnique({
    where: { id: requestId },
    include: requestInclude,
  });
}

function assertParty(request: SettlementRequest, userId: string) {
  const artisanUserId = request.artisan?.user.id;
  if (request.clientId !== userId && artisanUserId !== userId) {
    throw new SettlementError(403, 'التسوية متاحة للعميل والحرفي المقبول فقط');
  }
}

function present(request: SettlementRequest) {
  const method = request.settlementMethod as SettlementMethod | null;
  return {
    requestId: request.id,
    requestStatus: request.status,
    agreedPrice: request.agreedPrice,
    method,
    methodLabel: method ? SETTLEMENT_METHODS[method] : null,
    paymentStatus: request.paymentStatus,
    ackStatement: request.ackStatement,
    clientAcknowledged: request.clientAckAt !== null,
    artisanAcknowledged: request.artisanAckAt !== null,
    electronicRef: request.electronicRef,
    guaranteeReleaseAt: request.guaranteeReleaseAt,
    settledAt: request.settledAt,
  };
}

async function promoteIfReady(requestId: string) {
  const request = await loadRequest(requestId);
  if (!request || request.paymentStatus !== 'PENDING_ACK') return;
  if (!request.clientAckAt || !request.artisanAckAt || !request.settlementMethod) return;

  if (request.settlementMethod === 'GUARANTEE') {
    await prisma.serviceRequest.updateMany({
      where: { id: requestId, paymentStatus: 'PENDING_ACK' },
      data: {
        paymentStatus: 'HELD',
        guaranteeReleaseAt: new Date(Date.now() + HOLD_MS),
      },
    });
    return;
  }

  await prisma.serviceRequest.updateMany({
    where: { id: requestId, paymentStatus: 'PENDING_ACK' },
    data: { paymentStatus: 'ACKNOWLEDGED' },
  });
}

async function reload(requestId: string) {
  await promoteIfReady(requestId);
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  return present(request);
}

export async function getSettlement(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  if (request.agreedPrice === null) {
    throw new SettlementError(400, 'ثبّت السعر قبل التسوية');
  }
  await assertNoOpenDispute(requestId);
  return reload(requestId);
}

export async function chooseSettlement(requestId: string, userId: string, method: string) {
  if (!(method in SETTLEMENT_METHODS)) {
    throw new SettlementError(400, 'طريقة التسوية غير معروفة');
  }
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  if (request.clientId !== userId) {
    throw new SettlementError(403, 'العميل هو من يختار طريقة التسوية');
  }
  await assertNoOpenDispute(requestId);
  if (request.status !== 'MATCHED' || request.agreedPrice === null) {
    throw new SettlementError(400, 'التسوية تبدأ بعد تثبيت السعر');
  }
  if (request.clientAckAt || request.artisanAckAt || !['UNSET', 'PENDING_ACK'].includes(request.paymentStatus)) {
    throw new SettlementError(409, 'لا يمكن تغيير طريقة التسوية بعد الإقرار');
  }

  const label = SETTLEMENT_METHODS[method as SettlementMethod];
  const amount = request.agreedPrice.toLocaleString('ar-SD');
  await prisma.serviceRequest.update({
    where: { id: requestId },
    data: {
      settlementMethod: method,
      paymentStatus: 'PENDING_ACK',
      electronicRef: '',
      guaranteeReleaseAt: null,
      ackStatement: `أقر بأن خدمة «${request.serviceType}» اتُّفق عليها بمبلغ ${amount} جنيه، وأن التسوية تتم عبر ${label}.`,
    },
  });
  return reload(requestId);
}

export async function acknowledgeSettlement(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  await assertNoOpenDispute(requestId);
  if (request.paymentStatus !== 'PENDING_ACK' || !request.ackStatement) {
    throw new SettlementError(400, 'لا يوجد اتفاق بانتظار الإقرار');
  }

  const isClient = request.clientId === userId;
  const already = isClient ? request.clientAckAt : request.artisanAckAt;
  if (already) throw new SettlementError(409, 'سبق أن أقررت بهذا الاتفاق');

  const marked = await prisma.serviceRequest.updateMany({
    where: {
      id: requestId,
      paymentStatus: 'PENDING_ACK',
      ...(isClient ? { clientAckAt: null } : { artisanAckAt: null }),
    },
    data: isClient ? { clientAckAt: new Date() } : { artisanAckAt: new Date() },
  });
  if (marked.count === 0) throw new SettlementError(409, 'تعذر حفظ الإقرار');
  return reload(requestId);
}

export async function confirmPayment(requestId: string, userId: string, reference: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  await assertNoOpenDispute(requestId);
  if (request.clientId !== userId) throw new SettlementError(403, 'العميل هو من يؤكد الدفع');
  if (request.paymentStatus !== 'ACKNOWLEDGED') {
    throw new SettlementError(400, 'الدفع يتاح بعد إقرار الطرفين');
  }
  if (request.settlementMethod !== 'ON_COMPLETION' && request.settlementMethod !== 'ELECTRONIC') {
    throw new SettlementError(400, 'هذه الطريقة لا تستخدم تأكيد الدفع المباشر');
  }

  const electronicRef = reference.trim().slice(0, 80);
  if (request.settlementMethod === 'ELECTRONIC' && electronicRef.length < 4) {
    throw new SettlementError(400, 'أدخل رقم عملية الدفع الإلكتروني');
  }

  const paid = await prisma.serviceRequest.updateMany({
    where: {
      id: requestId,
      status: 'MATCHED',
      paymentStatus: 'ACKNOWLEDGED',
      clientId: userId,
    },
    data: {
      paymentStatus: 'PAID',
      status: 'COMPLETED',
      electronicRef,
      settledAt: new Date(),
    },
  });
  if (paid.count === 0) throw new SettlementError(409, 'تعذر تأكيد الدفع');
  await recomputeTrustForRequest(requestId);
  await notify(request.clientId, 'اكتملت الخدمة', 'تم توثيق الدفع واكتملت الخدمة. يمكنك تقييم الحرفي الآن', requestId);
  if (request.artisan?.user.id) {
    await notify(request.artisan.user.id, 'اكتملت الخدمة', 'أكّد العميل الدفع واكتملت الخدمة', requestId);
  }
  return reload(requestId);
}

export async function releaseGuarantee(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  await assertNoOpenDispute(requestId);
  if (request.clientId !== userId) throw new SettlementError(403, 'العميل هو من يحرر الضمان');
  return settleHeld(requestId);
}

async function settleHeld(requestId: string) {
  const released = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: 'MATCHED', paymentStatus: 'HELD', settlementMethod: 'GUARANTEE' },
    data: { paymentStatus: 'RELEASED', status: 'COMPLETED', settledAt: new Date() },
  });
  if (released.count === 0) throw new SettlementError(409, 'الضمان غير محجوز');
  await recomputeTrustForRequest(requestId);
  const request = await loadRequest(requestId);
  if (request) {
    await notify(request.clientId, 'اكتملت الخدمة', 'حُرِّر الضمان واكتملت الخدمة. يمكنك تقييم الحرفي الآن', requestId);
    if (request.artisan?.user.id) {
      await notify(request.artisan.user.id, 'اكتملت الخدمة', 'تم تحرير المبلغ المحجوز إلى حسابك', requestId);
    }
  }
  return reload(requestId);
}

export async function releaseDueGuarantees() {
  const due = await prisma.serviceRequest.findMany({
    where: {
      status: 'MATCHED',
      paymentStatus: 'HELD',
      settlementMethod: 'GUARANTEE',
      guaranteeReleaseAt: { lte: new Date() },
    },
    select: { id: true },
  });

  const released: string[] = [];
  for (const request of due) {
    try {
      await settleHeld(request.id);
      released.push(request.id);
    } catch {
      // طلب آخر حرره العميل في اللحظة نفسها
    }
  }
  return released;
}
