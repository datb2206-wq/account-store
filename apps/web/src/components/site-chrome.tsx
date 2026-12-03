import Script from 'next/script';
import { Suspense } from 'react';
import { getI18n } from '@/i18n/server';
import { getSiteExtras, themeCss } from '@/lib/site-extras';
import { FbPixelPageView } from './fb-pixel-pageview';
import { ChatIcon, PhoneIcon } from './icons';

function WhatsAppIcon({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.03c-.24.68-1.42 1.32-1.95 1.36-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.92-4.66-4.1-.13-.18-1.1-1.47-1.1-2.8 0-1.33.7-1.99.95-2.26.24-.27.53-.34.71-.34l.51.01c.16.01.38-.06.6.46.23.54.77 1.87.84 2.01.07.13.11.29.02.47-.09.18-.13.29-.27.45-.13.16-.28.35-.4.47-.13.13-.27.28-.12.55.16.27.7 1.15 1.5 1.86 1.03.92 1.9 1.2 2.17 1.34.27.13.43.11.58-.07.16-.18.67-.78.85-1.05.18-.27.36-.22.6-.13.25.09 1.57.74 1.84.88.27.13.45.2.51.31.07.11.07.65-.17 1.32Z" />
    </svg>
  );
}
import { SitePopup } from './site-popup';
import { getShopBotLink, TelegramIcon, TG_PROMO_TEXT } from './telegram-promo';

// Phần chung của mọi trang khách (Admin > Cài đặt website): màu, popup, nút Zalo/Messenger/Hotline, mã theo dõi.
// Không chèn vào trang /admin: mã tùy chỉnh không được chạy trong khu quản trị.
export async function SiteChrome() {
  const [x, { d, locale }, tgBot] = await Promise.all([getSiteExtras(), getI18n(), getShopBotLink()]);
  const css = themeCss(x);
  const { gaId, fbPixelId, bodyHtml } = x.tracking;
  const contacts = [
    x.widgets.whatsapp && { href: `https://wa.me/${x.widgets.whatsapp}`, label: d.extras.whatsapp, className: 'bg-[#25d366]', icon: <WhatsAppIcon size={24} /> },
    x.widgets.zalo && { href: `https://zalo.me/${x.widgets.zalo}`, label: d.extras.zalo, className: 'bg-[#0068ff]', icon: <span className="text-[11px] font-extrabold">Zalo</span> },
    x.widgets.messenger && { href: `https://m.me/${x.widgets.messenger}`, label: d.extras.messenger, className: 'bg-gradient-to-br from-[#00b2ff] to-[#a033ff]', icon: <ChatIcon size={22} /> },
    x.widgets.hotline && { href: `tel:${x.widgets.hotline}`, label: `${d.extras.hotline} ${x.widgets.hotline}`, className: 'bg-emerald-600', icon: <PhoneIcon size={20} /> },
  ].filter((c) => !!c);

  return (
    <>
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      {x.popup.enabled && (x.popup.title || x.popup.body) && <SitePopup popup={x.popup} />}
      {/* Nút bot Telegram: góc phải, ngay trên nút chat hỗ trợ (size-14). z-30 để panel chat mở ra che lên. */}
      {tgBot && (
        <a
          href={tgBot}
          target="_blank"
          rel="noopener noreferrer"
          title={TG_PROMO_TEXT[locale].button}
          aria-label={TG_PROMO_TEXT[locale].button}
          className="fixed right-5 bottom-[84px] z-30 grid size-12 place-items-center rounded-full bg-[#229ed9] text-white shadow-lg shadow-sky-500/30 transition hover:scale-105 sm:right-7 sm:bottom-[92px]"
        >
          <TelegramIcon size={24} />
        </a>
      )}
      {contacts.length > 0 && (
        <div className="fixed bottom-4 left-4 z-40 flex flex-col gap-2.5 sm:bottom-6 sm:left-6">
          {contacts.map((c) => (
            <a
              key={c.href}
              href={c.href}
              target={c.href.startsWith('tel:') ? undefined : '_blank'}
              rel="noopener noreferrer"
              title={c.label}
              aria-label={c.label}
              className={`grid size-12 place-items-center rounded-full text-white shadow-lg transition hover:scale-105 ${c.className}`}
            >
              {c.icon}
            </a>
          ))}
        </div>
      )}
      {gaId && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
          <Script id="ga4" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config',${JSON.stringify(gaId)});`}
          </Script>
        </>
      )}
      {fbPixelId && (
        <>
        <Script id="fb-pixel" strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(fbPixelId)});fbq('track','PageView');`}
        </Script>
        <noscript>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img height="1" width="1" style={{ display: 'none' }} alt="" src={`https://www.facebook.com/tr?id=${encodeURIComponent(fbPixelId)}&ev=PageView&noscript=1`} />
        </noscript>
        <Suspense fallback={null}>
          <FbPixelPageView />
        </Suspense>
        </>
      )}
      {/* HTML tùy chỉnh (chat Tawk.to, Crisp…): chỉ super admin sửa được. Script chạy khi tải trang lần đầu. */}
      {bodyHtml.trim() && <div hidden suppressHydrationWarning dangerouslySetInnerHTML={{ __html: bodyHtml }} />}
    </>
  );
}
