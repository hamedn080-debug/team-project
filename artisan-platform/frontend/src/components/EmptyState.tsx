"use client";

// مكوّن "ما في نتيجة" الموحّد: أيقونة كبيرة + عنوان + شرح + زر (اختياري)
// variant: "card" للصفحات الفاتحة، و "dark" للصفحات السوداء زي الفيديوهات
export default function EmptyState({
  icon,
  title,
  hint,
  actionLabel,
  onAction,
  variant = "card",
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: "card" | "dark";
}) {
  const dark = variant === "dark";
  return (
    <div
      className={`mx-auto flex max-w-md flex-col items-center gap-3 rounded-3xl px-6 py-10 text-center ${
        dark ? "bg-white/10 text-white" : "bg-white shadow-sm"
      }`}
    >
      <div className={dark ? "text-white/70" : "text-line"}>{icon}</div>
      <p className="text-lg font-bold">{title}</p>
      {hint && <p className={`text-sm ${dark ? "text-white/75" : "text-muted"}`}>{hint}</p>}
      {actionLabel && (
        <button onClick={onAction} className="mt-1 rounded-2xl bg-primary px-6 py-3 font-bold text-white">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
