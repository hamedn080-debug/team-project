'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';

type Verification = {
  email: string | null;
  emailVerified: boolean;
  identityStatus: string;
  latest: { status: string; reviewNote: string; createdAt: string; reviewedAt: string | null } | null;
  mailConfigured: boolean;
};

const STATUS: Record<string, { label: string; className: string }> = {
  NONE: { label: 'غير موثّق', className: 'bg-sand text-ink' },
  PENDING: { label: 'قيد المراجعة', className: 'bg-amber-100 text-amber-800' },
  VERIFIED: { label: 'موثّق', className: 'bg-green-100 text-green-800' },
  REJECTED: { label: 'مرفوض — تقدر ترسل من جديد', className: 'bg-rose-100 text-rose-700' },
};

const inputClass =
  'w-full rounded-xl border border-line bg-card p-3 text-ink focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none';

export default function VerifyPage() {
  const router = useRouter();
  const [state, setState] = useState<Verification | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [fullNameOnId, setFullNameOnId] = useState('');
  const [idImage, setIdImage] = useState<File | null>(null);
  const [selfie, setSelfie] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/verification/me');
      setState(data);
      if (data.email) setEmail(data.email);
    } catch (err: any) {
      setMessage({ text: err.response?.data?.error || 'تعذر تحميل حالة التوثيق', error: true });
    }
  }, []);

  useEffect(() => {
    if (!localStorage.getItem('token')) {
      router.push('/login');
      return;
    }
    load();
  }, [router, load]);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ text: await action(), error: false });
    } catch (err: any) {
      setMessage({ text: err.response?.data?.error || 'حصل خطأ، حاول تاني', error: true });
    } finally {
      setBusy(false);
    }
  };

  const sendCode = () =>
    run(async () => {
      const { data } = await api.post('/verification/email/send-code', { email });
      setCodeSent(true);
      return data.message;
    });

  const confirmCode = () =>
    run(async () => {
      const { data } = await api.post('/verification/email/verify', { code });
      setState(data.verification);
      setCode('');
      setCodeSent(false);
      return data.message;
    });

  const submitIdentity = () =>
    run(async () => {
      const body = new FormData();
      body.append('fullNameOnId', fullNameOnId);
      if (idImage) body.append('idImage', idImage);
      if (selfie) body.append('selfie', selfie);
      const { data } = await api.post('/verification/identity', body);
      setState(data.verification);
      setIdImage(null);
      setSelfie(null);
      return data.message;
    });

  if (!state) {
    return (
      <main className="min-h-screen bg-surface p-4 text-ink" dir="rtl">
        <p className="py-16 text-center text-muted">{message?.text || 'جاري التحميل...'}</p>
      </main>
    );
  }

  const status = STATUS[state.identityStatus] || STATUS.NONE;
  const canSubmit = state.emailVerified && (state.identityStatus === 'NONE' || state.identityStatus === 'REJECTED');

  return (
    <main className="min-h-screen bg-surface p-4 pb-24 text-ink" dir="rtl">
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink-strong">توثيق الحساب</h1>
        <button onClick={() => router.back()} className="rounded-xl border border-line bg-card px-3 py-1.5 text-sm">
          رجوع
        </button>
      </header>

      <section className="mb-4 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold text-ink-strong">حالة التوثيق</h2>
          <span className={`rounded-full px-3 py-1 text-sm ${status.className}`}>{status.label}</span>
        </div>
        <p className="mt-2 text-sm text-muted">
          التوثيق اختياري، لكنو بيزيد ثقة الطرف التاني فيك. بيتم في خطوتين: تأكيد Gmail، وبعدو صورة البطاقة وصورتك الشخصية.
        </p>
        {state.identityStatus === 'REJECTED' && state.latest?.reviewNote && (
          <p className="mt-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">سبب الرفض: {state.latest.reviewNote}</p>
        )}
      </section>

      {message && (
        <p className={`mb-4 rounded-2xl p-3 text-sm ${message.error ? 'bg-rose-100 text-rose-700' : 'bg-green-100 text-green-800'}`}>
          {message.text}
        </p>
      )}

      <section className="mb-4 space-y-3 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold text-ink-strong">1. حساب Gmail</h2>
          {state.emailVerified && <span className="rounded-full bg-green-100 px-3 py-1 text-xs text-green-800">✓ مؤكَّد</span>}
        </div>
        {state.emailVerified ? (
          <p className="text-sm">{state.email}</p>
        ) : !state.mailConfigured ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            تأكيد الإيميل غير متاح حالياً لأن خدمة إرسال الإيميل لم تُفعَّل بعد في المنصة.
          </p>
        ) : (
          <>
            <input
              type="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@gmail.com"
              className={inputClass}
            />
            <button
              onClick={sendCode}
              disabled={busy || !email.trim()}
              className="w-full rounded-xl bg-primary py-3 font-bold text-white disabled:opacity-50"
            >
              {codeSent ? 'إرسال كود جديد' : 'إرسال كود التأكيد'}
            </button>
            {codeSent && (
              <>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  dir="ltr"
                  placeholder="الكود (6 أرقام)"
                  className={`${inputClass} text-center tracking-widest`}
                />
                <button
                  onClick={confirmCode}
                  disabled={busy || code.length !== 6}
                  className="w-full rounded-xl bg-accent py-3 font-bold text-white disabled:opacity-50"
                >
                  تأكيد الكود
                </button>
                <p className="text-xs text-muted">الكود صالح 10 دقائق. لو ما لقيتو، شوف مجلد الرسائل غير المرغوبة (Spam).</p>
              </>
            )}
          </>
        )}
      </section>

      <section className={`space-y-3 rounded-2xl border border-line bg-card p-4 shadow-sm ${state.emailVerified ? '' : 'opacity-60'}`}>
        <h2 className="font-bold text-ink-strong">2. صورة البطاقة والصورة الشخصية</h2>
        {!state.emailVerified && <p className="text-sm text-muted">أكّد حساب Gmail أولاً.</p>}
        {state.identityStatus === 'PENDING' && (
          <p className="text-sm text-amber-800">طلبك وصل الإدارة وقيد المراجعة. بيوصلك إشعار بالنتيجة.</p>
        )}
        {state.identityStatus === 'VERIFIED' && <p className="text-sm text-green-800">حسابك موثّق.</p>}
        {canSubmit && (
          <>
            <input
              value={fullNameOnId}
              onChange={(e) => setFullNameOnId(e.target.value)}
              placeholder="الاسم كما هو في البطاقة"
              className={inputClass}
            />
            <label className="block text-sm">
              <span className="mb-1 block font-medium">صورة البطاقة أو الرقم الوطني</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setIdImage(e.target.files?.[0] || null)}
                className="w-full text-sm"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">صورتك الشخصية (وشّك واضح)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="user"
                onChange={(e) => setSelfie(e.target.files?.[0] || null)}
                className="w-full text-sm"
              />
            </label>
            <button
              onClick={submitIdentity}
              disabled={busy || fullNameOnId.trim().length < 3 || !idImage || !selfie}
              className="w-full rounded-xl bg-accent py-3 font-bold text-white disabled:opacity-50"
            >
              إرسال طلب التوثيق
            </button>
            <p className="text-xs text-muted">
              الصور بتشوفها الإدارة بس، وما بتظهر لأي مستخدم تاني. الحد الأقصى 5 ميجابايت للصورة.
            </p>
          </>
        )}
      </section>
    </main>
  );
}
