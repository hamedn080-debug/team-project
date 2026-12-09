import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import "./globals.css";
import PwaRegister from "@/components/PwaRegister";
import FloatingMenu from "@/components/FloatingMenu";
import ArtisanBell from "@/components/ArtisanBell";
import ToastProvider from "@/components/Toast";

export const metadata: Metadata = {
  title: "Artisan — منصة الحرفيين السودانية",
  description: "منصة ويب سودانية تربط أصحاب الحرف بالعملاء بثقة وأمان",
  applicationName: "Artisan",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Artisan",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#285746",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ar" dir="rtl" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <ToastProvider>
          {children}
          <Suspense fallback={null}>
            <FloatingMenu />
            <ArtisanBell />
          </Suspense>
        </ToastProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
