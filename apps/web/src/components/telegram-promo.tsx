import Link from 'next/link';
import type { Locale } from '@/i18n/config';
import { getShopBotSettings } from '@/lib/telegram-bot';

// Quảng bá bot khách hàng (Admin > Thông báo Telegram > Bot khách hàng): nút nổi + banner trang chủ.
// Tự ẩn khi bot tắt hoặc chưa có username.
export const TG_PROMO_TEXT: Record<Locale, { button: string; title: string; desc: string; link: string; docs: string; open: string }> = {
  en: { button: 'Buy via Telegram', title: 'Buy fast with the Telegram bot', desc: 'Browse products, buy and receive your accounts instantly on Telegram.', link: 'Connect with your API Key on the', docs: 'API Docs', open: 'Open' },
  id: { button: 'Beli via Telegram', title: 'Beli cepat lewat bot Telegram', desc: 'Lihat produk, beli dan terima akun secara instan di Telegram.', link: 'Hubungkan dengan API Key di halaman', docs: 'Dokumentasi API', open: 'Buka' },
  ru: { button: 'Купить в Telegram', title: 'Быстрые покупки через Telegram-бота', desc: 'Смотрите товары, покупайте и мгновенно получайте аккаунты в Telegram.', link: 'Подключите аккаунт по API Key на странице', docs: 'Документация API', open: 'Открыть' },
  zh: { button: '通过 Telegram 购买', title: '通过 Telegram 机器人快速购买', desc: '在 Telegram 内浏览商品、购买并即时收到账户。', link: '在以下页面用 API Key 绑定：', docs: 'API 文档', open: '打开' },
  pt: { button: 'Comprar pelo Telegram', title: 'Compre rápido pelo bot do Telegram', desc: 'Veja os produtos, compre e receba suas contas na hora, direto no Telegram.', link: 'Vincule com sua API Key na página', docs: 'Documentação API', open: 'Abrir' },
};

export async function getShopBotLink() {
  const s = await getShopBotSettings();
  return s.enabled && s.botUsername ? `https://t.me/${s.botUsername}` : null;
}

export function TelegramIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M21.94 4.3a1.2 1.2 0 0 0-1.62-1.36L2.7 9.7c-1.2.47-1.19 1.15-.22 1.45l4.5 1.4 1.74 5.33c.21.58.1.81.71.81.47 0 .68-.21.94-.47l2.25-2.19 4.68 3.46c.86.47 1.48.23 1.7-.8l3.15-14.4Zm-4.2 3.07-8.4 7.58-.33 3.48-1.6-4.9 9.88-6.23c.46-.28.88-.13.45.07Z" />
    </svg>
  );
}

export async function TelegramBanner({ locale }: { locale: Locale }) {
  const href = await getShopBotLink();
  if (!href) return null;
  const t = TG_PROMO_TEXT[locale];
  const name = href.replace('https://t.me/', '@');
  return (
    // Hiệu ứng: nền gradient chuyển màu, vệt sáng quét, đốm sao, nút phát sáng (tắt khi máy bật giảm chuyển động)
    <div className="fx-gradient relative flex flex-col gap-3 overflow-hidden rounded-xl bg-gradient-to-r from-orange-500 via-rose-500 to-fuchsia-600 p-4 text-white shadow-lg shadow-rose-500/30 sm:flex-row sm:items-center sm:px-5 sm:py-5">
      <span className="banner-shine" aria-hidden />
      <span className="banner-spark" style={{ left: '8%', top: '20%', animationDelay: '0s' }} aria-hidden />
      <span className="banner-spark" style={{ left: '30%', top: '75%', animationDelay: '1.2s' }} aria-hidden />
      <span className="banner-spark" style={{ left: '52%', top: '18%', animationDelay: '2.4s' }} aria-hidden />
      <span className="banner-spark" style={{ left: '70%', top: '80%', animationDelay: '0.7s' }} aria-hidden />
      <span className="banner-spark" style={{ left: '93%', top: '25%', animationDelay: '1.9s' }} aria-hidden />
      <span className="fx-bob relative grid size-12 shrink-0 place-items-center rounded-full bg-white/20 ring-2 ring-white/40">
        <TelegramIcon size={26} />
      </span>
      <div className="relative min-w-0 flex-1">
        <p className="text-base font-extrabold tracking-wide uppercase drop-shadow sm:text-lg">🤖 {t.title}</p>
        <p className="mt-1 text-sm text-white/95">
          {t.desc} {t.link}{' '}
          <Link href="/dashboard/api" className="font-bold text-yellow-200 underline decoration-yellow-200/60 underline-offset-2 hover:text-white">{t.docs}</Link>.
        </p>
      </div>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="fx-pulse relative inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-lg bg-white px-5 py-3 text-sm font-extrabold whitespace-nowrap text-rose-600 uppercase shadow-md transition hover:scale-105 hover:bg-yellow-50 sm:self-auto"
      >
        <TelegramIcon size={18} /> {t.open} <span className="normal-case">{name}</span> →
      </a>
    </div>
  );
}
