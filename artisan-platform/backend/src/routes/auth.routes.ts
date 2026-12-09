import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../utils/prisma';
import { passwordProblem } from '../utils/password';

const router = Router();

// مسار إنشاء حساب جديد
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { fullName, phone, password, role } = req.body;
    const allowedRoles = ['CLIENT', 'ARTISAN', 'ADMIN'];
    const selectedRole = allowedRoles.includes(role) ? role : 'CLIENT';

    if (!String(fullName || '').trim() || !String(phone || '').trim()) {
      return res.status(400).json({ error: 'الاسم ورقم الهاتف مطلوبان' });
    }
    const weak = passwordProblem(password);
    if (weak) {
      return res.status(400).json({ error: weak });
    }
    if (req.body.confirmPassword !== undefined && req.body.confirmPassword !== password) {
      return res.status(400).json({ error: 'كلمة المرور وتأكيدها غير متطابقين' });
    }

    if (selectedRole === 'ADMIN') {
      const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
      if (adminCount > 0) {
        return res.status(403).json({ error: 'يوجد حساب إدارة بالفعل. لا يمكن إنشاء حساب آخر من صفحة التسجيل.' });
      }
    }

    // 1. التأكد أن رقم الهاتف غير مسجل مسبقاً
    const existingUser = await prisma.user.findUnique({ where: { phone } });
    if (existingUser) {
      return res.status(400).json({ error: 'رقم الهاتف مسجل مسبقاً' });
    }

    // 2. تشفير كلمة المرور
    const passwordHash = await bcrypt.hash(password, 10);

    // 3. حفظ المستخدم في قاعدة البيانات (مع إنشاء ملف الحرفي إذا كان دوره ARTISAN)
    const user = await prisma.user.create({
      data: {
        fullName,
        phone,
        passwordHash,
        role: selectedRole,
        ...(selectedRole === 'ARTISAN' && {
          artisanProfile: {
            create: {
              specialty: 'كهربائي', // تخصص افتراضي (يمكنك تغييره)
              locationLat: 15.5,
              locationLng: 32.5,
            }
          }
        })
      },
    });

    // 4. إنشاء توكن (Token) للمستخدم
    const token = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'تم إنشاء الحساب بنجاح',
      token,
      user: { id: user.id, fullName: user.fullName, role: user.role }
    });
  } catch (error: any) {
    console.error(error);
    res.status(500).json({ error: 'حدث خطأ أثناء التسجيل', details: error.message });
  }
});

// مسار تسجيل الدخول
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { phone, password } = req.body;

    // 1. البحث عن المستخدم
    const user = await prisma.user.findUnique({ where: { phone } });
    if (!user) {
      return res.status(401).json({ error: 'رقم الهاتف أو كلمة المرور غير صحيحة' });
    }

    // 2. التحقق من كلمة المرور
    const isValidPassword = await bcrypt.compare(password, user.passwordHash);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'رقم الهاتف أو كلمة المرور غير صحيحة' });
    }

    // 3. إنشاء توكن جديد
    const token = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' }
    );

    res.json({
      message: 'تم تسجيل الدخول بنجاح',
      token,
      user: { id: user.id, fullName: user.fullName, role: user.role }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'حدث خطأ أثناء تسجيل الدخول' });
  }
});

export default router;