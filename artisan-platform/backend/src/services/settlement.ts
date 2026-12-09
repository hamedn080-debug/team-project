import { prisma } from '../utils/prisma';
import { assertNoOpenDispute } from './disputes';
import { recomputeTrustForRequest } from './trust';
import { notify } from './notifications';

// التسوية المالية: الدفع يتم مباشرة بين العميل والحرفي، والمنصة لا تحتفظ بأي مبلغ.
// دور المنصة توثيق الاتفاق وإثبات الدفع وتأكيد الحرفي للاستلام، والوساطة عند النزاع.

export class SettlementError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const SETTLEMENT_METHODS = {
  ON_COMPLETION: 'الدفع نقداً عند الإتمام',
  ELECTRONIC: 'تحويل بنكي أو إلكتروني',
} as const;

export type SettlementMethod = keyof typeof SETTLEMENT_METHODS;

const requestSelect = {
  id: true,
  clientId: true,
  serviceType: true,
  status: true,
  agreedPrice: true,
  settlementMethod: true,
  paymentStatus: true,
  ackStatement: true,
  clientAckAt: true,
  artisanAckAt: true,
  electronicRef: true,
  receiptMime: true,
  paymentClaimedAt: true,
  paymentConfirmedAt: true,
  settledAt: true,
  cancelKind: true,
  cancelReason: true,
  cancelledAt: true,
  client: { select: { id: true, fullName: true } },
  artisan: { select: { user: { select: { id: true, fullName: true } } } },
};

type SettlementRequest = NonNullable<Awaited<ReturnType<typeof loadRequest>>>;

async function loadRequest(requestId: string) {
  return prisma.serviceRequest.findUnique({
    where: { id: requestId },
    select: requestSelect,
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
    methodLabel: method && method in SETTLEMENT_METHODS ? SETTLEMENT_METHODS[method] : null,
    paymentStatus: request.paymentStatus,
    ackStatement: request.ackStatement,
    clientAcknowledged: request.clientAckAt !== null,
    artisanAcknowledged: request.artisanAckAt !== null,
    electronicRef: request.electronicRef,
    hasReceipt: request.receiptMime !== '',
    paymentClaimedAt: request.paymentClaimedAt,
    paymentConfirmedAt: request.paymentConfirmedAt,
    settledAt: request.settledAt,
    cancelKind: request.cancelKind,
    cancelReason: request.cancelReason,
    cancelledAt: request.cancelledAt,
  };
}

export type SettlementState = ReturnType<typeof present>;

// عندما يقر الطرفان بالاتفاق يصبح الدفع متاحاً.
async function promoteIfReady(requestId: string) {
  await prisma.serviceRequest.updateMany({
    where: {
      id: requestId,
      paymentStatus: 'PENDING_ACK',
      clientAckAt: { not: null },
      artisanAckAt: { not: null },
      settlementMethod: { not: null },
    },
    data: { paymentStatus: 'ACKNOWLEDGED' },
  });
}

async function reload(requestId: string) {
  await promoteIfReady(requestId);
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  return present(request);
}

async function loadForParty(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  return request;
}

export async function getSettlement(requestId: string, userId: string) {
  const request = await loadForParty(requestId, userId);
  if (request.agreedPrice === null) {
    throw new SettlementError(400, 'ثبّت السعر قبل التسوية');
  }
  return reload(requestId);
}

export async function chooseSettlement(requestId: string, userId: string, method: string) {
  if (!(method in SETTLEMENT_METHODS)) {
    throw new SettlementError(400, 'طريقة الدفع غير معروفة');
  }
  const request = await loadForParty(requestId, userId);
  if (request.clientId !== userId) {
    throw new SettlementError(403, 'العميل هو من يختار طريقة الدفع');
  }
  await assertNoOpenDispute(requestId);
  if (request.status !== 'MATCHED' || request.agreedPrice === null) {
    throw new SettlementError(400, 'التسوية تبدأ بعد تثبيت السعر');
  }
  if (request.clientAckAt || request.artisanAckAt || !['UNSET', 'PENDING_ACK'].includes(request.paymentStatus)) {
    throw new SettlementError(409, 'لا يمكن تغيير طريقة الدفع بعد الإقرار');
  }

  const label = SETTLEMENT_METHODS[method as SettlementMethod];
  const amount = request.agreedPrice.toLocaleString('ar-SD');
  await prisma.serviceRequest.update({
    where: { id: requestId },
    data: {
      settlementMethod: method,
      paymentStatus: 'PENDING_ACK',
      electronicRef: '',
      ackStatement: `أقر بأن خدمة «${request.serviceType}» اتُّفق عليها بمبلغ ${amount} جنيه، يُدفع مباشرة من العميل إلى الحرفي عبر ${label} بعد إتمام الخدمة.`,
    },
  });
  return reload(requestId);
}

export async function acknowledgeSettlement(requestId: string, userId: string) {
  const request = await loadForParty(requestId, userId);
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

// العميل يوثّق أنه دفع: رقم العملية وصورة الإشعار (إجبارية في التحويل).
// الطلب لا يكتمل هنا، بل بعد تأكيد الحرفي للاستلام.
export async function claimPayment(
  requestId: string,
  userId: string,
  reference: string,
  receipt: { buffer: Buffer; mimetype: string } | undefined
) {
  const request = await loadForParty(requestId, userId);
  await assertNoOpenDispute(requestId);
  if (request.clientId !== userId) throw new SettlementError(403, 'العميل هو من يوثّق الدفع');
  if (request.status !== 'MATCHED' || request.paymentStatus !== 'ACKNOWLEDGED') {
    throw new SettlementError(400, 'توثيق الدفع يتاح بعد إقرار الطرفين بالاتفاق');
  }

  const electronicRef = reference.trim().slice(0, 80);
  if (request.settlementMethod === 'ELECTRONIC') {
    if (electronicRef.length < 4) throw new SettlementError(400, 'أدخل رقم عملية التحويل');
    if (!receipt) throw new SettlementError(400, 'ارفع صورة إشعار التحويل');
  }

  const claimed = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: 'MATCHED', paymentStatus: 'ACKNOWLEDGED', clientId: userId },
    data: {
      paymentStatus: 'AWAITING_CONFIRMATION',
      electronicRef,
      paymentClaimedAt: new Date(),
      paymentConfirmedAt: null,
      ...(receipt
        ? { receiptImage: new Uint8Array(receipt.buffer), receiptMime: receipt.mimetype }
        : {}),
    },
  });
  if (claimed.count === 0) throw new SettlementError(409, 'تعذر توثيق الدفع');

  if (request.artisan?.user.id) {
    await notify(
      request.artisan.user.id,
      'العميل وثّق الدفع',
      'راجع إثبات الدفع وأكّد استلام المبلغ، أو أبلغ بعدم الاستلام',
      requestId
    );
  }
  return reload(requestId);
}

// الحرفي يؤكد أنه استلم المبلغ فعلاً، فيكتمل الطلب.
export async function confirmReceipt(requestId: string, userId: string) {
  const request = await loadForParty(requestId, userId);
  await assertNoOpenDispute(requestId);
  if (request.artisan?.user.id !== userId) {
    throw new SettlementError(403, 'الحرفي هو من يؤكد استلام المبلغ');
  }
  if (request.paymentStatus !== 'AWAITING_CONFIRMATION') {
    throw new SettlementError(400, 'لا يوجد دفع بانتظار تأكيدك');
  }

  const now = new Date();
  const done = await prisma.serviceRequest.updateMany({
    where: { id: requestId, status: 'MATCHED', paymentStatus: 'AWAITING_CONFIRMATION' },
    data: { paymentStatus: 'PAID', status: 'COMPLETED', paymentConfirmedAt: now, settledAt: now },
  });
  if (done.count === 0) throw new SettlementError(409, 'تعذر تأكيد الاستلام');

  await recomputeTrustForRequest(requestId);
  await notify(request.clientId, 'اكتملت الخدمة', 'أكّد الحرفي استلام المبلغ. يمكنك تقييمه الآن', requestId);
  await notify(userId, 'اكتملت الخدمة', 'تم توثيق استلامك للمبلغ. يمكنك تقييم العميل الآن', requestId);
  return reload(requestId);
}

// صورة إشعار الدفع: للعميل والحرفي فقط (والإدارة عبر مسار خاص بها).
export async function getReceipt(requestId: string, userId: string | null) {
  const request = await prisma.serviceRequest.findUnique({
    where: { id: requestId },
    select: {
      clientId: true,
      receiptImage: true,
      receiptMime: true,
      artisan: { select: { userId: true } },
    },
  });
  if (!request) throw new SettlementError(404, 'الطلب غير موجود');
  if (userId !== null && request.clientId !== userId && request.artisan?.userId !== userId) {
    throw new SettlementError(403, 'ليست لديك صلاحية لرؤية إثبات الدفع');
  }
  if (!request.receiptImage || !request.receiptMime) {
    throw new SettlementError(404, 'لا توجد صورة إشعار لهذا الطلب');
  }
  return { content: Buffer.from(request.receiptImage), mimeType: request.receiptMime };
}
