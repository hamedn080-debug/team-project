import { Router, Response } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, AuthRequest } from '../middlewares/auth';

const router = Router();

// إشعارات المستخدم الحالي مع عدد غير المقروء.
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const [notifications, unreadCount] = await Promise.all([
      prisma.appNotification.findMany({
        where: { userId: req.userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.appNotification.count({ where: { userId: req.userId, readAt: null } }),
    ]);
    res.json({ notifications, unreadCount });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر جلب الإشعارات', details: err.message });
  }
});

router.post('/read-all', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.appNotification.updateMany({
      where: { userId: req.userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ message: 'تم تعليم كل الإشعارات كمقروءة' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر تحديث الإشعارات', details: err.message });
  }
});

router.post('/:id/read', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.appNotification.updateMany({
      where: { id: String(req.params.id), userId: req.userId },
      data: { readAt: new Date() },
    });
    res.json({ message: 'تم التعليم كمقروء' });
  } catch (err: any) {
    res.status(500).json({ error: 'تعذر تحديث الإشعار', details: err.message });
  }
});

export default router;
