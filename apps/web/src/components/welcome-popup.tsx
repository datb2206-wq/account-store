'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import { useI18n } from '@/i18n/client';

const KEY = 'az_welcome';

// Gọi ngay sau khi đăng ký thành công (trước khi chuyển trang)
export function markWelcome(name: string) {
  try {
    sessionStorage.setItem(KEY, name);
  } catch {}
  // Layout gốc không tải lại khi chuyển trang trong web -> báo trực tiếp cho popup đang chạy
  window.dispatchEvent(new CustomEvent(EVENT, { detail: name }));
}
const EVENT = 'az-welcome';

// Ngôi sao lấp lánh quanh popup: [left %, top %, cỡ px, độ trễ s, màu]
const SPARKS: [number, number, number, number, string][] = [
  [6, 10, 18, 0, '#facc15'], [88, 6, 22, 0.4, '#f472b6'], [94, 42, 14, 0.9, '#60a5fa'], [3, 55, 16, 1.3, '#34d399'],
  [12, 88, 20, 0.6, '#a78bfa'], [85, 86, 16, 1.1, '#facc15'], [50, 2, 14, 1.6, '#fb923c'], [70, 22, 12, 0.2, '#f472b6'],
  [25, 25, 10, 1.8, '#60a5fa'], [60, 95, 12, 0.8, '#34d399'],
];
// Hoa giấy rơi: [left %, độ trễ s, thời gian s, màu]
const CONFETTI: [number, number, number, string][] = Array.from({ length: 24 }, (_, i) => [
  (i * 41) % 100, (i % 8) * 0.25, 2.2 + (i % 5) * 0.35, ['#facc15', '#f472b6', '#60a5fa', '#34d399', '#a78bfa', '#fb923c'][i % 6]!,
]);

// Thay {name} và {site} bằng chữ đậm
function fill(text: string, vars: Record<string, string>) {
  return text.split(/(\{\w+\})/).map((p, i) => {
    const k = p.match(/^\{(\w+)\}$/)?.[1];
    return k && k in vars ? <b key={i} className="text-zinc-900">{vars[k]}</b> : <Fragment key={i}>{p}</Fragment>;
  });
}

// Popup chào mừng khách mới, hiện 1 lần ở trang đầu tiên sau khi đăng ký
export function WelcomePopup({ siteName }: { siteName: string }) {
  const { d } = useI18n();
  const t = d.auth;
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    const take = () => {
      try {
        sessionStorage.removeItem(KEY);
      } catch {}
    };
    // Trường hợp trang được tải lại hẳn sau khi đăng ký
    try {
      const v = sessionStorage.getItem(KEY);
      if (v !== null) {
        take();
        setName(v);
      }
    } catch {}
    // Trường hợp chuyển trang bình thường (không tải lại)
    const onWelcome = (e: Event) => {
      take();
      setName(String((e as CustomEvent).detail ?? ''));
    };
    window.addEventListener(EVENT, onWelcome);
    return () => window.removeEventListener(EVENT, onWelcome);
  }, []);

  if (name === null) return null;
  const close = () => setName(null);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black/50 p-4" onClick={close}>
      {CONFETTI.map(([left, delay, dur, color], i) => (
        <span
          key={i}
          aria-hidden
          className="welcome-confetti pointer-events-none absolute top-0 h-2.5 w-1.5 rounded-sm"
          style={{ left: `${left}%`, background: color, animationDelay: `${delay}s`, animationDuration: `${dur}s` }}
        />
      ))}
      <div
        role="dialog"
        aria-modal="true"
        className="welcome-pop relative w-full max-w-md rounded-2xl bg-white px-6 pt-8 pb-6 text-center shadow-2xl ring-4 ring-amber-200/60"
        onClick={(e) => e.stopPropagation()}
      >
        {SPARKS.map(([left, top, size, delay, color], i) => (
          <span
            key={i}
            aria-hidden
            className="welcome-spark pointer-events-none absolute select-none"
            style={{ left: `${left}%`, top: `${top}%`, fontSize: size, color, animationDelay: `${delay}s` }}
          >
            ✦
          </span>
        ))}
        <div className="welcome-check mx-auto flex h-20 w-20 items-center justify-center rounded-full border-4 border-green-200 bg-green-50">
          <svg viewBox="0 0 24 24" className="h-11 w-11 text-green-500" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
        <h2 className="mt-4 text-2xl font-bold text-zinc-800">🎉 {t.welcomeTitle}</h2>
        <p className="mt-2 text-sm text-zinc-600">{fill(t.welcomeHello, { name, site: siteName })}</p>
        <p className="text-sm text-zinc-600">{t.welcomeReady}</p>
        <ul className="mx-auto mt-4 inline-block space-y-1 text-left text-sm text-zinc-600">
          <li>💳 {t.welcomeTip1}</li>
          <li>⚡ {t.welcomeTip2}</li>
          <li>💬 {t.welcomeTip3}</li>
        </ul>
        <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" onClick={close} className="rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white shadow hover:bg-blue-700">
            🛒 {t.welcomeShop}
          </button>
          <Link href="/dashboard/deposit" onClick={close} className="rounded-lg bg-green-600 px-4 py-2.5 font-semibold text-white shadow hover:bg-green-700">
            💳 {t.welcomeDeposit}
          </Link>
        </div>
      </div>
    </div>
  );
}
