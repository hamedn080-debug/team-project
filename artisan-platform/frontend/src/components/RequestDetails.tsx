'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Details = { serviceType: string; description: string };
type Photo = { id: string; url: string };

// تفاصيل المشكلة + الصور اللي رفعها العميل، تظهر للطرفين في صفحة المحادثة بعد قبول الطلب.
export default function RequestDetails({ requestId }: { requestId: string }) {
  const [details, setDetails] = useState<Details | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    api
      .get(`/requests/${requestId}`)
      .then(({ data }) => setDetails(data.request))
      .catch(() => undefined);
    api
      .get(`/requests/${requestId}/photos`)
      .then(({ data }) => setPhotos(data.photos || []))
      .catch(() => undefined);
  }, [requestId]);

  useEffect(() => {
    if (viewing === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewing(null);
      if (e.key === 'ArrowLeft') setViewing((v) => (v === null ? v : (v + 1) % photos.length));
      if (e.key === 'ArrowRight') setViewing((v) => (v === null ? v : (v - 1 + photos.length) % photos.length));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewing, photos.length]);

  if (!details) return null;

  return (
    <section className="mx-4 mt-4 rounded-2xl border border-line bg-card p-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-right"
        aria-expanded={open}
      >
        <span className="font-bold text-ink-strong">تفاصيل المشكلة: {details.serviceType}</span>
        <span className="text-xs text-muted">{open ? 'إخفاء ▲' : 'عرض ▼'}</span>
      </button>

      {open && (
        <>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-ink">
            {details.description || 'ما في وصف'}
          </p>
          {photos.length > 0 && (
            <>
              <p className="mt-3 mb-2 text-xs font-bold text-muted">📷 صور المشكلة ({photos.length})</p>
              <div className="grid grid-cols-4 gap-2">
                {photos.map((photo, i) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setViewing(i)}
                    className="aspect-square overflow-hidden !rounded-xl border border-line p-0"
                    aria-label={`عرض الصورة ${i + 1}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.url} alt={`صورة المشكلة ${i + 1}`} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {viewing !== null && photos[viewing] && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setViewing(null)}
          role="dialog"
          aria-label="عرض الصورة"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photos[viewing].url}
            alt={`صورة المشكلة ${viewing + 1}`}
            className="max-h-full max-w-full rounded-lg object-contain"
          />
          <button
            type="button"
            onClick={() => setViewing(null)}
            className="absolute left-4 top-4 flex h-10 w-10 items-center justify-center !rounded-full bg-white/15 text-xl text-white"
            aria-label="إغلاق"
          >
            ✕
          </button>
          {photos.length > 1 && (
            <p className="absolute bottom-6 text-sm text-white/80">
              {viewing + 1} / {photos.length}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
