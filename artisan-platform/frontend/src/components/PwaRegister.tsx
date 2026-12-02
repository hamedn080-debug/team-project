'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// يسجّل عامل الخدمة ويعرض زر التثبيت عند توفّر الحدث، ويسجّل التثبيت في الخادم.
export default function PwaRegister() {
  const [promptEvent, setPromptEvent] = useState<any>(null);
  const [installed, setInstalled] = useState(false);

  const recordInstall = () => {
    if (typeof window !== 'undefined' && localStorage.getItem('token')) {
      api.post('/pwa/install').catch(() => undefined);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const onPrompt = (event: any) => {
      event.preventDefault();
      setPromptEvent(event);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
      recordInstall();
    };

    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (window.matchMedia('(display-mode: standalone)').matches) setInstalled(true);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    try {
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') recordInstall();
    } catch {
      // تجاهل إلغاء المستخدم
    }
    setPromptEvent(null);
  };

  if (!promptEvent || installed) return null;

  return (
    <button
      onClick={install}
      className="fixed bottom-4 left-4 z-50 bg-primary text-white px-4 py-2 rounded-full shadow-lg text-sm"
    >
      ثبّت التطبيق على شاشتك
    </button>
  );
}
