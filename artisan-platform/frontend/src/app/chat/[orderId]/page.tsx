'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { io } from 'socket.io-client';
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
  guaranteeReleaseAt: string | null;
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
    status: string;
    decision: string | null;
    decisionNote: string | null;
    deadlineAt: string;
    resolvedAt: string | null;
  } | null;
};

const PAYMENT_LABEL: Record<string, string> = {
  UNSET: 'لم تُحدَّد طريقة الدفع بعد',
  PENDING_ACK: 'بانتظار إقرار الطرفين',
  ACKNOWLEDGED: 'أقرّ الطرفان بالاتفاق',
  HELD: 'المبلغ محجوز كضمان',
  PAID: 'تم الدفع واكتملت الخدمة',
  RELEASED: 'حُرِّر الضمان واكتملت الخدمة',
  REFUNDED: 'أُعيد المبلغ للعميل',
  DISPUTED: 'مُجمَّد بسبب نزاع مفتوح',
};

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

  useEffect(() => {
    if (!localStorage.getItem('token')) {
      router.push('/login');
      return;
    }

    api
      .get(`/requests/${orderId}/price`)
      .then(({ data }) => setNegotiation(applyMine(data)))
      .catch((err) => setNotice(err.response?.data?.error || 'تعذر تحميل المفاوضة'));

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
    s.on('settlement_update', () => loadSettlement());
    s.on('dispute_update', () => {
      loadDispute();
      loadSettlement();
    });
    return () => {
      s.disconnect();
    };
  }, [orderId, router, loadMessages, loadSettlement, loadReview, loadDispute]);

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
      const { data } = await api.post(`/requests/${orderId}/settlement/pay`, { reference });
      setSettlement(data.settlement);
      setReference('');
      loadReview();
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر تأكيد الدفع');
    } finally {
      setBusy(false);
    }
  };

  const releaseGuarantee = async () => {
    setBusy(true);
    setNotice('');
    try {
      const { data } = await api.post(`/requests/${orderId}/settlement/release`);
      setSettlement(data.settlement);
      loadReview();
    } catch (err: any) {
      setNotice(err.response?.data?.error || 'تعذر تحرير الضمان');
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
      await api.post(`/requests/${orderId}/disputes`, { reason: disputeReason });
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
  const canReleaseGuarantee = user.role === 'CLIENT';
  const canConfirmPay = user.role === 'CLIENT';
  const openDisputeExists = dispute?.dispute?.status === 'OPEN';
  const canOpenDispute = Boolean(negotiation?.locked) && !openDisputeExists && settlement?.paymentStatus !== 'REFUNDED';

  return (
    <main className="min-h-screen bg-surface flex flex-col text-ink">
      <header className="bg-primary text-white p-4 flex items-center justify-between">
        <button onClick={() => router.back()} className="text-sm">رجوع</button>
        <h1 className="font-bold text-white">المحادثة والتسوية</h1>
        <span className="text-sm w-10" />
      </header>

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
        {pending && !negotiation?.locked && (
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
        {!negotiation?.locked && (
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

      {settlement && negotiation?.locked && (
        <section className="bg-card border border-line mx-4 mb-4 p-4 rounded-2xl shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">التسوية المالية</h2>
            <span className="text-xs bg-primary/10 text-primary px-3 py-1 rounded-full">
              {PAYMENT_LABEL[settlement.paymentStatus] || settlement.paymentStatus}
            </span>
          </div>

          {canChooseMethod && (
            <div className="space-y-2">
              <p className="text-sm text-muted">اختر طريقة التسوية:</p>
              <div className="grid grid-cols-1 gap-2">
                <button onClick={() => chooseMethod('ON_COMPLETION')} disabled={busy} className="border border-line rounded-xl p-3 text-right disabled:opacity-50">
                  <span className="font-bold block">الدفع عند الإتمام</span>
                  <span className="text-xs text-muted">الخيار الافتراضي: يدفع العميل نقداً بعد تنفيذ الخدمة</span>
                </button>
                <button onClick={() => chooseMethod('ELECTRONIC')} disabled={busy} className="border border-line rounded-xl p-3 text-right disabled:opacity-50">
                  <span className="font-bold block">دفع إلكتروني</span>
                  <span className="text-xs text-muted">دفع كامل داخل المنصة مع رقم العملية</span>
                </button>
                <button onClick={() => chooseMethod('GUARANTEE')} disabled={busy} className="border border-line rounded-xl p-3 text-right disabled:opacity-50">
                  <span className="font-bold block">حساب ضمان (اختياري)</span>
                  <span className="text-xs text-muted">يُحرَّر المبلغ بعد تأكيد العميل أو تلقائياً بعد 72 ساعة</span>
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

          {settlement.paymentStatus === 'HELD' && (
            <div className="bg-primary/10 rounded-xl p-3 space-y-2">
              <p className="text-sm text-primary">المبلغ محجوز كضمان. يُحرَّر عند تأكيدك، أو تلقائياً بعد 72 ساعة من الإشعار.</p>
              {settlement.guaranteeReleaseAt && (
                <p className="text-xs text-muted">
                  التحرير التلقائي: {new Date(settlement.guaranteeReleaseAt).toLocaleString('ar-SD')}
                </p>
              )}
              <button onClick={releaseGuarantee} disabled={busy || !canReleaseGuarantee} className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50">
                تأكيد الإتمام وتحرير الضمان للحرفي
              </button>
              {!canReleaseGuarantee && <p className="text-xs text-muted">العميل هو من يحرّر الضمان.</p>}
            </div>
          )}

          {settlement.paymentStatus === 'ACKNOWLEDGED' && (
            <div className="space-y-2">
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full border border-line rounded-xl p-2 bg-card focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none"
                placeholder={settlement.method === 'ELECTRONIC' ? 'رقم عملية الدفع الإلكتروني' : 'مرجع اختياري للدفع'}
              />
              <button onClick={confirmPay} disabled={busy || !canConfirmPay} className="w-full bg-primary text-white py-2 rounded-lg disabled:opacity-50">
                تأكيد الدفع واكتمال الخدمة
              </button>
              {!canConfirmPay && <p className="text-xs text-muted">العميل هو من يؤكد الدفع.</p>}
            </div>
          )}

          {(settlement.paymentStatus === 'PAID' || settlement.paymentStatus === 'RELEASED') && (
            <p className="text-sm text-green-800 bg-green-100 rounded-xl p-3">
              اكتملت الخدمة بنجاح. يمكنك الآن تقييم الطرف الآخر.
            </p>
          )}

          {settlement.paymentStatus === 'REFUNDED' && (
            <p className="text-sm text-rose-700 bg-rose-100 rounded-xl p-3">أصدرت الإدارة قراراً بإعادة المبلغ للعميل.</p>
          )}

          {canOpenDispute && (
            <div className="border-t border-line pt-3 space-y-2">
              <p className="text-sm font-medium text-ink">هل واجهت خلافاً مالياً؟</p>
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
              <p className="text-xs text-muted">يراجع فريق المنصة النزاع خلال 24 ساعة ويُجمَّد المبلغ حتى صدور القرار.</p>
            </div>
          )}

          {dispute?.dispute && (
            <div className={`rounded-xl p-3 text-sm ${openDisputeExists ? 'bg-amber-50 text-amber-900' : 'bg-surface text-muted'}`}>
              <p className="font-bold">
                حالة النزاع: {openDisputeExists ? 'مفتوح قيد المراجعة' : dispute.dispute.status === 'RESOLVED' ? 'تم الحل' : 'مرفوض'}
              </p>
              <p className="mt-1">السبب: {dispute.dispute.reason}</p>
              {openDisputeExists && (
                <p className="text-xs mt-1">المهلة: {new Date(dispute.dispute.deadlineAt).toLocaleString('ar-SD')}</p>
              )}
              {dispute.dispute.decision && (
                <p className="mt-1">القرار: {dispute.dispute.decisionNote || dispute.dispute.decision}</p>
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

      <div className="flex-1 px-4 overflow-y-auto">
        {messages.map((m, i) => (
          <div
            key={m.id || i}
            className={`p-2 my-1 rounded-lg max-w-[70%] ${
              m.system
                ? 'bg-amber-50 text-amber-900 mx-auto text-center text-sm'
                : m.senderId === user.id
                  ? 'bg-primary text-white mr-auto'
                  : 'bg-card border border-line text-ink ml-auto'
            }`}
          >
            {m.text}
          </div>
        ))}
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
