import { prisma } from '../utils/prisma';
import { AccessError } from '../utils/access';
import { notify } from './notifications';
import { recomputeTrust } from './trust';

// توثيق الحساب (اختياري) للعميل والحرفي:
// رفع صورة البطاقة/الرقم الوطني وصورة شخصية، وتراجعها الإدارة.

// الحالة الفعلية للتوثيق. الحرفي الموثّق بالنظام القديم يُعتبر موثّقاً.
async function effectiveStatus(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      identityStatus: true,
      artisanProfile: { select: { id: true, isVerified: true } },
    },
  });
  if (!user) throw new AccessError(404, 'المستخدم غير موجود');
  const identityStatus =
    user.identityStatus === 'NONE' && user.artisanProfile?.isVerified ? 'VERIFIED' : user.identityStatus;
  return { user, identityStatus };
}

export async function getMyVerification(userId: string) {
  const { user, identityStatus } = await effectiveStatus(userId);
  const latest = await prisma.identityVerification.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { status: true, reviewNote: true, createdAt: true, reviewedAt: true },
  });
  return {
    identityStatus,
    latest,
  };
}

type Image = { buffer: Buffer; mimetype: string };

export async function submitIdentity(userId: string, fullNameOnId: unknown, idImage?: Image, selfie?: Image) {
  const { user, identityStatus } = await effectiveStatus(userId);
  if (user.role === 'ADMIN') throw new AccessError(400, 'حساب الإدارة لا يحتاج توثيقاً');
  if (identityStatus === 'PENDING') throw new AccessError(409, 'لديك طلب توثيق قيد المراجعة');
  if (identityStatus === 'VERIFIED') throw new AccessError(409, 'حسابك موثّق بالفعل');

  const name = String(fullNameOnId || '').trim();
  if (name.length < 3) throw new AccessError(400, 'اكتب الاسم كما هو في البطاقة');
  if (!idImage) throw new AccessError(400, 'ارفع صورة البطاقة أو الرقم الوطني');
  if (!selfie) throw new AccessError(400, 'ارفع صورتك الشخصية');

  await prisma.$transaction([
    prisma.identityVerification.create({
      data: {
        userId,
        fullNameOnId: name.slice(0, 120),
        idImage: new Uint8Array(idImage.buffer),
        idMime: idImage.mimetype,
        selfieImage: new Uint8Array(selfie.buffer),
        selfieMime: selfie.mimetype,
      },
    }),
    prisma.user.update({ where: { id: userId }, data: { identityStatus: 'PENDING' } }),
    ...(user.artisanProfile
      ? [prisma.artisanProfile.update({ where: { id: user.artisanProfile.id }, data: { verificationStatus: 'PENDING' } })]
      : []),
  ]);

  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
  for (const admin of admins) {
    await notify(admin.id, 'طلب توثيق جديد', `طلب توثيق هوية من ${user.role === 'ARTISAN' ? 'حرفي' : 'عميل'} بانتظار المراجعة`);
  }
  return getMyVerification(userId);
}

export async function listIdentityRequests(status = 'PENDING') {
  const items = await prisma.identityVerification.findMany({
    where: status === 'ALL' ? {} : { status },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      fullNameOnId: true,
      status: true,
      reviewNote: true,
      createdAt: true,
      reviewedAt: true,
      user: { select: { id: true, fullName: true, phone: true, email: true, role: true, createdAt: true } },
    },
  });
  return items;
}

export async function getIdentityImage(id: string, kind: string) {
  const item = await prisma.identityVerification.findUnique({
    where: { id },
    select: { idImage: true, idMime: true, selfieImage: true, selfieMime: true },
  });
  if (!item) throw new AccessError(404, 'طلب التوثيق غير موجود');
  if (kind === 'id') return { content: Buffer.from(item.idImage), mimeType: item.idMime };
  if (kind === 'selfie') return { content: Buffer.from(item.selfieImage), mimeType: item.selfieMime };
  throw new AccessError(400, 'نوع الصورة غير معروف');
}

export async function reviewIdentity(id: string, decision: string, note: string) {
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    throw new AccessError(400, 'القرار يجب أن يكون قبولاً أو رفضاً');
  }
  const reviewNote = String(note || '').trim().slice(0, 300);
  if (decision === 'REJECTED' && reviewNote.length < 3) {
    throw new AccessError(400, 'اكتب سبب الرفض عشان المستخدم يعرف يصلّح شنو');
  }

  const item = await prisma.identityVerification.findUnique({
    where: { id },
    select: { id: true, status: true, userId: true, user: { select: { artisanProfile: { select: { id: true } } } } },
  });
  if (!item || item.status !== 'PENDING') throw new AccessError(404, 'طلب التوثيق غير موجود أو تمت مراجعته');

  const approved = decision === 'APPROVED';
  const profileId = item.user.artisanProfile?.id;
  await prisma.$transaction([
    prisma.identityVerification.update({
      where: { id },
      data: { status: decision, reviewNote, reviewedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: item.userId },
      data: { identityStatus: approved ? 'VERIFIED' : 'REJECTED' },
    }),
    ...(profileId
      ? [
          prisma.artisanProfile.update({
            where: { id: profileId },
            data: { isVerified: approved, verificationStatus: approved ? 'VERIFIED' : 'REJECTED' },
          }),
        ]
      : []),
  ]);
  if (profileId) await recomputeTrust(profileId);

  await notify(
    item.userId,
    approved ? 'تم توثيق حسابك' : 'لم يُقبل طلب التوثيق',
    approved ? 'حسابك بقى موثّق وبتظهر علامة التوثيق للآخرين' : `السبب: ${reviewNote}. تقدر ترسل طلب جديد`
  );
  return { message: approved ? 'تم توثيق الحساب' : 'تم رفض طلب التوثيق', status: decision };
}
