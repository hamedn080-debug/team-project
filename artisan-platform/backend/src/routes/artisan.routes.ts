import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireRole, AuthRequest } from '../middlewares/auth';
import { uploadDir, uploadPhoto, uploadVideo } from '../utils/upload';
import { uploadVideoObject, removeVideoObject, createSignedVideoUrl } from '../utils/storage';
import { listArtisanReviews } from '../services/reviews';

const router = Router();

const SPECIALTIES = ['كهربائي', 'سباك', 'نجار', 'نقاش', 'حداد', 'فني تكييف'];
const MAX_PHOTOS = 8;
const MAX_VIDEOS = 6;

const publicProfileSelect = {
  id: true,
  specialty: true,
  bio: true,
  serviceArea: true,
  availabilityNote: true,
  availabilityStatus: true,
  locationLat: true,
  locationLng: true,
  isVerified: true,
  verificationStatus: true,
  trustScore: true,
  isTrustedBadge: true,
  averageRating: true,
  completionRate: true,
  repeatHireRate: true,
  responseRate: true,
  tenureFactor: true,
  user: { select: { id: true, fullName: true, phone: true, createdAt: true } },
  portfolioPhotos: { select: { id: true, url: true, createdAt: true }, orderBy: { createdAt: 'desc' as const } },
  videos: {
    where: { status: 'VERIFIED' },
    select: { id: true, mimeType: true, durationSeconds: true, createdAt: true },
    orderBy: { createdAt: 'desc' as const },
  },
  // عدد الطلبات المكتملة فعلاً (بيانات حقيقية من قاعدة البيانات)
  _count: { select: { acceptedRequests: { where: { status: 'COMPLETED' } } } },
};

// البحث والتصفية المتقدمة للحرفيين (عام، بلا مصادقة).
router.get('/', async (req, res: Response) => {
  try {
    const { q, specialty, serviceArea, verifiedOnly, badgeOnly, sort } = req.query as Record<string, string>;

    // ترقيم الصفحات: 12 حرفي لكل صفحة افتراضياً (بحد أقصى 50)
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit ?? '12'), 10) || 12));

    const where: any = {};
    if (specialty) where.specialty = specialty;
    if (serviceArea) where.serviceArea = { contains: serviceArea, mode: 'insensitive' };
    if (verifiedOnly === 'true') where.isVerified = true;
    if (badgeOnly === 'true') where.isTrustedBadge = true;
    if (q) {
      where.OR = [
        { specialty: { contains: q, mode: 'insensitive' } },
        { serviceArea: { contains: q, mode: 'insensitive' } },
        { bio: { contains: q, mode: 'insensitive' } },
        { user: { fullName: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const orderBy =
      sort === 'rating'
        ? { averageRating: 'desc' as const }
        : sort === 'recent'
          ? { user: { createdAt: 'desc' as const } }
          : { trustScore: 'desc' as const };

    const [total, artisans] = await Promise.all([
      prisma.artisanProfile.count({ where }),
      prisma.artisanProfile.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          specialty: true,
          serviceArea: true,
          bio: true,
          trustScore: true,
          averageRating: true,
          isVerified: true,
          isTrustedBadge: true,
          availabilityStatus: true,
          user: { select: { fullName: true, phone: true } },
          _count: {
            select: {
              portfolioPhotos: true,
              videos: { where: { status: 'VERIFIED' } },
              acceptedRequests: { where: { status: 'COMPLETED' } },
            },
          },
        },
      }),
    ]);

    res.json({
      artisans: artisans.map((artisan) => ({
        id: artisan.id,
        fullName: artisan.user.fullName,
        phone: artisan.user.phone,
        specialty: artisan.specialty,
        serviceArea: artisan.serviceArea,
        bio: artisan.bio,
        trustScore: artisan.trustScore,
        averageRating: artisan.averageRating,
        isVerified: artisan.isVerified,
        isTrustedBadge: artisan.isTrustedBadge,
        availabilityStatus: artisan.availabilityStatus,
        photos: artisan._count.portfolioPhotos,
        videos: artisan._count.videos,
        completedJobs: artisan._count.acceptedRequests,
      })),
      page,
      limit,
      total,
      hasMore: page * limit < total,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الحرفيين', details: err.message });
  }
});

// بث محتوى الفيديو الموثق (عام).
router.get('/videos/:videoId/content', async (req, res: Response) => {
  try {
    const video = await prisma.portfolioVideo.findUnique({
      where: { id: String(req.params.videoId) },
      select: { content: true, mimeType: true, status: true, storagePath: true },
    });
    if (!video || video.status !== 'VERIFIED') {
      return res.status(404).json({ error: 'الفيديو غير متاح' });
    }
    // الفيديوهات الجديدة على Supabase Storage: نوجّه لرابط موقّع مؤقت.
    if (video.storagePath) {
      const url = await createSignedVideoUrl(video.storagePath);
      res.setHeader('Cache-Control', 'private, max-age=600');
      return res.redirect(302, url);
    }
    // توافق مع الفيديوهات القديمة المحفوظة في قاعدة البيانات.
    if (!video.content) {
      return res.status(404).json({ error: 'الفيديو غير متاح' });
    }
    res.setHeader('Content-Type', video.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(video.content));
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديو', details: err.message });
  }
});

// خلاصة الفيديوهات القصيرة الموثقة (عام) — تُغذّي صفحة الفيديوهات.
router.get('/videos', async (req, res: Response) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(30, Math.max(1, parseInt(String(req.query.limit ?? '10'), 10) || 10));

    const [total, videos] = await Promise.all([
      prisma.portfolioVideo.count({ where: { status: 'VERIFIED' } }),
      prisma.portfolioVideo.findMany({
        where: { status: 'VERIFIED' },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          durationSeconds: true,
          createdAt: true,
          artisan: {
            select: {
              id: true,
              specialty: true,
              serviceArea: true,
              bio: true,
              isVerified: true,
              isTrustedBadge: true,
              user: { select: { fullName: true, phone: true } },
            },
          },
        },
      }),
    ]);

    res.json({
      videos: videos.map((video) => ({
        id: video.id,
        durationSeconds: video.durationSeconds,
        createdAt: video.createdAt,
        artisanId: video.artisan.id,
        fullName: video.artisan.user.fullName,
        phone: video.artisan.user.phone,
        specialty: video.artisan.specialty,
        serviceArea: video.artisan.serviceArea,
        bio: video.artisan.bio,
        isVerified: video.artisan.isVerified,
        isTrustedBadge: video.artisan.isTrustedBadge,
      })),
      page,
      limit,
      total,
      hasMore: page * limit < total,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديوهات', details: err.message });
  }
});

router.get('/me', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const profile = await prisma.artisanProfile.findUnique({
      where: { userId: req.userId },
      select: {
        ...publicProfileSelect,
        videos: {
          select: { id: true, mimeType: true, durationSeconds: true, status: true, reviewNote: true, createdAt: true },
          orderBy: { createdAt: 'desc' as const },
        },
        verificationRequests: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, status: true, reviewNote: true, createdAt: true, reviewedAt: true },
        },
      },
    });

    if (!profile) {
      return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
    }

    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الملف', details: err.message });
  }
});

router.put('/me', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const { specialty, bio, serviceArea, availabilityNote, availabilityStatus, locationLat, locationLng } = req.body;

    if (specialty && !SPECIALTIES.includes(specialty)) {
      return res.status(400).json({ error: 'التخصص غير معروف' });
    }
    if (typeof bio === 'string' && bio.length > 500) {
      return res.status(400).json({ error: 'النبذة يجب ألا تتجاوز 500 حرف' });
    }
    if (typeof serviceArea === 'string' && serviceArea.trim().length < 2) {
      return res.status(400).json({ error: 'حدد نطاق الخدمة' });
    }

    const existing = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!existing) {
      return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
    }

    const profile = await prisma.artisanProfile.update({
      where: { userId: req.userId },
      data: {
        ...(specialty ? { specialty } : {}),
        ...(typeof bio === 'string' ? { bio: bio.trim() } : {}),
        ...(typeof serviceArea === 'string' ? { serviceArea: serviceArea.trim() } : {}),
        ...(typeof availabilityNote === 'string' ? { availabilityNote: availabilityNote.trim() } : {}),
        ...(typeof availabilityStatus === 'boolean' ? { availabilityStatus } : {}),
        ...(locationLat !== undefined ? { locationLat: Number(locationLat) } : {}),
        ...(locationLng !== undefined ? { locationLng: Number(locationLng) } : {}),
      },
      select: publicProfileSelect,
    });

    res.json({ message: 'تم حفظ الملف', profile });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر حفظ الملف', details: err.message });
  }
});

router.post('/me/verification', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const nationalId = String(req.body.nationalId || '').trim();
    const fullNameOnId = String(req.body.fullNameOnId || '').trim();

    if (!/^\d{11}$/.test(nationalId)) {
      return res.status(400).json({ error: 'الرقم الوطني يجب أن يكون 11 رقماً' });
    }
    if (fullNameOnId.length < 3) {
      return res.status(400).json({ error: 'اكتب الاسم كما هو في البطاقة' });
    }

    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) {
      return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
    }
    if (profile.verificationStatus === 'PENDING') {
      return res.status(400).json({ error: 'لديك طلب توثيق قيد المراجعة' });
    }
    if (profile.isVerified) {
      return res.status(400).json({ error: 'حسابك موثق بالفعل' });
    }

    await prisma.verificationRequest.create({
      data: {
        artisanId: profile.id,
        nationalId,
        fullNameOnId,
        status: 'PENDING',
      },
    });

    await prisma.artisanProfile.update({
      where: { id: profile.id },
      data: { verificationStatus: 'PENDING', isVerified: false },
    });

    res.status(201).json({
      message: 'تم إرسال طلب التوثيق. سيظهر للإدارة ناتج المراجعة فقط بعد القرار.',
      verificationStatus: 'PENDING',
    });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر إرسال طلب التوثيق', details: err.message });
  }
});

router.post(
  '/me/photos',
  authenticate,
  requireRole('ARTISAN'),
  (req, res, next) => {
    uploadPhoto.single('photo')(req, res, (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'تعذر رفع الصورة' });
      }
      next();
    });
  },
  async (req: AuthRequest, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'اختر صورة للرفع' });
      }

      const profile = await prisma.artisanProfile.findUnique({
        where: { userId: req.userId },
        include: { _count: { select: { portfolioPhotos: true } } },
      });
      if (!profile) {
        fs.unlink(req.file.path, () => undefined);
        return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
      }
      if (profile._count.portfolioPhotos >= MAX_PHOTOS) {
        fs.unlink(req.file.path, () => undefined);
        return res.status(400).json({ error: `الحد الأقصى ${MAX_PHOTOS} صور` });
      }

      const base = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
      const photo = await prisma.portfolioPhoto.create({
        data: {
          artisanId: profile.id,
          url: `${base}/uploads/${req.file.filename}`,
        },
      });

      res.status(201).json({ message: 'تمت إضافة الصورة', photo });
    } catch (err: any) {
      res.status(500).json({ error: 'تعذر حفظ الصورة', details: err.message });
    }
  }
);

router.delete('/me/photos/:photoId', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const photoId = String(req.params.photoId);
    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) {
      return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
    }

    const photo = await prisma.portfolioPhoto.findFirst({
      where: { id: photoId, artisanId: profile.id },
    });
    if (!photo) {
      return res.status(404).json({ error: 'الصورة غير موجودة' });
    }

    await prisma.portfolioPhoto.delete({ where: { id: photo.id } });
    const filename = path.basename(photo.url);
    fs.unlink(path.join(uploadDir, filename), () => undefined);

    res.json({ message: 'تم حذف الصورة' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر حذف الصورة', details: err.message });
  }
});

// رفع فيديو قصير موثق (15-30 ثانية) للمراجعة من الإدارة.
router.post(
  '/me/videos',
  authenticate,
  requireRole('ARTISAN'),
  (req, res, next) => {
    uploadVideo.single('video')(req, res, (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'تعذر رفع الفيديو' });
      }
      next();
    });
  },
  async (req: AuthRequest & { file?: { buffer: Buffer; mimetype: string } }, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'اختر فيديو للرفع' });
      }
      const duration = Math.round(Number(req.body?.durationSeconds));
      if (!Number.isFinite(duration) || duration < 5 || duration > 35) {
        return res.status(400).json({ error: 'مدة الفيديو يجب أن تكون بين 5 و35 ثانية' });
      }

      const profile = await prisma.artisanProfile.findUnique({
        where: { userId: req.userId },
        include: { _count: { select: { videos: true } } },
      });
      if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
      if (profile._count.videos >= MAX_VIDEOS) {
        return res.status(400).json({ error: `الحد الأقصى ${MAX_VIDEOS} فيديوهات` });
      }

      // نرفع ملف الفيديو إلى Supabase Storage ونحفظ مساره في قاعدة البيانات فقط.
      const storagePath = await uploadVideoObject(req.file.buffer, req.file.mimetype, profile.id);

      const video = await prisma.portfolioVideo.create({
        data: {
          id: randomUUID(),
          artisanId: profile.id,
          storagePath,
          mimeType: req.file.mimetype,
          durationSeconds: duration,
          status: 'PENDING',
        },
        select: { id: true, status: true, durationSeconds: true, createdAt: true },
      });

      res.status(201).json({ message: 'تم رفع الفيديو وسيظهر بعد مراجعة الإدارة', video });
    } catch (err: any) {
      res.status(500).json({ error: 'تعذر حفظ الفيديو', details: err.message });
    }
  }
);

router.get('/me/videos', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });
    const videos = await prisma.portfolioVideo.findMany({
      where: { artisanId: profile.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, mimeType: true, durationSeconds: true, status: true, reviewNote: true, createdAt: true },
    });
    res.json({ videos });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديوهات', details: err.message });
  }
});

router.delete('/me/videos/:videoId', authenticate, requireRole('ARTISAN'), async (req: AuthRequest, res: Response) => {
  try {
    const profile = await prisma.artisanProfile.findUnique({ where: { userId: req.userId } });
    if (!profile) return res.status(404).json({ error: 'ملف الحرفي غير موجود' });

    const video = await prisma.portfolioVideo.findFirst({
      where: { id: String(req.params.videoId), artisanId: profile.id },
    });
    if (!video) return res.status(404).json({ error: 'الفيديو غير موجود' });

    await prisma.portfolioVideo.delete({ where: { id: video.id } });
    // نحذف الملف من Supabase Storage أيضاً.
    if (video.storagePath) await removeVideoObject(video.storagePath);
    res.json({ message: 'تم حذف الفيديو' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر حذف الفيديو', details: err.message });
  }
});

// فيديوهات حرفي معيّن (الموثقة فقط) للعرض العام.
router.get('/:id/videos', async (req, res: Response) => {
  try {
    const videos = await prisma.portfolioVideo.findMany({
      where: { artisanId: String(req.params.id), status: 'VERIFIED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, mimeType: true, durationSeconds: true, createdAt: true },
    });
    res.json({ videos });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الفيديوهات', details: err.message });
  }
});

// تقييمات حرفي معيّن للعرض العام.
router.get('/:id/reviews', async (req, res: Response) => {
  try {
    res.json(await listArtisanReviews(String(req.params.id)));
  } catch (err: any) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/:id', async (req, res: Response) => {
  try {
    const profile = await prisma.artisanProfile.findUnique({
      where: { id: String(req.params.id) },
      select: publicProfileSelect,
    });
    if (!profile) {
      return res.status(404).json({ error: 'الحرفي غير موجود' });
    }
    const { _count, ...rest } = profile;
    res.json({ profile: { ...rest, completedJobs: _count.acceptedRequests } });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب ملف الحرفي', details: err.message });
  }
});

export default router;
