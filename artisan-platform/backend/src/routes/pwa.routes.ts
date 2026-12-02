import { randomUUID } from 'crypto';
import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, AuthRequest } from '../middlewares/auth';

const router = Router();

// تسجيل تثبيت تطبيق PWA على شاشة المستخدم الرئيسية (لمؤشر نسبة التثبيت).
router.post('/install', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.pwaInstall.upsert({
      where: { userId: req.userId! },
      update: {},
      create: { id: randomUUID(), userId: req.userId! },
    });
    res.status(201).json({ message: 'تم تسجيل التثبيت' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر تسجيل التثبيت', details: err.message });
  }
});

export default router;
