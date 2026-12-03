import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { createServer } from 'http';
import { Server } from 'socket.io';
import authRoutes from './routes/auth.routes';
import requestRoutes from './routes/request.routes';
import artisanRoutes from './routes/artisan.routes';
import adminRoutes from './routes/admin.routes';
import notificationRoutes from './routes/notification.routes';
import pwaRoutes from './routes/pwa.routes';
import { uploadDir } from './utils/upload';
import { runMatchingTick } from './services/matching';
import { releaseDueGuarantees } from './services/settlement';
import { sendUserMessage, systemMessage } from './services/chat';
import { loadRequestForParty } from './utils/access';

dotenv.config();

const app = express();
const httpServer = createServer(app);

const allowedOrigins = [
  'https://team-project-gamma-brown.vercel.app',
  'http://localhost:3000',
  'http://localhost:5173',
];

// إعداد خادم Socket.io للاتصال الفوري
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_ORIGIN || allowedOrigins, // عنوان الواجهة الأمامية
    methods: ['GET', 'POST']
  }
});

// مصادقة اتصال Socket.io بنفس توكن JWT المستخدم في الـ API
io.use((socket, next) => {
  const header = socket.handshake.headers.authorization;
  const token =
    (socket.handshake.auth?.token as string | undefined) ||
    (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  if (!token) return next(new Error('unauthorized'));
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string };
    socket.data.userId = payload.userId;
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});

// إعداد Middlewares
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);
app.use(express.json());

// تخزين io في التطبيق لاستخدامه في ملفات المسارات (Routes)
app.set('io', io);

// ربط المسارات (API Routes)
app.use('/uploads', express.static(uploadDir));
app.use('/api/auth', authRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/artisans', artisanRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/pwa', pwaRoutes);

// إعداد أحداث Socket.io (للاتصال الفوري)
io.on('connection', (socket) => {
  // معرّف المستخدم يأتي من التوكن الموثّق فقط (لا نثق بما يرسله العميل)
  const userId = socket.data.userId as string;
  console.log('🔌 مستخدم متصل:', socket.id, userId);

  // 1. انضمام الحرفي لغرفته الخاصة (تُشتق من التوكن)
  socket.on('join_artisan', () => {
    socket.join(`artisan_${userId}`);
  });

  // 2. الانضمام لغرفة محادثة بعد التأكد أن المستخدم طرف في الطلب
  socket.on('join_chat', async (orderId: string) => {
    try {
      await loadRequestForParty(orderId, userId);
      socket.join(`chat_${orderId}`);
    } catch {
      /* ليس طرفاً في الطلب — نتجاهل */
    }
  });

  // 3. الانضمام لغرفة متابعة الطلب بعد التأكد من الصلاحية
  socket.on('join_request', async (requestId: string) => {
    try {
      await loadRequestForParty(requestId, userId);
      socket.join(`request_${requestId}`);
    } catch {
      /* ليس طرفاً في الطلب — نتجاهل */
    }
  });

  // 4. إرسال رسالة: نعتمد معرّف المرسل من التوكن فقط
  socket.on('send_message', async (data: { orderId: string; text: string }) => {
    try {
      await sendUserMessage(io, data.orderId, userId, data.text ?? '');
    } catch (err) {
      console.error('تعذر حفظ الرسالة', err);
    }
  });

  socket.on('disconnect', () => {
    console.log('مستخدم قطع الاتصال:', socket.id);
  });
});

setInterval(() => {
  runMatchingTick(io).catch((err) => console.error('تعذر تحديث المطابقة', err));
  releaseDueGuarantees()
    .then(async (ids) => {
      for (const requestId of ids) {
        // رسالة نظام محفوظة في قاعدة البيانات (وليست مجرد بثّ)
        await systemMessage(io, requestId, 'مرّت 72 ساعة، فتم تحرير الضمان للحرفي واكتملت الخدمة');
        io.to(`chat_${requestId}`).emit('settlement_update', { requestId, paymentStatus: 'RELEASED', requestStatus: 'COMPLETED' });
        io.to(`request_${requestId}`).emit('request_update', { requestId, paymentStatus: 'RELEASED' });
      }
    })
    .catch((err) => console.error('تعذر تحرير الضمانات', err));
}, 15000);

// تشغيل الخادم
const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});