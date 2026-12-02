import { randomUUID } from 'crypto';
import { prisma } from '../utils/prisma';

// إنشاء إشعار داخل المنصة لمستخدم محدد (لا يوقف العملية إذا فشل).
export async function notify(userId: string, title: string, body: string, requestId?: string) {
  try {
    return await prisma.appNotification.create({
      data: { id: randomUUID(), userId, title, body, requestId: requestId ?? null },
    });
  } catch (err) {
    console.error('تعذر حفظ الإشعار', err);
    return null;
  }
}
