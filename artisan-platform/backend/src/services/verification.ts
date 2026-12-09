import { createHmac, randomInt } from 'crypto';
import { prisma } from '../utils/prisma';
import { AccessError } from '../utils/access';
import { mailConfigured, sendMail } from '../utils/mailer';
import { notify } from './notifications';
import { recomputeTrust } from './trust';

// توثيق الحساب (اختياري) للعميل والحرفي:
// 1) تأكيد حساب Gmail بكود يُرسل للإيميل.
// 2) رفع صورة البطاقة/الرقم الوطني وصورة شخصية، وتراجعها الإدارة.

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

function hashCode(userId: string, code: string) {
  return createHmac('sha256', process.env.JWT_SECRET || 'dev').update(`${userId}:${code}`).digest('hex');
}

export function normalizeGmail(raw: unknown): string {
  const email = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/.test(email)) {
    throw new AccessError(400, 'أدخل حساب Gmail صحيح ينتهي بـ @gmail.com');
  }
  return email;
}

// الحالة الفعلية للتوثيق. الحرفي الموثّق بالنظام القديم يُعتبر موثّقاً.
async function effectiveStatus(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      email: true,
      emailVerifiedAt: true,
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
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    identityStatus,
    latest,
    mailConfigured: mailConfigured() || process.env.MAIL_DEV_LOG === 'true',
  };
}

export async function sendEmailCode(userId: string, rawEmail: unknown) {
  const email = normalizeGmail(rawEmail);

  const taken = await prisma.user.findFirst({ where: { email, id: { not: userId } }, select: { id: true } });
  if (taken) throw new AccessError(409, 'هذا الإيميل مربوط بحساب آخر');

  const recent = await prisma.emailVerificationCode.findMany({
    where: { userId, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_AFTER_MS) {
    throw new AccessError(429, 'انتظر دقيقة قبل طلب كود جديد');
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    throw new AccessError(429, 'طلبت أكواد كثيرة. حاول بعد ساعة');
  }

  // بدون SMTP نرفض الإرسال، إلا إذا فُعّل وضع التطوير صراحة (MAIL_DEV_LOG=true) فيُطبع الكود في السجل.
  // (لا نعتمد على NODE_ENV لأن Render لا يضبطه افتراضياً.)
  const devLog = process.env.MAIL_DEV_LOG === 'true';
  if (!mailConfigured() && !devLog) {
    throw new AccessError(503, 'خدمة إرسال الإيميل غير مهيأة حالياً. تواصل مع إدارة المنصة');
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.$transaction([
    prisma.emailVerificationCode.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.emailVerificationCode.create({
      data: { userId, email, codeHash: hashCode(userId, code), expiresAt: new Date(Date.now() + CODE_TTL_MS) },
    }),
  ]);

  if (mailConfigured()) {
    try {
      await sendMail(
      email,
      'كود تأكيد الإيميل',
      `كود تأكيد إيميلك هو: ${code}\nالكود صالح لمدة 10 دقائق. لو ما طلبته، تجاهل الرسالة.`,
      `<div dir="rtl" style="font-family:sans-serif"><p>كود تأكيد إيميلك هو:</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p><p>الكود صالح لمدة 10 دقائق. لو ما طلبته، تجاهل الرسالة.</p></div>`
      );
    } catch (err: any) {
      // نُلغي الكود حتى لا يُحسب ضمن حد الإرسال، ونطبع السبب الحقيقي في سجل السيرفر.
      console.error('تعذر إرسال إيميل التأكيد:', err?.message || err);
      await prisma.emailVerificationCode.deleteMany({ where: { userId, usedAt: null } });
      // نُظهر سبب الفشل مختصراً (بلا أي مفاتيح) ليسهل التشخيص من المتصفح.
      const reason = String(err?.message || err).replace(/\s+/g, ' ').slice(0, 200);
      throw new AccessError(502, `تعذر إرسال الإيميل حالياً. السبب: ${reason}`);
    }
  } else {
    // بيئة التطوير فقط: لا توجد خدمة إيميل، فنطبع الكود في سجل السيرفر.
    console.log(`[dev] كود تأكيد ${email}: ${code}`);
  }
  return { email };
}

export async function verifyEmailCode(userId: string, rawCode: unknown) {
  const code = String(rawCode || '').trim();
  if (!/^\d{6}$/.test(code)) throw new AccessError(400, 'الكود 6 أرقام');

  const pending = await prisma.emailVerificationCode.findFirst({
    where: { userId, usedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!pending || pending.expiresAt < new Date()) {
    throw new AccessError(400, 'الكود انتهت صلاحيته. اطلب كود جديد');
  }
  if (pending.attempts >= MAX_ATTEMPTS) {
    throw new AccessError(429, 'محاولات كثيرة. اطلب كود جديد');
  }
  if (pending.codeHash !== hashCode(userId, code)) {
    await prisma.emailVerificationCode.update({
      where: { id: pending.id },
      data: { attempts: { increment: 1 } },
    });
    throw new AccessError(400, 'الكود غير صحيح');
  }

  try {
    await prisma.$transaction([
      prisma.emailVerificationCode.update({ where: { id: pending.id }, data: { usedAt: new Date() } }),
      prisma.user.update({ where: { id: userId }, data: { email: pending.email, emailVerifiedAt: new Date() } }),
    ]);
  } catch (err: any) {
    if (err?.code === 'P2002') throw new AccessError(409, 'هذا الإيميل مربوط بحساب آخر');
    throw err;
  }
  return getMyVerification(userId);
}

type Image = { buffer: Buffer; mimetype: string };

export async function submitIdentity(userId: string, fullNameOnId: unknown, idImage?: Image, selfie?: Image) {
  const { user, identityStatus } = await effectiveStatus(userId);
  if (user.role === 'ADMIN') throw new AccessError(400, 'حساب الإدارة لا يحتاج توثيقاً');
  if (!user.emailVerifiedAt) throw new AccessError(400, 'أكّد حساب Gmail أولاً');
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
