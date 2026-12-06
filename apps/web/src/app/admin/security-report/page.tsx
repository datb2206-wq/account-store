import type { Metadata } from 'next';
import Link from 'next/link';
import { PrintButton } from '@/components/admin/print-button';
import { ActionButton } from '@/components/admin/quick-form';
import { PageHeader, Panel } from '@/components/admin/ui';
import { Pagination } from '@/components/pagination';
import { requireStaff } from '@/lib/auth';
import {
  adminAccounts,
  liveFailIps,
  permanentBlocks,
  protectionLayers,
  summary,
  suspiciousAccounts,
  topBlockedRanges,
  topFailedAccounts,
  vnTime,
} from '@/lib/security-report';
import { buildHref } from '@/lib/url';

export const metadata: Metadata = { title: 'Bảo mật' };
export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;
const SUSPICIOUS_SHOW = 100;

const Excel = ({ part, label = 'Xuất Excel' }: { part: string; label?: string }) => (
  <a href={`/api/admin/security-report?part=${part}`} className="rounded-md border border-emerald-500 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 print:hidden">
    ⬇ {label}
  </a>
);
const Badge = ({ tone, children }: { tone: 'red' | 'sky' | 'amber' | 'zinc' | 'emerald' | 'violet'; children: React.ReactNode }) => {
  const c = { red: 'bg-red-500 text-white', sky: 'bg-sky-500 text-white', amber: 'bg-amber-100 text-amber-800', zinc: 'bg-zinc-100 text-zinc-600', emerald: 'bg-emerald-500 text-white', violet: 'bg-violet-500 text-white' }[tone];
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${c}`}>{children}</span>;
};
const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const Empty = ({ cols, text }: { cols: number; text: string }) => (
  <tr><td colSpan={cols} className="py-6 text-center text-sm text-zinc-400">{text}</td></tr>
);

function Card({ value, label, tone, icon }: { value: React.ReactNode; label: string; tone: string; icon: string }) {
  return (
    <div className={`relative overflow-hidden rounded-xl p-5 text-white shadow-sm ${tone}`}>
      <p className="text-3xl font-bold tabular-nums">{value}</p>
      <p className="mt-1 text-sm text-white/90">{label}</p>
      <span className="absolute top-3 right-4 text-3xl opacity-60">{icon}</span>
    </div>
  );
}

export default async function SecurityReportPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await requireStaff();
  const sp = await searchParams;
  const q = sp.q?.trim() ?? '';
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const [sum, failedAccounts, ranges, live, admins, suspicious, blocks, layers] = await Promise.all([
    summary(),
    topFailedAccounts(10),
    topBlockedRanges(10),
    liveFailIps(),
    adminAccounts(),
    suspiciousAccounts(500),
    permanentBlocks(q, page, PAGE_SIZE),
    protectionLayers(),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader title="🛡 Bảo mật">
        <div className="flex gap-2 print:hidden">
          <a href="/api/admin/security-report?part=all" className="btn-primary bg-emerald-600 hover:bg-emerald-700">⬇ Xuất tất cả (Excel)</a>
          <PrintButton />
        </div>
      </PageHeader>
      <p className="-mt-3 text-sm text-zinc-500">Cập nhật lúc {vnTime(new Date())} (giờ Việt Nam). Số liệu lấy trực tiếp từ hệ thống, tải lại trang để xem mới nhất.</p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card value={sum.temp} label="IP đang bị khoá tạm thời" tone="bg-gradient-to-r from-amber-500 to-orange-500" icon="🔒" />
        <Card value={sum.perm.toLocaleString('vi-VN')} label="IP bị khoá vĩnh viễn" tone="bg-gradient-to-r from-red-500 to-rose-600" icon="⛔" />
        <Card value={suspicious.length} label="Tài khoản đáng ngờ (chưa nạp)" tone="bg-gradient-to-r from-violet-500 to-purple-600" icon="🕵️" />
        <Card value={sum.admins} label={`Tài khoản quản trị${sum.adminsNoTelegram ? ` · ${sum.adminsNoTelegram} chưa kết nối Telegram` : ''}`} tone="bg-gradient-to-r from-emerald-500 to-teal-600" icon="👤" />
      </div>

      <Panel title="Top nhập sai nhiều nhất" bodyClassName="grid gap-5 p-5 xl:grid-cols-3">
        <div>
          <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-zinc-700">Tài khoản bị nhập sai mật khẩu nhiều nhất</p><Excel part="failed-accounts" label="Excel" /></div>
          <table className="table text-sm">
            <thead><tr><th>#</th><th>Tài khoản</th><th>Số lần sai</th><th>Ghi chú</th></tr></thead>
            <tbody>
              {failedAccounts.length === 0 && <Empty cols={4} text="Chưa có (30 ngày qua)" />}
              {failedAccounts.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>{r.name}{r.admin && <span className="ml-1 text-[11px] text-red-600">(ADMIN)</span>}</td>
                  <td><Badge tone="red">{r.count}</Badge></td>
                  <td className="space-x-1">{r.banned && <Badge tone="sky">Bị khoá</Badge>}{r.deposited > 0 && <Badge tone="amber">💎 Đã nạp {usd(r.deposited)}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-zinc-400">💎 = khách đã nạp, có thể quên mật khẩu, nên liên hệ hỗ trợ.</p>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-zinc-700">Dải IP bị chặn nhiều nhất</p><Excel part="ranges" label="Excel" /></div>
          <table className="table text-sm">
            <thead><tr><th>#</th><th>Dải IP</th><th>Số IP</th><th>Từ – đến</th></tr></thead>
            <tbody>
              {ranges.length === 0 && <Empty cols={4} text="Chưa có IP bị chặn" />}
              {ranges.map((r, i) => (
                <tr key={r.range}>
                  <td>{i + 1}</td>
                  <td className="font-mono text-xs"><Link href={buildHref('/admin/block-ip', { q: r.range.replace(/(\.x\.x|:…)$/, '') })} className="text-indigo-600 hover:underline">{r.range}</Link></td>
                  <td><Badge tone="red">{r.count}</Badge></td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(r.from).slice(5, 16)} → {vnTime(r.to).slice(5, 16)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-zinc-400">Bấm vào dải IP để xem các IP trong dải đó.</p>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-zinc-700">IP đang nhập sai nhiều nhất (24 giờ)</p><Excel part="live-fails" label="Excel" /></div>
          <table className="table text-sm">
            <thead><tr><th>#</th><th>IP</th><th>Số lần sai</th><th>Tên đã thử</th></tr></thead>
            <tbody>
              {live.length === 0 && <Empty cols={4} text="Không có IP nào đang nhập sai" />}
              {live.slice(0, 10).map((r, i) => (
                <tr key={r.ip}>
                  <td>{i + 1}</td>
                  <td className="font-mono text-xs text-rose-600">{r.ip}</td>
                  <td><Badge tone="red">{r.count}</Badge></td>
                  <td className="max-w-40 truncate text-xs" title={r.names.join(', ')}>{r.names.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="IP nhập sai mật khẩu (5 lần khoá 30 phút · 7 lần khoá 60 phút · 9 lần vĩnh viễn)" action={<Excel part="live-fails" />} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>IP</th><th>Số lần sai</th><th>Trạng thái</th><th>Tên đã thử</th><th>Lần sai cuối</th><th className="print:hidden">Thao tác</th></tr></thead>
            <tbody>
              {live.length === 0 && <Empty cols={6} text="Không có IP nào đang bị theo dõi." />}
              {live.map((r) => (
                <tr key={r.ip}>
                  <td className="font-mono text-xs text-rose-600">{r.ip}</td>
                  <td className="tabular-nums">{r.count}</td>
                  <td>{r.blocked ? <Badge tone="red">Đang khoá</Badge> : <Badge tone="sky">Theo dõi</Badge>}</td>
                  <td className="max-w-xs text-xs break-all">{r.names.join(', ')}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(r.last)}</td>
                  <td className="print:hidden">
                    <ActionButton url="/api/admin/security-report" method="POST" body={{ action: 'clear', ip: r.ip }} confirmText={`Gỡ khoá và xóa bộ đếm sai của ${r.ip}?`} label="🔓 Gỡ khoá" className="rounded-md border border-violet-400 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-50" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 pb-4 text-[11px] text-zinc-400">Bộ đếm tính trong 24 giờ, đăng nhập đúng thì tự xóa. Danh sách tài khoản đã thử chỉ có từ lần nâng cấp này.</p>
      </Panel>

      <Panel title="Tài khoản quản trị" action={<Excel part="admins" />} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>Tài khoản</th><th>Quyền</th><th>Telegram</th><th>Trạng thái</th><th>Ngày tạo</th><th>Đăng nhập gần nhất</th><th>IP</th></tr></thead>
            <tbody>
              {admins.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.username ?? u.email}</td>
                  <td>{u.role === 'SUPER_ADMIN' ? <Badge tone="red">Cao nhất</Badge> : <Badge tone="violet">{u.adminRole?.name ?? 'Nhân viên'}</Badge>}</td>
                  <td>{u.telegramId ? <span className="text-xs">{u.telegramName ?? 'Đã kết nối'}{u.adminTelegramIds.length > 0 && ` + ${u.adminTelegramIds.length} phụ`}</span> : <Badge tone="amber">Chưa kết nối</Badge>}</td>
                  <td>{u.status === 'BANNED' ? <Badge tone="red">Bị khoá</Badge> : <Badge tone="emerald">Hoạt động</Badge>}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(u.createdAt)}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(u.lastLoginAt) || '—'}</td>
                  <td className="font-mono text-xs">{u.lastLoginIp ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {sum.adminsNoTelegram > 0 && (
          <p className="mx-5 my-4 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Còn {sum.adminsNoTelegram} tài khoản quản trị chưa kết nối Telegram, sẽ không bấm được nút trong nhóm admin. Kết nối ở Thông báo Telegram.
          </p>
        )}
      </Panel>

      <Panel title={`Tài khoản đáng ngờ (chưa nạp tiền · không phải admin) — ${suspicious.length}`} action={<Excel part="suspicious" />} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>Tên đăng nhập</th><th>Lý do nghi</th><th>Ngày tạo</th><th>IP</th><th>Sai MK</th><th>Trạng thái</th><th className="print:hidden">Xem</th></tr></thead>
            <tbody>
              {suspicious.length === 0 && <Empty cols={7} text="Không có tài khoản đáng ngờ." />}
              {suspicious.slice(0, SUSPICIOUS_SHOW).map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.name}</td>
                  <td className="text-xs">{r.reason}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(r.createdAt)}</td>
                  <td className="font-mono text-xs text-rose-600">{r.ip || '—'}</td>
                  <td className="tabular-nums">{r.fails}</td>
                  <td>{r.banned ? <Badge tone="red">Bị khoá</Badge> : <Badge tone="zinc">Hoạt động</Badge>}</td>
                  <td className="print:hidden"><Link href={`/admin/users?q=${r.id}`} className="rounded-md border border-sky-400 px-2 py-1 text-xs text-sky-700 hover:bg-sky-50">✎</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 pb-4 text-[11px] text-zinc-400">
          Tự nhận diện theo tên (admin / test / bot / tên tự sinh / SQL), IP bị chặn, nhiều tài khoản cùng IP, nhập sai mật khẩu nhiều. Tài khoản đã nạp tiền không đưa vào.
          {suspicious.length > SUSPICIOUS_SHOW && ` Đang hiện ${SUSPICIOUS_SHOW} tài khoản mới nhất, xuất Excel để xem đủ.`}
        </p>
      </Panel>

      <Panel title={`IP bị chặn vĩnh viễn (${blocks.total.toLocaleString('vi-VN')} IP)`} action={<Excel part="blocked" label="Xuất Excel (tất cả)" />} bodyClassName="space-y-3 p-5">
        <form className="flex gap-2 print:hidden">
          <input name="q" defaultValue={q} placeholder="Tìm theo IP hoặc lý do..." className="input max-w-xl flex-1" />
          <button className="btn-primary">🔍 Tìm</button>
          {q && <Link href="/admin/security-report" className="btn-ghost border border-zinc-200">Xóa lọc</Link>}
        </form>
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>IP</th><th>Số lần</th><th>Lý do</th><th>Thời gian chặn</th><th>Khách đã nạp</th><th className="print:hidden">Thao tác</th></tr></thead>
            <tbody>
              {blocks.rows.length === 0 && <Empty cols={6} text={q ? 'Không tìm thấy' : 'Chưa có IP nào bị chặn vĩnh viễn'} />}
              {blocks.rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono text-xs text-rose-600">{r.ip}</td>
                  <td className="tabular-nums">{r.attempts}</td>
                  <td>{r.reason}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vnTime(r.createdAt)}</td>
                  <td className="text-xs">{r.payers.map((p) => <Badge key={p.name} tone="amber">💎 {p.name} ({usd(p.amount)})</Badge>)}</td>
                  <td className="print:hidden">
                    <ActionButton url={`/api/admin/blocked-ips/${r.id}`} confirmText={`Gỡ chặn ${r.ip}?`} label="🔓 Gỡ chặn" className="rounded-md border border-violet-400 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-50" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={page} totalPages={Math.max(1, Math.ceil(blocks.total / PAGE_SIZE))} hrefFor={(p) => buildHref('/admin/security-report', { q: q || undefined, page: p > 1 ? p : undefined })} />
      </Panel>

      <Panel title="Các lớp bảo vệ đang bật" action={<Excel part="layers" />} bodyClassName="p-0">
        <table className="table text-sm">
          <thead><tr><th className="w-1/3">Lớp bảo vệ</th><th>Thiết lập hiện tại</th></tr></thead>
          <tbody>
            {layers.map(([k, v]) => (
              <tr key={k}><td className="font-medium">{k}</td><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
