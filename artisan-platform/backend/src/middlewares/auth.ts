import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

// تمديد واجهة Request لتشمل بيانات المستخدم
export interface AuthRequest extends Request {
  userId?: string;
  role?: string;
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  // 1. جلب التوكن من الهيدر (Header)
  const token = req.headers.authorization?.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ error: 'غير مصرح، يرجى تسجيل الدخول' });
  }

  try {
    // 2. التحقق من صحة التوكن وفك تشفيره
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string; role: string };
    
    // 3. حفظ بيانات المستخدم في الطلب لاستخدامها لاحقاً
    req.userId = decoded.userId;
    req.role = decoded.role;
    
    // 4. السماح بالمرور للخطوة التالية
    next();
  } catch (err) {
    return res.status(401).json({ error: 'التوكن غير صالح أو منتهي الصلاحية' });
  }
};

export const requireRole = (...roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.role || !roles.includes(req.role)) {
      return res.status(403).json({ error: 'ليست لديك صلاحية لهذا الإجراء' });
    }
    next();
  };
};
// مصادقة اختيارية: تقرأ التوكن إن وُجد وكان صالحاً، ولا ترفض الطلب بدونه.
export const optionalAuth = (req: AuthRequest, _res: Response, next: NextFunction) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string; role: string };
      req.userId = decoded.userId;
      req.role = decoded.role;
    } catch {
      // توكن غير صالح: نعامله كزائر
    }
  }
  next();
};
