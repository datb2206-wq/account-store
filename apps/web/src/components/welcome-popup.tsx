'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/client';

const KEY = 'az_welcome';

// Gọi ngay sau khi đăng ký thành công (trước khi chuyển trang)
export function markWelcome(name: string) {
  try {
    sessionStorage.setItem(KEY, name);
  } catch {}
}

// Popup chào mừng khách mới, hiện 1 lần ở trang đầu tiên sau khi đăng ký
export function WelcomePopup() {
  const { d } = useI18n();
  const t = d.auth;
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    try {
      const v = sessionStorage.getItem(KEY);
      if (v !== null) {
        sessionStorage.removeItem(KEY);
        setName(v);
      }
    } catch {}
  }, []);

  if (name === null) return null;
  const close = () => setName(null);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={close}>
      <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="text-5xl">👋</div>
        <h2 className="mt-3 text-xl font-bold text-zinc-900">{t.welcomeTitle.replace('{name}', name)}</h2>
        <p className="mt-2 text-sm text-zinc-600">{t.welcomeBody}</p>
        <div className="mt-5 flex flex-col gap-2">
          <Link href="/dashboard/deposit" onClick={close} className="btn-primary w-full justify-center">{t.welcomeDeposit}</Link>
          <button type="button" onClick={close} className="btn-ghost w-full justify-center">{t.welcomeShop}</button>
        </div>
      </div>
    </div>
  );
}
