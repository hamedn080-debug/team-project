"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { io } from "socket.io-client";
import { api, API_ORIGIN } from "@/lib/api";
import { useToast } from "@/components/Toast";

type Offer = {
  requestId: string;
  serviceType: string;
  description: string;
  urgent?: boolean;
  clientVerified?: boolean;
  distanceKm?: number;
};

type ApiError = { response?: { status?: number; data?: { error?: string } } };

function subscribeStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function readIsArtisan() {
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    return Boolean(user && user.role === "ARTISAN" && localStorage.getItem("token"));
  } catch {
    return false;
  }
}

// جرس الطلبات للحرفي: يظهر في كل الصفحات ويعرض الطلبات المفتوحة له مع عددها.
export default function ArtisanBell() {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // نقرأ الدور من التخزين المحلي في كل عرض (يتغيّر بعد الدخول/الخروج)، وعلى السيرفر نعتبره غير حرفي.
  const isArtisan = useSyncExternalStore(subscribeStorage, readIsArtisan, () => false);

  const load = useCallback(() => {
    api
      .get("/requests/incoming")
      .then(({ data }) => setOffers(data.offers || []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isArtisan) return;
    const socket = io(API_ORIGIN, { auth: { token: localStorage.getItem("token") || "" } });
    socket.on("connect", () => {
      socket.emit("join_artisan");
      load();
    });
    socket.on("new_request", (data: Offer) => {
      setOffers((prev) => [data, ...prev.filter((item) => item.requestId !== data.requestId)]);
    });
    socket.on("offer_expired", (data: { requestId: string }) => {
      setOffers((prev) => prev.filter((item) => item.requestId !== data.requestId));
    });
    const poll = setInterval(load, 30_000);
    return () => {
      clearInterval(poll);
      socket.disconnect();
    };
  }, [isArtisan, load]);

  if (
    !isArtisan ||
    pathname?.startsWith("/chat") ||
    pathname?.startsWith("/login") ||
    pathname?.startsWith("/admin")
  )
    return null;

  const remove = (requestId: string) => setOffers((prev) => prev.filter((item) => item.requestId !== requestId));

  const accept = async (requestId: string) => {
    setBusyId(requestId);
    try {
      await api.post(`/requests/${requestId}/accept`);
      remove(requestId);
      setOpen(false);
      toast("تم قبول الطلب! جاري فتح المحادثة...");
      router.push(`/chat/${requestId}`);
    } catch (e) {
      const err = e as ApiError;
      if (err.response?.status === 409 || err.response?.status === 400) remove(requestId);
      toast(err.response?.data?.error || "حدث خطأ أثناء قبول الطلب", "error");
    } finally {
      setBusyId(null);
    }
  };

  const decline = async (requestId: string) => {
    remove(requestId);
    try {
      await api.post(`/requests/${requestId}/decline`);
    } catch (e) {
      toast((e as ApiError).response?.data?.error || "تعذر رفض الطلب", "error");
    }
  };

  const count = offers.length;

  return (
    <>
      {open && <div className="fixed inset-0 z-40" aria-hidden onClick={() => setOpen(false)} />}

      <div className="fixed bottom-24 right-5 z-50 flex flex-col items-end gap-3" dir="ltr">
        {open && (
          <div dir="rtl" className="animate-fade-up w-[min(22rem,calc(100vw-2.5rem))] rounded-2xl border border-line bg-card p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-bold text-ink-strong">الطلبات الواردة ({count})</h2>
              <button
                onClick={() => {
                  setOpen(false);
                  router.push("/artisan-dashboard");
                }}
                className="text-xs text-primary underline"
              >
                لوحة الحرفي
              </button>
            </div>
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {offers.map((offer) => (
                <div key={offer.requestId} className="rounded-xl border border-line border-r-4 border-r-gold bg-surface p-3">
                  <p className="font-bold text-ink-strong">{offer.serviceType}</p>
                  <p className="mt-1 line-clamp-2 text-sm text-ink">{offer.description}</p>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs">
                    {offer.urgent && <span className="font-bold text-accent">عاجل</span>}
                    {offer.clientVerified && <span className="font-bold text-green-700">✓ عميل موثّق</span>}
                    {offer.distanceKm !== undefined && <span className="text-muted">حوالي {offer.distanceKm} كم</span>}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={() => accept(offer.requestId)}
                      disabled={busyId === offer.requestId}
                      className="rounded-lg bg-primary px-3 py-1.5 text-sm text-white disabled:opacity-50"
                    >
                      {busyId === offer.requestId ? "جاري القبول..." : "قبول"}
                    </button>
                    <button
                      onClick={() => decline(offer.requestId)}
                      className="rounded-lg border border-line bg-card px-3 py-1.5 text-sm text-muted"
                    >
                      رفض
                    </button>
                  </div>
                </div>
              ))}
              {count === 0 && <p className="py-6 text-center text-sm text-muted">ما في طلبات جديدة هسي</p>}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={count ? `الطلبات الواردة: ${count}` : "الطلبات الواردة"}
          aria-expanded={open}
          className="relative flex h-14 w-14 items-center justify-center rounded-full border border-line bg-card text-2xl shadow-lg"
        >
          <span className={count ? "animate-pulse" : ""}>🔔</span>
          {count > 0 && (
            <span className="absolute -top-1 -left-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5 text-xs font-bold text-white">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </button>
      </div>
    </>
  );
}
