import { prisma } from './prisma';

// خطأ يحمل رمز حالة HTTP ليُعاد للمستخدم برسالة عربية واضحة.
export class AccessError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// يتحقق أن المستخدم طرف في الطلب (العميل أو الحرفي المقبول) ويعيد الطلب كاملاً.
export async function loadRequestForParty(requestId: string, userId: string) {
  const request = await prisma.serviceRequest.findUnique({
    where: { id: requestId },
    include: { artisan: { select: { id: true, userId: true } } },
  });
  if (!request) throw new AccessError(404, 'الطلب غير موجود');

  const isParty = request.clientId === userId || request.artisan?.userId === userId;
  if (!isParty) throw new AccessError(403, 'ليست لديك صلاحية على هذا الطلب');
  return request;
}
