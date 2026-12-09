import { Router, Response } from 'express';
import { authenticate, AuthRequest } from '../middlewares/auth';
import { AccessError } from '../utils/access';
import { uploadIdentity } from '../utils/upload';
import { getMyVerification, submitIdentity } from '../services/verification';

const router = Router();

function sendError(res: Response, err: any, fallback: string) {
  if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  return res.status(500).json({ error: fallback, details: err?.message });
}

router.get('/me', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await getMyVerification(req.userId!));
  } catch (err: any) {
    sendError(res, err, 'تعذر جلب حالة التوثيق');
  }
});

// طلب توثيق الهوية: الحقول idImage (البطاقة/الرقم الوطني) و selfie (صورة شخصية) و fullNameOnId.
router.post(
  '/identity',
  authenticate,
  (req, res, next) => {
    uploadIdentity.fields([
      { name: 'idImage', maxCount: 1 },
      { name: 'selfie', maxCount: 1 },
    ])(req, res, (err: any) => {
      if (err) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'حجم الصورة أكبر من 5 ميجابايت' : err.message;
        return res.status(400).json({ error: message || 'تعذر رفع الصور' });
      }
      next();
    });
  },
  async (req: AuthRequest, res: Response) => {
    try {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const verification = await submitIdentity(
        req.userId!,
        req.body?.fullNameOnId,
        files.idImage?.[0],
        files.selfie?.[0]
      );
      res.status(201).json({ message: 'تم إرسال طلب التوثيق. الإدارة بتراجعو قريب', verification });
    } catch (err: any) {
      sendError(res, err, 'تعذر إرسال طلب التوثيق');
    }
  }
);

export default router;
