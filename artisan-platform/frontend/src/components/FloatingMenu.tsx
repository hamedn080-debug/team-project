"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// العناصر العامة التي تظهر لكل الزوار
const publicItems = [
  { href: "/", label: "الرئيسية" },
  { href: "/videos", label: "الفيديوهات" },
];

// عناصر مخصّصة للحرفيين فقط
const artisanItems = [
  { href: "/artisan-profile", label: "ملف الحرفي" },
  { href: "/artisan-dashboard", label: "لوحة الحرفي" },
];

export default function FloatingMenu() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [role, setRole] = useState<string | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);

  // نقرأ الدور من التخزين المحلي بعد التركيب لتفادي اختلاف الترطيب (hydration)
  useEffect(() => {
    const stored = localStorage.getItem("user");
    if (stored) {
      try {
        setRole(JSON.parse(stored).role || null);
        setLoggedIn(true);
      } catch {
        setRole(null);
      }
    } else {
      setLoggedIn(false);
    }
  }, [pathname]);

  // نخفيه في المحادثة (يغطي حقل الكتابة) والفيديوهات (لها أزرارها) وتسجيل الدخول والإدارة
  if (
    pathname?.startsWith("/chat") ||
    pathname?.startsWith("/videos") ||
    pathname?.startsWith("/login") ||
    pathname?.startsWith("/admin")
  )
    return null;

  // عناصر القائمة: العامة + الخاصة بالحرفي إن كان المستخدم حرفياً، أو رابط الدخول إن لم يكن مسجّلاً
  const items = [
    ...publicItems,
    ...(loggedIn && role === "ARTISAN" ? artisanItems : []),
    ...(loggedIn && role !== "ADMIN" ? [{ href: "/verify", label: "توثيق الحساب" }] : []),
    ...(loggedIn ? [] : [{ href: "/login", label: "تسجيل الدخول" }]),
  ];

  return (
    <>
      {/* طبقة شفافة لإغلاق القائمة عند الضغط خارجها */}
      {open && (
        <div
          className="fixed inset-0 z-40"
          aria-hidden
          onClick={() => setOpen(false)}
        />
      )}

      <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3">
        {open && (
          <nav className="flex flex-col items-end gap-2">
            {items.map((item, i) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                style={{ animationDelay: `${i * 0.05}s` }}
                className="animate-fade-up rounded-xl border border-line bg-card px-4 py-2 text-sm font-medium text-ink shadow-md transition-colors hover:bg-primary hover:text-white"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "إغلاق القائمة" : "فتح القائمة"}
          aria-expanded={open}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-lg"
        >
          <span
            className={`text-3xl leading-none transition-transform duration-300 ${
              open ? "rotate-45" : ""
            }`}
          >
            +
          </span>
        </button>
      </div>
    </>
  );
}
