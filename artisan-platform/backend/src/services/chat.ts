import { Server } from 'socket.io';
import { prisma } from '../utils/prisma';
import { loadRequestForParty } from '../utils/access';

type ChatMessage = Awaited<ReturnType<typeof prisma.chatMessage.create>>;

export function messagePayload(message: ChatMessage) {
  return {
    id: message.id,
    orderId: message.requestId,
    senderId: message.senderId,
    senderName: message.senderName,
    text: message.text,
    system: message.system,
    createdAt: message.createdAt,
  };
}

// حفظ رسالة في قاعدة البيانات ثم بثّها لغرفة المحادثة.
export async function saveAndBroadcastMessage(
  io: Server | undefined,
  requestId: string,
  data: { senderId: string; senderName: string; text: string; system?: boolean }
) {
  const saved = await prisma.chatMessage.create({
    data: {
      requestId,
      senderId: data.senderId,
      senderName: data.senderName,
      text: data.text,
      system: data.system ?? false,
    },
  });
  io?.to(`chat_${requestId}`).emit('receive_message', messagePayload(saved));
  return saved;
}

// رسالة نظام مؤتمتة (تسعير، تسوية، نزاع...).
export async function systemMessage(io: Server | undefined, requestId: string, text: string) {
  return saveAndBroadcastMessage(io, requestId, {
    senderId: 'system',
    senderName: 'النظام',
    text,
    system: true,
  });
}

// سجل المحادثة الكامل لطرف في الطلب (يُستخدم كدليل في النزاعات).
export async function listMessages(requestId: string, userId: string) {
  await loadRequestForParty(requestId, userId);
  const messages = await prisma.chatMessage.findMany({
    where: { requestId },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  return messages.map(messagePayload);
}

// رسالة نصية من مستخدم، مع التحقق من صلاحيته على الطلب.
export async function sendUserMessage(
  io: Server | undefined,
  requestId: string,
  userId: string,
  text: string
) {
  const clean = text.trim().slice(0, 1000);
  if (!clean) return null;

  const request = await loadRequestForParty(requestId, userId);
  if (request.clientId !== userId && request.artisan?.userId !== userId) {
    return null;
  }

  const sender = await prisma.user.findUnique({
    where: { id: userId },
    select: { fullName: true },
  });

  return saveAndBroadcastMessage(io, requestId, {
    senderId: userId,
    senderName: sender?.fullName ?? 'مستخدم',
    text: clean,
  });
}
