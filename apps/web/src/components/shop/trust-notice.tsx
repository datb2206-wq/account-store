import type { Locale } from '@/i18n/config';
import { contactHref } from '@/lib/contact';
import { getSiteConfig } from '@/lib/site';

// Khung thông báo nổi bật đầu trang chủ (nội dung do chủ shop cung cấp). Chỉ hiện ở trang tổng.
const CONTENT = {
  pt: {
    title: 'FORNECEDOR OFICIAL DE CONTINGÊNCIA | REFERÊNCIA NO MERCADO DESDE 2021',
    intro: 'Mais de 1.000.000 contas entregues com sistema 100% automático 24/7, checagem prévia e estoque próprio verificado.',
    items: [
      ['Qualidade Premium', 'Perfis selecionados, aquecidos e prontos para tráfego pago e escala.'],
      ['Exclusividade Total (Zero Revenda)', 'A conta é removida do sistema imediatamente após a compra.'],
      ['Checagem Live Automática', 'Todos os ativos passam por verificação antes da entrega.'],
      ['Recarga Instantânea', 'Saldo liberado na hora via PIX (24/7) e USDT/Crypto.'],
      ['Garantia Real & Suporte Rápido', 'Reposição garantida em caso de erro no 1º login, com atendimento direto no Telegram.'],
    ],
    support: 'Tempo médio de suporte: < 15 min',
    tipLabel: 'Dica profissional',
    tip: 'Recomendamos testar de 1 a 3 unidades com proxy e antidetect limpos antes de comprar em grande volume.',
    tgLabel: 'Suporte no Telegram',
    tgText: 'Dúvidas, reposição ou pedidos em volume? Fale direto com a nossa equipe.',
    tgCta: 'Abrir Telegram',
  },
  en: {
    title: 'OFFICIAL CONTINGENCY SUPPLIER | MARKET REFERENCE SINCE 2021',
    intro: 'Over 1,000,000 accounts delivered with a 100% automatic 24/7 system, pre-checked and verified in-house stock.',
    items: [
      ['Premium quality', 'Selected, warmed-up profiles ready for paid traffic and scaling.'],
      ['Total exclusivity (zero resale)', 'The account is removed from the system right after purchase.'],
      ['Automatic live check', 'Every asset is verified before delivery.'],
      ['Instant top-up', 'Balance credited instantly via PIX (24/7) and USDT/Crypto.'],
      ['Real warranty & fast support', 'Guaranteed replacement if the 1st login fails, with direct support on Telegram.'],
    ],
    support: 'Average support time: < 15 min',
    tipLabel: 'Pro tip',
    tip: 'We recommend testing 1 to 3 units with a clean proxy and antidetect browser before buying in bulk.',
    tgLabel: 'Telegram support',
    tgText: 'Questions, replacements or bulk orders? Talk directly to our team.',
    tgCta: 'Open Telegram',
  },
};

export async function TrustNotice({ locale }: { locale: Locale }) {
  const c = locale === 'pt' ? CONTENT.pt : CONTENT.en;
  const site = await getSiteConfig();
  const tg = contactHref(site.supportTelegram);
  const tgName = site.supportTelegram.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@?/, '@');
  return (
    <section className="fx-glow overflow-hidden rounded-2xl bg-white ring-2 ring-orange-400">
      <div className="fx-gradient relative flex items-start gap-3 overflow-hidden bg-gradient-to-r from-orange-600 via-red-500 to-amber-500 px-5 py-5 text-white">
        <span className="banner-shine" aria-hidden />
        <span className="banner-spark" style={{ left: '12%', top: '25%', animationDelay: '0.4s' }} aria-hidden />
        <span className="banner-spark" style={{ left: '38%', top: '80%', animationDelay: '1.6s' }} aria-hidden />
        <span className="banner-spark" style={{ left: '61%', top: '20%', animationDelay: '2.8s' }} aria-hidden />
        <span className="banner-spark" style={{ left: '84%', top: '70%', animationDelay: '1.0s' }} aria-hidden />
        <span className="banner-spark" style={{ left: '95%', top: '30%', animationDelay: '2.2s' }} aria-hidden />
        <svg viewBox="0 0 24 24" className="fx-beat relative mt-0.5 size-9 shrink-0 drop-shadow" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" strokeLinejoin="round" />
          <path d="m8.5 12 2.5 2.5 4.5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="relative">
          <h2 className="text-lg leading-snug font-extrabold tracking-wide drop-shadow sm:text-xl">{c.title}</h2>
          <p className="mt-1 text-sm text-white/90">{c.intro}</p>
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
            <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" strokeLinecap="round" /></svg>
            {c.support}
          </p>
        </div>
      </div>
      <ul className="grid gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-2">
        {c.items.map(([title, text]) => (
          <li key={title} className="flex gap-2.5 text-sm leading-relaxed text-zinc-700">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-500 text-white" aria-hidden>
              <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 5 5 9-10" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
            <span>
              <b className="text-zinc-900">{title}:</b> {text}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex gap-2.5 border-t border-amber-100 bg-amber-50 px-5 py-3 text-sm text-amber-900">
        <span aria-hidden>💡</span>
        <p>
          <b>{c.tipLabel}:</b> {c.tip}
        </p>
      </div>
      {tg && (
        <a href={tg} target="_blank" rel="noopener noreferrer" className="flex flex-wrap items-center gap-3 border-t border-sky-100 bg-sky-50 px-5 py-3 text-sm text-sky-900 transition hover:bg-sky-100">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#229ED9] text-white" aria-hidden>
            <svg viewBox="0 0 24 24" className="size-4.5" fill="currentColor"><path d="M21.9 4.6 18.7 19.7c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9-8.2c.4-.4-.1-.6-.6-.2L6.3 13.3l-4.8-1.5c-1-.3-1.1-1 .2-1.5L20.5 3.1c.9-.3 1.6.2 1.4 1.5Z" /></svg>
          </span>
          <p className="min-w-0 flex-1">
            <b>{c.tgLabel}:</b> {c.tgText} <b className="whitespace-nowrap text-[#1b87bb]">{tgName}</b>
          </p>
          <span className="fx-pulse-blue rounded-lg bg-[#229ED9] px-4 py-2 text-sm font-bold whitespace-nowrap text-white">{c.tgCta} →</span>
        </a>
      )}
    </section>
  );
}
