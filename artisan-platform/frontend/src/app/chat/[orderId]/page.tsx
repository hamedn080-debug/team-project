'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { io } from 'socket.io-client';
import RequestDetails from '@/components/RequestDetails';
import { api, API_ORIGIN } from '@/lib/api';

type Proposal = {
  id: string;
  amount: number;
  note: string;
  status: string;
  proposerId: string;
  proposerName: string;
  createdAt: string;
  mine: boolean;
};

type Negotiation = {
  status: string;
  cancelKind: string;
  cancelReason: string;
  cancelledById: string | null;
  budget: number | null;
  agreedPrice: number | null;
  priceLockedAt: string | null;
  locked: boolean;
  proposals: Proposal[];
};

type Settlement = {
  requestId: string;
  requestStatus: string;
  agreedPrice: number | null;
  method: string | null;
  methodLabel: string | null;
  paymentStatus: string;
  ackStatement: string | null;
  clientAcknowledged: boolean;
  artisanAcknowledged: boolean;
  electronicRef: string;
  hasReceipt: boolean;
  paymentClaimedAt: string | null;
  paymentConfirmedAt: string | null;
  settledAt: string | null;
};

type ReviewState = {
  status: string;
  canReview: boolean;
  myReview: { stars: number; comment: string } | null;
  counterpartReviewed: boolean;
  reviews: { id: string; reviewerName: string; stars: number; comment: string }[];
};

type DisputeState = {
  paymentStatus: string;
  dispute: {
    id: string;
    reason: string;
    categoryLabel: string;
    status: string;
    decision: string | null;
    decisionLabel: string;
    decisionNote: string | null;
    deadlineAt: string;
    resolvedAt: string | null;
  } | null;
};

const PAYMENT_LABEL: Record<string, string> = {
  UNSET: 'لم تُحدَّد طريقة الدفع بعد',
  PENDING_ACK: 'بانتظار إقرار الطرفين',
  ACKNOWLEDGED: 'بانتظار الدفع',
  AWAITING_CONFIRMATION: 'بانتظار تأكيد الحرفي للاستلام',
  PAID: 'استلم الحرفي المبلغ واكتملت الخدمة',
  DISPUTED: 'موقوف بسبب نزاع مفتوح',
  // حالات قديمة من نظام الضمان الملغى
  HELD: 'محجوز (نظام قديم)',
  RELEASED: 'اكتملت الخدمة',
  REFUNDED: 'أُعيد المبلغ للعميل',
};

const DISPUTE_CATEGORIES = [
  { id: 'WORK_NOT_DONE', label: 'الشغل لم يُنفَّذ' },
  { id: 'WORK_QUALITY', label: 'مشكلة في جودة الشغل' },
  { id: 'PAYMENT_NOT_RECEIVED', label: 'مشكلة في الدفع' },
  { id: 'OTHER', label: 'سبب آخر' },
];

// صورة إشعار الدفع تُجلب بالتوكن (ليست رابطاً عاماً) وتُعرض من الذاكرة.
function ReceiptImage({ url }: { url: string }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = '';
    api
      .get(url, { responseType: 'blob' })
      .then(({ data }) => {
        objectUrl = URL.createObjectURL(data);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  if (failed) return <p className="text-xs text-rose-700">تعذر تحميل صورة الإشعار</p>;
  if (!src) return <p className="text-xs text-muted">جاري تحميل صورة الإشعار...</p>;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt="صورة إشعار الدفع" className="w-full max-h-72 object-contain rounded-lg border border-line bg-white" />
    </a>
  );
}

const money = (value: number) => `${Number(value).toLocaleString('ar-SD')} جنيه`;

// يُحدّد إن كان العرض صادراً من المستخدم الحالي (يُقرأ من التخزين المحلي لتفادي إعادة التهيئة).
function currentUserId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return JSON.parse(localStorage.getItem('user') || '{}').id || '';
  } catch {
    return '';
  }
}

const applyMine = (state: Negotiation): Negotiation => ({
  ...state,
  proposals: state.proposals.map((proposal) => ({ ...proposal, mine: proposal.proposerId === currentUserId() })),
});

function ChatContent() {
  const { orderId } = useParams();
  const router = useRouter();
  const [messages, setMessages] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [socket, setSocket] = useState<any>(null);
  const [negotiation, setNegotiation] = useState<Negotiation | null>(null);
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [dispute, setDispute] = useState<DisputeState | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [notReceivedReason, setNotReceivedReason] = useState('');
  const [showNotReceived, setShowNotReceived] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [disputeCategory, setDisputeCategory] = useState('WORK_NOT_DONE');
  const [stars, setStars] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState<any>({});

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (stored) setUser(JSON.parse(stored));
  }, []);

  const loadSettlement = useCallback(async () => {
    try {
      const { data } = await api.get(`/requests/${orderId}/settlement`);
      setSettlement(data);
    } catch {
      setSettlement(null);
    }
  }, [orderId]);

  const loadReview = useCallback(async () => {
    try {
      const { data } = await api.get(`/requests/${orderId}/reviews`);
      setReview(data);
    } catch {
      setReview(null);
    }
  }, [orderId]);

  const loadDispute = useCallback(async () => {
    try {
      const { data } = await api.get(`/requests/${orderId}/disputes`);
      setDispute(data);
    } catch {
      setDispute(null);
    }
  }, [orderId]);

  const loadMessages = useCallback(async () => {
    try {
      const { data } = await api.get(`/requests/${orderId}/messages`);
      setMessages(data.messages);
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر تحميل سجل المحادثة');
    }
  }, [orderId]);

  const loadNegotiation = useCallback(async () => {
    try {
      const { data } = await api.get(`/requests/${orderId}/price`);
      setNegotiation(applyMine(data));
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر تحميل المفاوضة');
    }
  }, [orderId]);

  useEffect(() => {
    if (!localStorage.getItem('token')) {
      router.push('/login');
      return;
    }

    loadNegotiation();

    loadMessages();
    loadSettlement();
    loadReview();
    loadDispute();

    const s = io(API_ORIGIN, { auth: { token: localStorage.getItem('token') || '' } });
    setSocket(s);
    s.emit('join_chat', orderId);
    s.on('receive_message', (msg: any) => setMessages((prev) => [...prev, msg]));
    s.on('price_update', (state: Negotiation) => {
      setNegotiation(applyMine(state));
      loadSettlement();
    });
    s.on('settlement_update', () => {
      loadSettlement();
      loadDispute();
      loadReview();
    });
    s.on('dispute_update', () => {
      loadDispute();
      loadSettlement();
    });
    s.on('request_update', () => {
      loadNegotiation();
      loadSettlement();
      loadReview();
    });
    return () => {
      s.disconnect();
    };
  }, [orderId, router, loadNegotiation, loadMessages, loadSettlement, loadReview, loadDispute]);

  const sendMessage = () => {
    if (!text.trim() || !socket) return;
    socket.emit('send_message', { orderId, senderId: user.id, text });
    setText('');
  };

  const propose = async () => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/price`, { amount: Number(amount), note });
      setNegotiation(applyMine(data.negotiation));
      setAmount('');
      setNote('');
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر إرسال العرض');
    } finally {
      setBusy(false);
    }
  };

  const respond = async (proposalId: string, accept: boolean) => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/price/${proposalId}/${accept ? 'accept' : 'reject'}`);
      setNegotiation(applyMine(data.negotiation));
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر حفظ الرد');
    } finally {
      setBusy(false);
    }
  };

  const chooseMethod = async (method: string) => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/settlement`, { method });
      setSettlement(data.settlement);
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر اختيار طريقة التسوية');
    } finally {
      setBusy(false);
    }
  };

  const acknowledge = async () => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/settlement/acknowledge`);
      setSettlement(data.settlement);
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر حفظ الإقرار');
    } finally {
      setBusy(false);
    }
  };

  const confirmPay = async () => {
    setBusy(true);
    setNotice('');
    try {
      const form = new FormData();
      form.append('reference', reference);
      if (receiptFile) form.append('receipt', receiptFile);
      const { data } = await api.post(`/requests/${orderId}/settlement/pay`, form);
      setSettlement(data.settlement);
      setReference('');
      setReceiptFile(null);
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر توثيق الدفع');
    } finally {
      setBusy(false);
    }
  };

  const confirmReceipt = async () => {
    if (!window.confirm('هل استلمت المبلغ كاملاً فعلاً؟ بعد التأكيد تكتمل الخدمة.')) return;
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/settlement/confirm-receipt`);
      setSettlement(data.settlement);
      loadReview();
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر تأكيد الاستلام');
    } finally {
      setBusy(false);
    }
  };

  const reportNotReceived = async () => {
    setBusy(true);
    setNotice('');
    try {
      await api.post(`/requests/${orderId}/settlement/not-received`, { reason: notReceivedReason });
      setNotReceivedReason('');
      setShowNotReceived(false);
      loadDispute();
      loadSettlement();
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر إرسال البلاغ');
    } finally {
      setBusy(false);
    }
  };

  const cancelRequest = async () => {
    if (!window.confirm('متأكد إنك داير تلغي الطلب؟ ما بتقدر ترجع فيهو.')) return;
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/cancel`, { reason: cancelReason });
      setNegotiation(applyMine(data.negotiation));
      setCancelReason('');
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر إلغاء الطلب');
    } finally {
      setBusy(false);
    }
  };

  const submitReview = async () => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/reviews`, { stars, comment: reviewComment });
      setReview(data);
      setReviewComment('');
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر حفظ التقييم');
    } finally {
      setBusy(false);
    }
  };

  const openDispute = async () => {
    setBusy(true);
    setNotice('');
    try {
      await api.post(`/requests/${orderId}/disputes`, { reason: disputeReason, category: disputeCategory });
      setDisputeReason('');
      loadDispute();
      loadSettlement();
      loadMessages();
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر فتح النزاع');
    } finally {
      setBusy(false);
    }
  };

  const pending = negotiation?.proposals.filter((item) => item.status === 'PENDING').at(-1);
  const history = (negotiation?.proposals || []).filter((item) => item.status !== 'PENDING');
  const alreadyAcknowledged = Boolean(
    user.role === 'CLIENT' ? settlement?.clientAcknowledged : settlement?.artisanAcknowledged
  );
  const canChooseMethod =
    user.role === 'CLIENT' && settlement && settlement.paymentStatus === 'UNSET' && !settlement.method;
  const isClient = user.role === 'CLIENT';
  const isArtisan = user.role === 'ARTISAN';
  const cancelled = negotiation?.status === 'CANCELLED';
  const canCancel = negotiation?.status === 'MATCHED' && !negotiation.locked;
  const openDisputeExists = dispute?.dispute?.status === 'OPEN';
  const canOpenDispute =
    Boolean(negotiation?.locked) && !cancelled && !openDisputeExists && settlement?.paymentStatus !== 'REFUNDED';

  return (
    <main className="min-h-screen bg-surface flex flex-col text-ink">
      <header className="bg-primary text-white p-4 flex items-center justify-between">
        <button onClick={() => router.back()} className="text-sm">رجوع</button>
        <h1 className="font-bold text-white">المحادثة والتسوية</h1>
        <span className="text-sm w-10" />
      </header>

      <RequestDetails requestId={String(orderId)} />

      {cancelled && (
        <section className="bg-rose-50 border border-rose-200 text-rose-800 mx-4 mt-4 p-4 rounded-2xl text-sm space-y-1">
          <p className="font-bold">أُلغي هذا الطلب</p>
          <p>
            {negotiation?.cancelKind === 'PRICE_DISAGREEMENT'
              ? 'السبب: عدم الاتفاق على السعر.'
              : negotiation?.cancelKind === 'ADMIN'
                ? 'أُلغي بقرار من الإدارة.'
                : ''}
            {negotiation?.cancelReason ? ` ${negotiation.cancelReason}` : ''}
          </p>
        </section>
      )}

      <section className="bg-card border border-line m-4 p-4 rounded-2xl shadow-sm space-y-3">
        <p className="text-sm text-muted">
          ميزانية العميل: {negotiation?.budget != null ? money(negotiation.budget) : 'غير محددة'}
        </p>
        {negotiation?.locked && negotiation.agreedPrice != null ? (
          <p className="bg-green-100 text-green-800 rounded-xl p-3 font-bold">
            السعر المثبت: {money(negotiation.agreedPrice)}
          </p>
        ) : (
          <p className="text-sm">السعر غير مثبت. أي طرف يقترح مبلغاً، والطرف الآخر يقبله أو يرفضه.</p>
        )}
        {pending && canCancel && (
          <div className="border border-line rounded-xl p-3">
            <p className="font-bold">{pending.mine ? 'عرضك بانتظار الرد' : `${pending.proposerName} يقترح`}</p>
            <p className="text-lg">{money(pending.amount)}</p>
            {pending.note && <p className="text-sm text-muted">{pending.note}</p>}
            {!pending.mine && (
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => respond(pending.id, true)}
                  disabled={busy}
                  className="flex-1 bg-primary text-white py-2 rounded-lg disabled:opacity-50"
                >
                  قبول وتثبيت
                </button>
                <button
                  onClick={() => respond(pending.id, false)}
                  disabled={busy}
                  className="flex-1 bg-sand text-ink py-2 rounded-lg disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            )}
          </div>
        )}
        {canCancel && (
          <div className="flex flex-col gap-2">
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              className="w-full border border-line p-2 rounded-xl bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="المبلغ بالجنيه"
            />
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full border border-line p-2 rounded-xl bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="ملاحظة اختيارية"
            />
            <button
              onClick={propose}
              disabled={busy || !amount}
              className="bg-accent text-white py-2 rounded-lg disabled:opacity-50"
            >
              اقتراح السعر
            </button>
            <div className="border-t border-line pt-3 mt-1 space-y-2">
              <p className="text-xs text-muted">ما اتفقتوا على السعر؟ أي طرف يقدر يلغي الطلب قبل تثبيت السعر.</p>
              <input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full border border-line p-2 rounded-xl bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                placeholder="سبب الإلغاء (اختياري)"
              />
              <button
                onClick={cancelRequest}
                disabled={busy}
                className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-2 rounded-lg disabled:opacity-50"
              >
                إلغاء الطلب
              </button>
            </div>
          </div>
        )}
        {history.length > 0 && (
          <ul className="text-xs text-muted space-y-1">
            {history.map((item) => (
              <li key={item.id}>
                {item.status === 'ACCEPTED' ? 'مُثبَّت' : item.status === 'REJECTED' ? 'مرفوض' : 'استُبدل'}: {money(item.amount)} — {item.proposerName}
              </li>
            ))}
          </ul>
        )}
      </section>

      {settlement && negotiation?.locked && !cancelled && (
        <section className="bg-card border border-line mx-4 mb-4 p-4 rounded-2xl shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">التسوية المالية</h2>
            <span className="text-xs bg-primary/10 text-primary px-3 py-1 rounded-full">
              {PAYMENT_LABEL[settlement.paymentStatus] || settlement.paymentStatus}
            </span>
          </div>

          {canChooseMethod && (
            <div className="space-y-2">
              <p className="text-sm text-muted">
                اختر طريقة الدفع. الدفع يتم مباشرة للحرفي بعد إتمام الشغل، والمنصة لا تستلم أي مبلغ.
              </p>
              <div className="grid grid-cols-1 gap-2">
                <button onClick={() => chooseMethod('ON_COMPLETION')} disabled={busy} className="border border-line rounded-xl p-3 text-right disabled:opacity-50">
                  <span className="font-bold block">كاش عند الإتمام</span>
                  <span className="text-xs text-muted">تدفع للحرفي نقداً بعد ما يخلص الشغل</span>
                </button>
                <button onClick={() => chooseMethod('ELECTRONIC')} disabled={busy} className="border border-line rounded-xl p-3 text-right disabled:opacity-50">
                  <span className="font-bold block">تحويل بنكي</span>
                  <span className="text-xs text-muted">تحوّل لحساب الحرفي وترفع صورة الإشعار ورقم العملية</span>
                </button>
              </div>
            </div>
          )}

          {settlement.paymentStatus === 'PENDING_ACK' && (
            <div className="bg-amber-50 rounded-xl p-3 space-y-2">
              <p className="text-sm text-amber-900">{settlement.ackStatement}</p>
              <div className="flex gap-2 text-xs">
                <span className={settlement.clientAcknowledged ? 'text-green-700' : 'text-muted'}>
                  {settlement.clientAcknowledged ? '✓ أقرّ العميل' : '○ لم يقر العميل'}
                </span>
                <span className={settlement.artisanAcknowledged ? 'text-green-700' : 'text-muted'}>
                  {settlement.artisanAcknowledged ? '✓ أقرّ الحرفي' : '○ لم يقر الحرفي'}
                </span>
              </div>
              {!alreadyAcknowledged && (
                <button onClick={acknowledge} disabled={busy} className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50">
                  أوافق وأقرّ بالاتفاق (إقرار رقمي)
                </button>
              )}
            </div>
          )}

          {settlement.paymentStatus === 'ACKNOWLEDGED' && isClient && (
            <div className="space-y-2">
              <p className="text-sm text-muted">
                بعد ما الحرفي يخلص الشغل، ادفع ليهو مباشرة ووثّق الدفع هنا. الطلب بيكتمل لمن الحرفي يأكد إنو استلم.
              </p>
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full border border-line rounded-xl p-2 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                placeholder={settlement.method === 'ELECTRONIC' ? 'رقم عملية التحويل' : 'ملاحظة اختيارية'}
              />
              <label className="block text-sm">
                <span className="block mb-1">
                  صورة إشعار الدفع {settlement.method === 'ELECTRONIC' ? '(إجبارية)' : '(اختيارية)'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                  className="w-full text-sm"
                />
              </label>
              <button
                onClick={confirmPay}
                disabled={busy || (settlement.method === 'ELECTRONIC' && (!receiptFile || reference.trim().length < 4))}
                className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50"
              >
                دفعت — إرسال إثبات الدفع
              </button>
            </div>
          )}

          {settlement.paymentStatus === 'ACKNOWLEDGED' && isArtisan && (
            <p className="text-sm text-muted bg-surface rounded-xl p-3">
              بعد ما تخلص الشغل، العميل بيدفع ليك مباشرة ويرفع إثبات الدفع، وبعدها بتأكد الاستلام هنا.
            </p>
          )}

          {(settlement.paymentStatus === 'AWAITING_CONFIRMATION' ||
            (settlement.paymentStatus === 'DISPUTED' && settlement.paymentClaimedAt)) && (
            <div className="bg-amber-50 rounded-xl p-3 space-y-2 text-sm">
              <p className="font-bold text-amber-900">إثبات الدفع</p>
              <p className="text-amber-900">
                الطريقة: {settlement.methodLabel}
                {settlement.electronicRef ? ` — رقم العملية: ${settlement.electronicRef}` : ''}
              </p>
              {settlement.paymentClaimedAt && (
                <p className="text-xs text-muted">وُثّق في: {new Date(settlement.paymentClaimedAt).toLocaleString('ar-SD')}</p>
              )}
              {settlement.hasReceipt && <ReceiptImage url={`/requests/${orderId}/settlement/receipt`} />}

              {settlement.paymentStatus === 'AWAITING_CONFIRMATION' && isClient && (
                <p className="text-xs text-muted">بانتظار تأكيد الحرفي للاستلام. لو طوّل في الرد تقدر تفتح نزاع.</p>
              )}

              {settlement.paymentStatus === 'AWAITING_CONFIRMATION' && isArtisan && (
                <div className="space-y-2 pt-1">
                  <button onClick={confirmReceipt} disabled={busy} className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50">
                    استلمت المبلغ
                  </button>
                  {!showNotReceived ? (
                    <button
                      onClick={() => setShowNotReceived(true)}
                      disabled={busy}
                      className="w-full bg-card border border-rose-300 text-rose-700 py-2 rounded-lg disabled:opacity-50"
                    >
                      ما استلمت المبلغ
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <textarea
                        value={notReceivedReason}
                        onChange={(e) => setNotReceivedReason(e.target.value)}
                        rows={2}
                        className="w-full border border-line rounded-xl p-2 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                        placeholder="وضّح المشكلة (10 أحرف على الأقل)، مثلاً: التحويل ما وصل حسابي"
                      />
                      <button
                        onClick={reportNotReceived}
                        disabled={busy || notReceivedReason.trim().length < 10}
                        className="w-full bg-rose-600 text-white py-2 rounded-lg disabled:opacity-50"
                      >
                        إبلاغ الإدارة وفتح نزاع
                      </button>
                      <p className="text-xs text-muted">الإدارة بتراجع الإثبات وتفصل في المشكلة خلال 24 ساعة.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {(settlement.paymentStatus === 'PAID' || settlement.paymentStatus === 'RELEASED') && (
            <p className="text-sm text-green-800 bg-green-100 rounded-xl p-3">
              أكّد الحرفي استلام المبلغ واكتملت الخدمة. يمكنك الآن تقييم الطرف الآخر.
            </p>
          )}

          {settlement.paymentStatus === 'REFUNDED' && (
            <p className="text-sm text-rose-700 bg-rose-100 rounded-xl p-3">أصدرت الإدارة قراراً بإعادة المبلغ للعميل.</p>
          )}

          {canOpenDispute && (
            <div className="border-t border-line pt-3 space-y-2">
              <p className="text-sm font-medium text-ink">واجهتك مشكلة؟</p>
              <select
                value={disputeCategory}
                onChange={(e) => setDisputeCategory(e.target.value)}
                className="w-full border border-line rounded-xl p-2 bg-card"
              >
                {DISPUTE_CATEGORIES.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
              <textarea
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                rows={2}
                className="w-full border border-line rounded-xl p-2 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                placeholder="اشرح المشكلة بوضوح (10 أحرف على الأقل)"
              />
              <button onClick={openDispute} disabled={busy || disputeReason.trim().length < 10} className="w-full bg-rose-600 text-white py-2 rounded-lg disabled:opacity-50">
                فتح نزاع وطلب وساطة الإدارة
              </button>
              <p className="text-xs text-muted">تراجع الإدارة الشكوى وسجل المحادثة وإثبات الدفع، وتفصل فيها خلال 24 ساعة.</p>
            </div>
          )}

          {dispute?.dispute && (
            <div className={`rounded-xl p-3 text-sm ${openDisputeExists ? 'bg-amber-50 text-amber-900' : 'bg-surface text-muted'}`}>
              <p className="font-bold">
                حالة النزاع: {openDisputeExists ? 'مفتوح قيد المراجعة' : dispute.dispute.status === 'RESOLVED' ? 'تم الحل' : 'مرفوض'}
              </p>
              <p className="mt-1">النوع: {dispute.dispute.categoryLabel}</p>
              <p className="mt-1">السبب: {dispute.dispute.reason}</p>
              {openDisputeExists && (
                <p className="text-xs mt-1">المهلة: {new Date(dispute.dispute.deadlineAt).toLocaleString('ar-SD')}</p>
              )}
              {dispute.dispute.decision && (
                <>
                  <p className="mt-1 font-bold">القرار: {dispute.dispute.decisionLabel || dispute.dispute.decision}</p>
                  {dispute.dispute.decisionNote && <p className="mt-1">سبب المشكلة حسب الإدارة: {dispute.dispute.decisionNote}</p>}
                </>
              )}
            </div>
          )}
        </section>
      )}

      {review && review.status === 'COMPLETED' && (
        <section className="bg-card border border-line mx-4 mb-4 p-4 rounded-2xl shadow-sm space-y-3">
          <h2 className="font-bold">التقييم الثنائي</h2>
          {review.myReview ? (
            <p className="text-sm text-muted">
              قيّمت هذه الخدمة بـ {review.myReview.stars} من 5. {review.myReview.comment}
            </p>
          ) : review.canReview ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1 text-2xl">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button key={value} onClick={() => setStars(value)} className={value <= stars ? 'text-gold' : 'text-line'}>
                    ★
                  </button>
                ))}
              </div>
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                rows={2}
                className="w-full border border-line rounded-xl p-2 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                placeholder="اكتب تعليقاً (اختياري)"
              />
              <button onClick={submitReview} disabled={busy} className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50">
                إرسال التقييم
              </button>
            </div>
          ) : null}
          {review.counterpartReviewed && !review.myReview && (
            <p className="text-xs text-muted">قيّمك الطرف الآخر بالفعل.</p>
          )}
          {review.reviews.length > 0 && (
            <ul className="text-xs text-muted space-y-1 border-t border-line pt-2">
              {review.reviews.map((item) => (
                <li key={item.id}>{item.reviewerName}: {item.stars}★ {item.comment}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="flex-1 overflow-y-auto bg-surface px-3 py-2">
        {messages.map((m, i) => {
          const at = m.createdAt ? new Date(m.createdAt) : null;
          const prev = messages[i - 1];
          const day = at ? at.toLocaleDateString('ar-SD', { day: 'numeric', month: 'long', timeZone: 'Africa/Khartoum' }) : '';
          const prevDay =
            prev?.createdAt
              ? new Date(prev.createdAt).toLocaleDateString('ar-SD', { day: 'numeric', month: 'long', timeZone: 'Africa/Khartoum' })
              : '';
          const time = at ? at.toLocaleTimeString('ar-SD', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Khartoum' }) : '';
          const mine = !m.system && m.senderId === user.id;
          return (
            <div key={m.id || i}>
              {/* فاصل اليوم */}
              {day && day !== prevDay && (
                <p className="my-3 text-center">
                  <span className="rounded-full bg-sand/70 px-3 py-0.5 text-[11px] text-muted">{day}</span>
                </p>
              )}
              {m.system ? (
                // رسالة المنصة: سطر صغير في النص، ما فقاعة
                <p className="mx-auto my-2 max-w-[85%] text-center text-xs leading-5 text-muted">
                  <span className="text-gold">●</span> {m.text}
                  {time && <span className="block text-[10px] opacity-70">{time}</span>}
                </p>
              ) : (
                <div className={`my-1 flex ${mine ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`max-w-[78%] px-3 pb-1 pt-1.5 shadow-sm ${
                      mine
                        ? 'bg-[#dcefe5] text-ink'
                        : 'border border-line bg-card text-ink'
                    }`}
                    // ركن مدبّب من ناحية المرسل (رسائلي يمين، الطرف التاني شمال)
                    style={{ borderRadius: mine ? '18px 0 18px 18px' : '0 18px 18px 18px' }}
                  >
                    {!mine && m.senderName && <p className="text-[11px] font-bold text-accent">{m.senderName}</p>}
                    <p className="whitespace-pre-wrap break-words text-[15px] leading-6">{m.text}</p>
                    {time && <p className={`text-[10px] text-muted text-left`}>{time}</p>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {messages.length === 0 && <p className="text-center text-muted py-6 text-sm">لا توجد رسائل بعد</p>}
      </div>

      <div className="p-4 bg-card border-t border-line flex gap-2 items-center">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
          className="flex-1 border border-line p-2 rounded-xl bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
          placeholder="اكتب رسالة..."
        />
        <button onClick={sendMessage} className="bg-primary text-white px-4 py-2 rounded">إرسال</button>
      </div>

      {notice && <p className="bg-rose-100 text-rose-700 text-sm p-3 text-center">{notice}</p>}
    </main>
  );
}

export default function ChatPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-surface p-6 text-center text-muted">جاري التحميل...</main>}>
      <ChatContent />
    </Suspense>
  );
}
