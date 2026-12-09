import fs from 'fs';
import path from 'path';
import multer from 'multer';

export const uploadDir = path.join(process.cwd(), 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

// صور المعرض تُحفظ في الذاكرة ثم تُرفع إلى Supabase Storage (قرص Render مؤقت ويُمسح عند إعادة التشغيل).
export const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    if (!ok) {
      cb(new Error('يُسمح بصور JPG أو PNG أو WEBP فقط'));
      return;
    }
    cb(null, true);
  },
});

// الفيديوهات القصيرة تُحفظ في الذاكرة ثم في قاعدة البيانات (بحد 25 ميجابايت).
export const uploadVideo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.mimetype);
    if (!ok) {
      cb(new Error('يُسمح بفيديو MP4 أو WEBM أو MOV فقط'));
      return;
    }
    cb(null, true);
  },
});

// صورة إشعار الدفع تُحفظ في قاعدة البيانات (خاصة، بلا رابط عام) بحد 3 ميجابايت.
export const uploadReceipt = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    if (!ok) {
      cb(new Error('يُسمح بصورة JPG أو PNG أو WEBP فقط'));
      return;
    }
    cb(null, true);
  },
});

// صور توثيق الهوية (البطاقة + صورة شخصية) تُحفظ في قاعدة البيانات، خاصة بالإدارة، بحد 5 ميجابايت للصورة.
export const uploadIdentity = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    if (!ok) {
      cb(new Error('يُسمح بصور JPG أو PNG أو WEBP فقط'));
      return;
    }
    cb(null, true);
  },
});
