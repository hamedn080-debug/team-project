import { Server } from 'socket.io';
import { prisma } from '../utils/prisma';

export const WAVE_MS = 3 * 60 * 1000;
export const URGENT_MS = 6 * 60 * 1000;
export const CANCEL_MS = 15 * 60 * 1000;
const WAVE_SIZE = 3;

const busy = new Set<string>();

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const earth = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(a));
}

export async function offerNextWave(requestId: string, io?: Server) {
  if (busy.has(requestId)) return;
  busy.add(requestId);
  try {
    const request = await prisma.serviceRequest.findUnique({
      where: { id: requestId },
      include: { offers: true },
    });
    if (!request) return;
    if (request.status !== 'SEARCHING' && request.status !== 'URGENT') return;

    const age = Date.now() - request.createdAt.getTime();
    if (age >= CANCEL_MS) {
      await prisma.serviceRequest.update({
        where: { id: requestId },
        data: { status: 'CANCELLED' },
      });
      await prisma.requestOffer.updateMany({
        where: { requestId, status: 'OFFERED' },
        data: { status: 'EXPIRED' },
      });
      io?.to(`request_${requestId}`).emit('request_update', { requestId, status: 'CANCELLED' });
      return;
    }

    const urgent = age >= URGENT_MS;
    if (urgent && !request.urgent && request.status === 'SEARCHING') {
      await prisma.serviceRequest.update({
        where: { id: requestId },
        data: { urgent: true, status: 'URGENT' },
      });
      io?.to(`request_${requestId}`).emit('request_update', { requestId, status: 'URGENT', urgent: true });
    }

    const stillOpen = request.offers.some(
      (offer) => offer.status === 'OFFERED' && offer.expiresAt.getTime() > Date.now()
    );
    if (stillOpen) return;
    const excluded = request.offers.map((offer) => offer.artisanId);
    const artisans = await prisma.artisanProfile.findMany({
      where: {
        specialty: request.serviceType,
        availabilityStatus: true,
        ...(excluded.length ? { id: { notIn: excluded } } : {}),
      },
    });

    const ranked = artisans
      .map((artisan) => {
        const distance = distanceKm(
          request.locationLat,
          request.locationLng,
          artisan.locationLat,
          artisan.locationLng
        );
        const distanceScore = 1 / (1 + distance);
        const trust = Math.min(Math.max(artisan.trustScore, 0), 100) / 100;
        const verified = artisan.isVerified ? 1 : 0;
        return { artisan, distance, score: 0.45 * distanceScore + 0.35 * trust + 0.2 * verified };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, WAVE_SIZE);

    if (ranked.length === 0) {
      if (urgent && !request.urgent) {
        await prisma.serviceRequest.update({
          where: { id: requestId },
          data: { urgent: true, status: 'URGENT' },
        });
      }
      io?.to(`request_${requestId}`).emit('request_update', {
        requestId,
        status: urgent ? 'URGENT' : request.status,
        urgent,
        waiting: true,
      });
      return;
    }

    const wave = request.wave + 1;
    const expiresAt = new Date(Date.now() + WAVE_MS);
    await prisma.$transaction([
      prisma.serviceRequest.update({
        where: { id: requestId },
        data: { wave, urgent, status: urgent ? 'URGENT' : 'SEARCHING' },
      }),
      ...ranked.map(({ artisan }) =>
        prisma.requestOffer.create({
          data: {
            requestId,
            artisanId: artisan.id,
            wave,
            status: 'OFFERED',
            expiresAt,
          },
        })
      ),
    ]);

    for (const { artisan, distance } of ranked) {
      io?.to(`artisan_${artisan.userId}`).emit('new_request', {
        requestId,
        serviceType: request.serviceType,
        description: request.description,
        locationLat: request.locationLat,
        locationLng: request.locationLng,
        budget: request.budget,
        expiresAt: expiresAt.toISOString(),
        wave,
        urgent,
        distanceKm: Math.round(distance * 10) / 10,
      });
    }

    io?.to(`request_${requestId}`).emit('request_update', {
      requestId,
      status: urgent ? 'URGENT' : 'SEARCHING',
      wave,
      urgent,
      offered: ranked.length,
      expiresAt: expiresAt.toISOString(),
    });
  } finally {
    busy.delete(requestId);
  }
}

export async function runMatchingTick(io?: Server) {
  const now = new Date();
  const expired = await prisma.requestOffer.findMany({
    where: { status: 'OFFERED', expiresAt: { lte: now } },
    include: { artisan: { select: { userId: true } } },
  });

  if (expired.length > 0) {
    await prisma.requestOffer.updateMany({
      where: { id: { in: expired.map((offer) => offer.id) } },
      data: { status: 'EXPIRED' },
    });
    for (const offer of expired) {
      io?.to(`artisan_${offer.artisan.userId}`).emit('offer_expired', { requestId: offer.requestId });
      io?.to(`request_${offer.requestId}`).emit('request_update', { requestId: offer.requestId });
    }
  }

  const active = await prisma.serviceRequest.findMany({
    where: { status: { in: ['SEARCHING', 'URGENT'] } },
    select: { id: true },
  });
  for (const item of active) {
    await offerNextWave(item.id, io);
  }
}
