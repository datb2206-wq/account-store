'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { BankIcon, PhoneIcon, WalletIcon } from '@/components/icons';
import { useI18n } from '@/i18n/client';
import { fmt } from '@/i18n/config';
import { translateError } from '@/i18n/errors';
import { rich } from '@/i18n/rich';
import { apiRequest } from '@/lib/client-api';
import { fbTrackOnce } from '@/lib/fb-pixel';
import { BnbLogo, PixLogo, TronLogo, UsdtLogo } from './pay-logos';

export interface BankOption {
  index: number;
  bankName: string;
  currency: string;
  rate: number; // số đơn vị tiền tệ / 1 USD
}

export interface CardOption {
  telcos: { code: string; label: string; fee: number }[];
  amounts: number[];
  wrongValuePercent: number;
  vndRate: number; // VND / 1 USD
}

export interface ManualOption {
  id: string;
  name: string;
  currency: string;
  rate: number;
}

export interface PixOption {
  name: string;
  currency: string;
  rate: number;
  min: number;
  max: number; // 0 = không giới hạn
  auto: boolean; // có link kiểm tra trạng thái -> tự cộng tiền; không có -> khách gửi biên lai, admin duyệt
}

type Network = 'TRC20' | 'BEP20';
type Tab = 'pix' | 'bank' | 'usdt' | 'card' | 'other';

const NETWORK_LABEL: Record<Network, [string, string]> = { TRC20: ['TRC20', 'TRON'], BEP20: ['BEP20', 'BNB Smart Chain'] };

// Tối đa 4 chữ số lẻ: giá sản phẩm đồng bộ từ nhà cung cấp được làm tròn tới 4 chữ số
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });

// Bước 1 của nạp tiền: chọn phương thức + số tiền -> tạo yêu cầu, chuyển sang trang chi tiết
// (ví + QR / số tài khoản, gửi TxID hoặc biên lai). Cả 2 tab luôn hiện; phương thức chưa cấu hình thì báo chưa hỗ trợ.
export function DepositForms({
  banks,
  networks,
  minUsd,
  card = null,
  manual = [],
  pix = null,
}: {
  banks: BankOption[];
  networks: Network[];
  minUsd: number;
  card?: CardOption | null;
  manual?: ManualOption[];
  pix?: PixOption | null;
}) {
  const router = useRouter();
  const { d } = useI18n();
  const t = d.deposit;
  const p = d.pay;
  const [tab, setTab] = useState<Tab>(pix ? 'pix' : banks.length ? 'bank' : 'usdt');
  const [network, setNetwork] = useState<Network | undefined>(networks[0]);
  const [bankIndex, setBankIndex] = useState(banks[0]?.index ?? 0);
  const [amount, setAmount] = useState('');
  const [telco, setTelco] = useState(card?.telcos[0]?.code ?? '');
  const [cardValue, setCardValue] = useState(card?.amounts[0] ?? 0);
  const [serial, setSerial] = useState('');
  const [code, setCode] = useState('');
  const [methodId, setMethodId] = useState(manual[0]?.id ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bank = banks.find((b) => b.index === bankIndex);
  const bankPreview = bank && Number(amount) > 0 ? usd.format(Number(amount) / bank.rate) : null;
  const method = manual.find((m) => m.id === methodId);
  const manualPreview = method && Number(amount) > 0 ? usd.format(Number(amount) / method.rate) : null;
  const telcoInfo = card?.telcos.find((x) => x.code === telco);
  const cardPreview = card && telcoInfo ? usd.format((cardValue * (100 - telcoInfo.fee)) / 100 / card.vndRate) : null;
  const available = { pix: !!pix, bank: banks.length > 0, usdt: networks.length > 0, card: !!card, other: manual.length > 0 }[tab];
  const steps = {
    pix: [p.pixStep1, p.pixStep2, pix?.auto ? p.pixStep3 : p.pixStep3Manual],
    bank: [t.bankStep1, t.bankStep2, t.bankStep3],
    usdt: [t.usdtStep1, t.usdtStep2, t.usdtStep3],
    card: [p.cardStep1, p.cardStep2, p.cardStep3],
    other: [p.manualStep1, p.manualStep2, p.manualStep3],
  }[tab];
  const canSubmit =
    tab === 'card'
      ? serial.trim().length >= 6 && code.trim().length >= 6
      : tab === 'pix' && pix
        ? Number(amount) >= pix.min && (pix.max === 0 || Number(amount) <= pix.max)
        : Number(amount) > 0;

  function switchTo(next: Tab) {
    setTab(next);
    setAmount('');
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    type R = { deposit: { id: string } };
    const res =
      tab === 'pix'
        ? await apiRequest<R>('/api/deposits/pix', 'POST', { amount })
        : tab === 'bank'
        ? await apiRequest<R>('/api/deposits/bank', 'POST', { accountIndex: bankIndex, amount })
        : tab === 'usdt'
          ? await apiRequest<R>('/api/deposits/usdt', 'POST', { network, amount })
          : tab === 'card'
            ? await apiRequest<R>('/api/deposits/card', 'POST', { telco, amount: cardValue, serial, code })
            : await apiRequest<R>('/api/deposits/manual', 'POST', { methodId, amount });
    if (!res.ok) {
      setPending(false);
      const message = res.data.error && !res.data.fields ? res.data.error : Object.values(res.data.fields ?? {})[0]?.[0];
      setError(message ? translateError(message, d) : t.createFailed);
      return;
    }
    // Meta Pixel: khách đã tạo lệnh nạp (chọn cách trả tiền), chưa chắc đã trả
    fbTrackOnce(res.data.deposit.id, 'AddPaymentInfo', { payment_method: tab, ...(tab === 'pix' && Number(amount) > 0 && { value: Number(amount), currency: pix?.currency ?? 'BRL' }) });
    router.push(`/dashboard/deposit/${res.data.deposit.id}`);
  }

  // Thẻ cào / ví điện tử chỉ hiện khi admin đã cấu hình
  const tabs: { key: Tab; label: string; sub?: string; icon: React.ReactNode }[] = [
    ...(pix ? [{ key: 'pix' as const, label: pix.name, sub: 'QR Code · Copia e Cola', icon: <PixLogo size={30} /> }] : []),
    ...(banks.length ? [{ key: 'bank' as const, label: t.tabBank, icon: <BankIcon size={22} /> }] : []),
    {
      key: 'usdt',
      label: t.tabCrypto,
      sub: networks.length ? networks.join(' · ') : 'TRC20 · BEP20',
      icon: <UsdtLogo size={30} />,
    },
    ...(card ? [{ key: 'card' as const, label: p.tabCard, icon: <PhoneIcon size={22} /> }] : []),
    ...(manual.length ? [{ key: 'other' as const, label: p.tabOther, icon: <WalletIcon size={22} /> }] : []),
  ];

  return (
    <form onSubmit={submit} className="card space-y-5">
      <div role="tablist" aria-label={t.title} className={`grid gap-2 ${tabs.length > 4 ? 'grid-cols-2 sm:grid-cols-5' : tabs.length > 2 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
        {tabs.map((it) => (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={tab === it.key}
            onClick={() => switchTo(it.key)}
            className={`flex items-center gap-3 rounded-xl border-2 px-3 py-3 text-left transition ${
              tab === it.key ? 'border-orange-500 bg-orange-50/60 shadow-sm' : 'border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50'
            }`}
          >
            <span className={`flex size-11 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ${tab === it.key ? 'ring-orange-200' : 'ring-zinc-100'} ${it.key === 'bank' || it.key === 'card' || it.key === 'other' ? 'text-zinc-600' : ''}`}>{it.icon}</span>
            <span className="min-w-0">
              <span className={`block text-sm font-bold ${tab === it.key ? 'text-zinc-900' : 'text-zinc-700'}`}>{it.label}</span>
              {it.sub && <span className="block truncate text-[11px] text-zinc-500">{it.sub}</span>}
            </span>
          </button>
        ))}
      </div>

      <ol className="grid gap-2 rounded-lg bg-zinc-50 p-4 text-sm text-zinc-600" aria-label={t.stepsTitle}>
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-orange-600 text-[11px] font-bold text-white">{i + 1}</span>
            {step}
          </li>
        ))}
      </ol>

      {!available ? (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{t.methodUnavailable}</p>
      ) : tab === 'pix' && pix ? (
        <div>
          <label htmlFor="pix-amount" className="label">{p.pixAmount}</label>
          <input
            id="pix-amount"
            inputMode="decimal"
            className="input"
            placeholder={fmt(p.pixMin, { n: `R$ ${pix.min.toLocaleString('pt-BR')}` })}
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\s/g, '').replace(',', '.'))}
          />
          <p className="mt-1 text-xs text-zinc-500">
            {fmt(p.pixMin, { n: `R$ ${pix.min.toLocaleString('pt-BR')}` })}
            {pix.max > 0 && <> · {fmt(p.pixMax, { n: `R$ ${pix.max.toLocaleString('pt-BR')}` })}</>}
          </p>
        </div>
      ) : tab === 'card' && card ? (
        <>
          <div>
            <p className="label">{p.telco}</p>
            <div className="grid grid-cols-3 gap-2">
              {card.telcos.map((x) => (
                <button
                  key={x.code}
                  type="button"
                  aria-pressed={telco === x.code}
                  onClick={() => setTelco(x.code)}
                  className={`rounded-lg border px-2 py-2 text-center text-sm font-semibold transition ${telco === x.code ? 'border-blue-500 bg-blue-50 text-blue-700 ring-1 ring-blue-500' : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50'}`}
                >
                  {x.label}
                  <span className="block text-[11px] font-normal text-zinc-500">-{x.fee}%</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="card-value" className="label">{p.cardValue}</label>
            <select id="card-value" className="input" value={cardValue} onChange={(e) => setCardValue(Number(e.target.value))}>
              {card.amounts.map((a) => <option key={a} value={a}>{a.toLocaleString('vi-VN')}đ</option>)}
            </select>
            {cardPreview && telcoInfo && <p className="mt-1 text-xs text-zinc-500">{rich(p.feeNote, { fee: telcoInfo.fee, amount: <b>{cardPreview}</b> })}</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="card-serial" className="label">{p.serial}</label>
              <input id="card-serial" className="input font-mono" autoComplete="off" value={serial} onChange={(e) => setSerial(e.target.value.replace(/\s/g, ''))} />
            </div>
            <div>
              <label htmlFor="card-code" className="label">{p.code}</label>
              <input id="card-code" className="input font-mono" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))} />
            </div>
          </div>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{fmt(p.wrongValue, { percent: 100 - card.wrongValuePercent })}</p>
        </>
      ) : tab === 'other' ? (
        <>
          <div>
            <label htmlFor="manual-method" className="label">{p.method}</label>
            <select id="manual-method" className="input" value={methodId} onChange={(e) => { setMethodId(e.target.value); setAmount(''); }}>
              {manual.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.currency})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="manual-amount" className="label">{fmt(t.amountIn, { currency: method?.currency ?? '' })}</label>
            <input id="manual-amount" inputMode="decimal" className="input" placeholder={method ? fmt(t.minimumApprox, { n: Math.ceil(minUsd * method.rate).toLocaleString('en-US') }) : ''} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[,\s]/g, ''))} />
            <p className="mt-1 text-xs text-zinc-500">
              {manualPreview ? <>{rich(t.receiveApprox, { amount: <b>{manualPreview}</b> })}</> : null}
              {method && method.currency !== 'USD' && <>{manualPreview ? ' · ' : ''}{fmt(t.rate, { rate: method.rate.toLocaleString('en-US'), currency: method.currency })}</>}
            </p>
          </div>
        </>
      ) : tab === 'usdt' ? (
        <>
          <div>
            <p className="label">{t.network}</p>
            <div className="grid grid-cols-2 gap-2">
              {networks.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={network === n}
                  onClick={() => setNetwork(n)}
                  className={`rounded-lg border px-3 py-2.5 text-left transition ${network === n ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-zinc-200 hover:bg-zinc-50'}`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="relative inline-flex shrink-0">
                      <UsdtLogo size={26} />
                      <span className="absolute -right-1 -bottom-1 flex rounded-full ring-2 ring-white">{n === 'TRC20' ? <TronLogo size={13} /> : <BnbLogo size={13} />}</span>
                    </span>
                    <span>
                      <span className={`block text-sm font-semibold ${network === n ? 'text-blue-700' : 'text-zinc-800'}`}>USDT · {NETWORK_LABEL[n][0]}</span>
                      <span className="block text-xs text-zinc-500">{NETWORK_LABEL[n][1]}</span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="usdt-amount" className="label">{t.amountUsdt}</label>
            <input id="usdt-amount" type="number" inputMode="numeric" min={Math.ceil(minUsd)} step={1} className="input" placeholder={fmt(t.minimum, { n: minUsd })} value={amount} onChange={(e) => setAmount(e.target.value)} />
            <p className="mt-1 text-xs text-zinc-500">{t.uniqueHint}</p>
          </div>
        </>
      ) : (
        <>
          <div>
            <label htmlFor="bank" className="label">{t.bank}</label>
            <select id="bank" className="input" value={bankIndex} onChange={(e) => setBankIndex(Number(e.target.value))}>
              {banks.map((b) => (
                <option key={b.index} value={b.index}>{b.bankName} ({b.currency})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bank-amount" className="label">{fmt(t.amountIn, { currency: bank?.currency ?? '' })}</label>
            <input id="bank-amount" inputMode="decimal" className="input" placeholder={bank ? fmt(t.minimumApprox, { n: Math.ceil(minUsd * bank.rate).toLocaleString('en-US') }) : ''} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[,\s]/g, ''))} />
            <p className="mt-1 text-xs text-zinc-500">
              {bankPreview ? <>{rich(t.receiveApprox, { amount: <b>{bankPreview}</b> })} · </> : null}
              {fmt(t.rate, { rate: bank?.rate.toLocaleString('en-US') ?? '', currency: bank?.currency ?? '' })}
            </p>
          </div>
        </>
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {available && (
        <button type="submit" className="btn-primary w-full py-2.5" disabled={pending || !canSubmit}>
          {pending ? t.creating : tab === 'card' ? p.submitCard : t.continue}
        </button>
      )}
    </form>
  );
}
