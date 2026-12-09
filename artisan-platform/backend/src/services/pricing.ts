import { prisma } from '../utils/prisma';

export class PriceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const requestInclude = {
  client: { select: { id: true, fullName: true } },
  artisan: { select: { user: { select: { id: true, fullName: true } } } },
  proposals: { orderBy: { createdAt: 'asc' as const } },
};

type NegotiationRequest = NonNullable<Awaited<ReturnType<typeof loadRequest>>>;

async function loadRequest(requestId: string) {
  return prisma.serviceRequest.findUnique({
    where: { id: requestId },
    include: requestInclude,
  });
}

function assertReader(request: NegotiationRequest, userId: string) {
  const artisanUserId = request.artisan?.user.id;
  if (request.clientId !== userId && artisanUserId !== userId) {
    throw new PriceError(403, 'المفاوضة متاحة للعميل والحرفي المقبول فقط');
  }
}

function assertParty(request: NegotiationRequest, userId: string) {
  assertReader(request, userId);
  if (request.status !== 'MATCHED') {
    throw new PriceError(400, 'تثبيت السعر يبدأ بعد قبول الحرفي للطلب');
  }
}

function proposerName(request: NegotiationRequest, proposerId: string) {
  if (proposerId === request.clientId) return request.client.fullName;
  return request.artisan?.user.fullName || 'الحرفي';
}

export function presentNegotiation(request: NegotiationRequest, userId: string) {
  return {
    requestId: request.id,
    status: request.status,
    cancelKind: request.cancelKind,
    cancelReason: request.cancelReason,
    cancelledAt: request.cancelledAt,
    cancelledById: request.cancelledById,
    budget: request.budget,
    agreedPrice: request.agreedPrice,
    priceLockedAt: request.priceLockedAt,
    locked: request.agreedPrice !== null,
    proposals: request.proposals.map((proposal) => ({
      id: proposal.id,
      amount: proposal.amount,
      note: proposal.note,
      status: proposal.status,
      proposerId: proposal.proposerId,
      proposerName: proposerName(request, proposal.proposerId),
      createdAt: proposal.createdAt,
      mine: proposal.proposerId === userId,
    })),
  };
}

async function reload(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new PriceError(404, 'الطلب غير موجود');
  return presentNegotiation(request, userId);
}

// القراءة متاحة للطرفين في كل الحالات (حتى بعد الإكمال أو الإلغاء)، والتعديل أثناء MATCHED فقط.
export async function getNegotiation(requestId: string, userId: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new PriceError(404, 'الطلب غير موجود');
  assertReader(request, userId);
  return presentNegotiation(request, userId);
}

export async function proposePrice(
  requestId: string,
  userId: string,
  amount: number,
  note: string
) {
  const request = await loadRequest(requestId);
  if (!request) throw new PriceError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  if (request.agreedPrice !== null) {
    throw new PriceError(409, 'السعر مثبت ولا يمكن تغييره');
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
    throw new PriceError(400, 'أدخل مبلغاً أكبر من صفر');
  }

  const rounded = Math.round(amount * 100) / 100;
  const cleanNote = note.trim().slice(0, 200);

  await prisma.$transaction([
    prisma.priceProposal.updateMany({
      where: { requestId, status: 'PENDING' },
      data: { status: 'SUPERSEDED' },
    }),
    prisma.priceProposal.create({
      data: {
        requestId,
        proposerId: userId,
        amount: rounded,
        note: cleanNote,
      },
    }),
  ]);

  return reload(requestId, userId);
}

export async function respondToPrice(
  requestId: string,
  proposalId: string,
  userId: string,
  accept: boolean
) {
  const request = await loadRequest(requestId);
  if (!request) throw new PriceError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  if (request.agreedPrice !== null) {
    throw new PriceError(409, 'السعر مثبت بالفعل');
  }

  const proposal = request.proposals.find((item) => item.id === proposalId);
  if (!proposal || proposal.status !== 'PENDING') {
    throw new PriceError(404, 'لا يوجد عرض سعر معلّق');
  }
  if (proposal.proposerId === userId) {
    throw new PriceError(400, 'بانتظار رد الطرف الآخر على عرضك');
  }

  await prisma.$transaction(async (tx) => {
    if (accept) {
      const locked = await tx.serviceRequest.updateMany({
        where: { id: requestId, status: 'MATCHED', agreedPrice: null },
        data: { agreedPrice: proposal.amount, priceLockedAt: new Date() },
      });
      if (locked.count === 0) throw new PriceError(409, 'تعذر تثبيت السعر');
    }
    const updated = await tx.priceProposal.updateMany({
      where: { id: proposalId, status: 'PENDING' },
      data: { status: accept ? 'ACCEPTED' : 'REJECTED' },
    });
    if (updated.count === 0) throw new PriceError(409, 'عرض السعر لم يعد معلقاً');
  });

  return reload(requestId, userId);
}

// إلغاء الطلب من أي طرف عند عدم الاتفاق على السعر (قبل تثبيته فقط).
// لا يؤثر هذا الإلغاء على درجة ثقة الحرفي.
export async function cancelForPriceDisagreement(requestId: string, userId: string, reason: string) {
  const request = await loadRequest(requestId);
  if (!request) throw new PriceError(404, 'الطلب غير موجود');
  assertParty(request, userId);
  if (request.agreedPrice !== null) {
    throw new PriceError(409, 'لا يمكن إلغاء الطلب بعد تثبيت السعر. إن وجدت مشكلة افتح نزاعاً');
  }

  const cleanReason = reason.trim().slice(0, 300);
  await prisma.$transaction(async (tx) => {
    const cancelled = await tx.serviceRequest.updateMany({
      where: { id: requestId, status: 'MATCHED', agreedPrice: null },
      data: {
        status: 'CANCELLED',
        cancelKind: 'PRICE_DISAGREEMENT',
        cancelReason: cleanReason,
        cancelledById: userId,
        cancelledAt: new Date(),
      },
    });
    if (cancelled.count === 0) throw new PriceError(409, 'تعذر إلغاء الطلب');
    await tx.priceProposal.updateMany({
      where: { requestId, status: 'PENDING' },
      data: { status: 'SUPERSEDED' },
    });
  });

  const isClient = request.clientId === userId;
  return {
    state: await reload(requestId, userId),
    cancellerName: proposerName(request, userId),
    otherPartyId: isClient ? request.artisan?.user.id ?? null : request.clientId,
    reason: cleanReason,
  };
}
