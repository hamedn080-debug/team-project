'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

type Meta = { duration: number; width: number; height: number };

export default function UploadVideoPage() {
  const router = useRouter();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'success'>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!localStorage.getItem('token') || !stored) {
      router.push('/login');
      return;
    }
    try {
      if (JSON.parse(stored).role !== 'ARTISAN') router.push('/');
    } catch {
      router.push('/login');
    }
  }, [router]);

  // نقرأ مدة الفيديو وأبعاده من الملف المختار (قبل الرفع)
  const pickFile = (picked: File) => {
    setError('');
    setStatus('idle');
    setProgress(0);
    const url = URL.createObjectURL(picked);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      setFile(picked);
      setMeta({
        duration: Math.round(el.duration),
        width: el.videoWidth,
        height: el.videoHeight,
      });
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      setFile(null);
      setMeta(null);
      setError('تعذر قراءة الفيديو. جرّب ملفاً بصيغة mp4.');
    };
    el.src = url;
  };

  const isPortrait = meta ? meta.height >= meta.width : true;
  const badDuration = meta ? meta.duration < 5 || meta.duration > 35 : false;
  const canUpload = Boolean(file) && Boolean(meta) && isPortrait && !badDuration && status !== 'uploading';

  const upload = async () => {
    if (!file || !meta) return;
    // نفس حد السيرفر: نرفض الملف الكبير قبل ما يضيّع وقت الرفع
    if (file.size > 25 * 1024 * 1024) {
      setError(`حجم الفيديو ${(file.size / 1024 / 1024).toFixed(1)} ميجابايت، والحد الأقصى 25. صوّر فيديو أقصر أو بجودة أقل.`);
      return;
    }
    const body = new FormData();
    body.append('video', file);
    body.append('durationSeconds', String(meta.duration));
    setStatus('uploading');
    setProgress(0);
    setError('');
    try {
      await api.post('/artisans/me/videos', body, {
        onUploadProgress: (evt) => {
          const total = evt.total || evt.loaded;
          setProgress(Math.min(100, Math.round((evt.loaded / total) * 100)));
        },
      });
      setProgress(100);
      setStatus('success');
      toast('تم رفع الفيديو بنجاح');
    } catch (err: any) {
      setStatus('idle');
      const data = err.response?.data;
      setError(
        data?.error
          ? data.details
            ? `${data.error}: ${data.details}`
            : data.error
          : err.response
            ? `حصل خطأ (${err.response.status})، حاول تاني`
            : 'انقطع الاتصال أثناء الرفع. اتأكد من النت وحاول تاني'
      );
      toast('حصل خطأ، حاول تاني', 'error');
    }
  };

  const reset = () => {
    setFile(null);
    setMeta(null);
    setStatus('idle');
    setProgress(0);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <main className="min-h-screen bg-surface p-4 text-ink">
      <header className="mb-4 flex items-center gap-3">
        <button
          onClick={() => router.push('/videos')}
          className="rounded-xl bg-card border border-line px-3 py-1.5 text-sm shadow-sm"
        >
          ← الفيديوهات
        </button>
        <h1 className="font-bold text-primary">ارفع فيديو</h1>
      </header>

      <div className="mx-auto max-w-md rounded-3xl bg-card border border-line p-5 shadow">
        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) pickFile(picked);
          }}
        />

        <button
          onClick={() => inputRef.current?.click()}
          disabled={status === 'uploading'}
          className="w-full rounded-2xl bg-gold py-5 text-lg font-bold text-primary shadow"
        >
          ارفع فيديو
        </button>

        <p className="mt-3 text-center text-sm text-muted">
          الفيديو لازم يكون بين 5 و35 ثانية، وبالطول
        </p>

        {file && meta && (
          <div className="mt-4 rounded-2xl border border-line bg-surface p-4 text-sm">
            <p className="truncate font-medium">{file.name}</p>
            <p className="mt-1 text-muted">
              المدة: {meta.duration} ثانية — المقاس:{' '}
              {isPortrait ? 'طولي ✓' : `${meta.width}×${meta.height} (لازم يكون طولي)`}
            </p>
            {badDuration && <p className="mt-1 text-rose-600">مدة الفيديو لازم تكون بين 5 و35 ثانية</p>}
          </div>
        )}

        {status === 'uploading' && (
          <div className="mt-4">
            <div className="h-3 w-full overflow-hidden rounded-full bg-sand">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 text-center text-sm text-muted">جاري الرفع... {progress}%</p>
          </div>
        )}

        {status === 'success' && (
          <div className="mt-4 rounded-2xl bg-green-100 p-4 text-center">
            <p className="font-bold text-green-800">✓ تم الرفع بنجاح</p>
            <p className="mt-1 text-xs text-muted">سيظهر في صفحة الفيديوهات بعد مراجعة الإدارة</p>
          </div>
        )}

        {error && (
          <p className="mt-4 rounded-2xl bg-rose-50 p-3 text-center text-sm text-rose-700">{error}</p>
        )}

        <div className="mt-4 flex gap-2">
          {canUpload && (
            <button onClick={upload} className="flex-1 rounded-2xl bg-primary py-3.5 font-bold text-white">
              تأكيد الرفع
            </button>
          )}
          {status === 'success' ? (
            <>
              <button onClick={reset} className="flex-1 rounded-2xl border border-line py-3.5 font-bold">
                ارفع فيديو آخر
              </button>
              <button
                onClick={() => router.push('/videos')}
                className="flex-1 rounded-2xl bg-primary py-3.5 font-bold text-white"
              >
                شوف الفيديوهات
              </button>
            </>
          ) : (
            file &&
            status !== 'uploading' && (
              <button onClick={reset} className="rounded-2xl border border-line px-5 py-3.5 font-bold">
                إلغاء
              </button>
            )
          )}
        </div>
      </div>
    </main>
  );
}
