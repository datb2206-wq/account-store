import type { Metadata } from 'next';
import { prisma } from '@accszone/database';
import { BlockIpTable } from '@/components/admin/block-ip-table';
import { QuickForm } from '@/components/admin/quick-form';
import { FilterBar, PageHeader, Panel } from '@/components/admin/ui';
import { Pagination } from '@/components/pagination';
import { requireStaff } from '@/lib/auth';
import { buildHref } from '@/lib/url';

export const metadata: Metadata = { title: 'Block IP' };

const SIZES = [10, 30, 50, 100];
const PERIODS: Record<string, string> = { '': 'Tất cả', today: 'Hôm nay', week: '7 ngày qua', month: '30 ngày qua' };

// Mốc thời gian theo giờ Việt Nam: đầu ngày hôm nay / 7 ngày / 30 ngày trước
function since(period: string) {
  if (period === 'today') {
    const vn = new Date(Date.now() + 7 * 3_600_000);
    return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()) - 7 * 3_600_000);
  }
  if (period === 'week') return new Date(Date.now() - 7 * 86_400_000);
  if (period === 'month') return new Date(Date.now() - 30 * 86_400_000);
  return undefined;
}

export default async function BlockIpPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; period?: string; size?: string }> }) {
  await requireStaff();
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const period = sp.period && sp.period in PERIODS ? sp.period : '';
  const PAGE_SIZE = SIZES.find((n) => String(n) === sp.size) ?? 30;
  const from = since(period);
  const where = { ...(q && { ip: { contains: q } }), ...(from && { createdAt: { gte: from } }) };
  const [total, rows] = await Promise.all([
    prisma.blockedIp.count({ where }),
    prisma.blockedIp.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader title="Block IP" count={total} />

      <Panel title="Thêm IP cần chặn">
        <QuickForm
          url="/api/admin/blocked-ips"
          submitLabel="+ Chặn IP"
          columns={3}
          fields={[
            { name: 'ip', label: 'Địa chỉ IP', placeholder: 'VD: 113.161.0.1', required: true },
            { name: 'reason', label: 'Lý do', placeholder: 'VD: Spam đơn hàng', required: true },
            { name: 'days', label: 'Chặn trong (ngày)', type: 'number', placeholder: 'Để trống = vĩnh viễn' },
          ]}
        />
        <p className="mt-3 text-xs text-zinc-400">
          IP bị chặn không đăng nhập, đăng ký, mua hàng, tạo lệnh nạp, tải đơn hay gọi API được. Hệ thống tự chặn khi đăng nhập sai 5 / 7 / 9 lần (30 phút / 60 phút / vĩnh viễn), sai API key, spam nạp hoặc spam tải đơn. Xem báo cáo ở trang <a href="/admin/security-report" className="text-indigo-600 hover:underline">Bảo mật</a>.
        </p>
      </Panel>

      <Panel title="Danh sách IP bị chặn">
        <div className="space-y-4">
          <FilterBar resetHref="/admin/block-ip" active={!!q || !!period || PAGE_SIZE !== 30}>
            <input name="q" defaultValue={q} placeholder="Tìm IP" className="input w-56" />
            <select name="period" defaultValue={period} className="input w-40">
              {Object.entries(PERIODS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select name="size" defaultValue={String(PAGE_SIZE)} className="input w-32">
              {SIZES.map((n) => <option key={n} value={n}>Hiện {n} dòng</option>)}
            </select>
          </FilterBar>
          <BlockIpTable
            rows={rows.map((r) => ({ id: r.id, ip: r.ip, attempts: r.attempts, reason: r.reason, createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt?.toISOString() ?? null, auto: !r.createdById }))}
          />
          <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))} hrefFor={(p) => buildHref('/admin/block-ip', { q, period: period || undefined, size: PAGE_SIZE !== 30 ? PAGE_SIZE : undefined, page: p > 1 ? p : undefined })} />
        </div>
      </Panel>
    </div>
  );
}
