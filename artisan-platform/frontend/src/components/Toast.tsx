"use client";

import { createContext, useCallback, useContext, useState } from "react";

// نوع الرسالة: نجاح (أخضر) / خطأ (أحمر) / عادي
type ToastKind = "success" | "error" | "info";
type ToastItem = { id: number; message: string; kind: ToastKind };

type ShowToast = (message: string, kind?: ToastKind) => void;

const ToastContext = createContext<ShowToast>(() => {});

// هوك للاستخدام في أي صفحة: const toast = useToast();  toast('النص');
export function useToast() {
  return useContext(ToastContext);
}

let seq = 0;

// مكوّن واحد Toast يستخدم في كل الموقع (يُوضع مرة واحدة في layout)
export default function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const show = useCallback<ShowToast>((message, kind = "success") => {
    const id = ++seq;
    setToasts((prev) => [...prev, { id, message, kind }]);
    // تختفي بعد 3 ثواني
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3000);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}

      {/* حاوية الرسائل: في النص فوق، تنزل من فوق */}
      <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`animate-toast pointer-events-auto flex max-w-[92vw] items-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-lg ${
              t.kind === "error" ? "bg-red-600" : t.kind === "info" ? "bg-ink" : "bg-primary"
            }`}
          >
            <span aria-hidden>{t.kind === "error" ? "⚠️" : t.kind === "info" ? "ℹ️" : "✓"}</span>
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
