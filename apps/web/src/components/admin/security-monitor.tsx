// Giám sát bảo mật (Admin > Cài đặt bảo mật): IP đang khóa, IP nhập sai nhiều nhất, tài khoản admin, tài khoản đáng ngờ.
// Server component: đọc thẳng DB mỗi lần mở trang.
import Link from 'next/link';
import { prisma } from '@accszone/database';
import { MiniStat, Panel } from './ui';

const vn = (d: Date | null | undefined) => (d ? d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');

export async function SecurityMonitor() {
  const now = new Date();
  const dayAgo = new Date(Date.now() - 24 * 3600_000);
  const [tempCount, permCount, todayCount, topIps, staff, sharedIps, failed] = await Promise.all([
    prisma.blockedIp.count({ where: { expiresAt: { gt: now } } }),
    prisma.blockedIp.count({ where: { expiresAt: null } }),
    prisma.blockedIp.count({ where: { createdAt: { gt: dayAgo } } }),
    prisma.blockedIp.findMany({ where: { attempts: { gt: 0 } }, orderBy: [{ attempts: 'desc' }, { createdAt: 'desc' }], take: 10 }),
    prisma.user.findMany({
      where: { role: { in: ['STAFF', 'SUPER_ADMIN'] } },
      select: { id: true, email: true, username: true, role: true, status: true, lastLoginAt: true, lastLoginIp: true, telegramName: true, telegramId: true, adminTelegramIds: true },
      orderBy: { lastLoginAt: { sort: 'desc', nulls: 'last' } },
    }),
    // Nhiều tài khoản đăng ký từ cùng 1 IP (dấu hiệu tạo tài khoản ảo)
    prisma.user.groupBy({ by: ['registerIp'], where: { registerIp: { not: null } }, _count: { _all: true }, having: { registerIp: { _count: { gte: 3 } } }, orderBy: { _count: { registerIp: 'desc' } }, take: 10 }),
    // Tài khoản bị nhập sai mật khẩu nhiều trong 24 giờ (có người đang dò)
    prisma.auditLog.groupBy({ by: ['actorId'], where: { action: 'auth.login_failed', createdAt: { gt: dayAgo }, actorId: { not: null } }, _count: { _all: true }, having: { actorId: { _count: { gte: 3 } } }, orderBy: { _count: { actorId: 'desc' } }, take: 10 }),
  ]);
  const failedUsers = failed.length
    ? await prisma.user.findMany({ where: { id: { in: failed.map((f) => f.actorId!) } }, select: { id: true, email: true, username: true, role: true } })
    : [];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <MiniStat icon="🛡" value={tempCount} label="IP đang khóa tạm" tone="amber" />
        <MiniStat icon="🚨" value={permCount} label="IP khóa vĩnh viễn" tone="red" />
        <MiniStat icon="🕒" value={todayCount} label="Khóa trong 24 giờ qua" tone="indigo" />
      </div>

      <Panel
        title="IP nhập sai nhiều nhất"
        bodyClassName="p-0"
        action={
          <div className="flex gap-2">
            <a href="/api/admin/blocked-ips?format=csv" className="btn-ghost border border-zinc-200 text-sm">⬇ Xuất Excel (CSV)</a>
            <Link href="/admin/block-ip" className="btn-ghost border border-zinc-200 text-sm">Gỡ khóa / xem tất cả</Link>
          </div>
        }
      >
        {topIps.length === 0 ? (
          <p className="p-5 text-sm text-zinc-500">Chưa có IP nào bị tự khóa.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table text-sm">
              <thead><tr><th>IP</th><th className="text-right">Số lần</th><th>Lý do</th><th>Khóa đến</th><th>Lúc khóa</th></tr></thead>
              <tbody>
                {topIps.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono">{r.ip}</td>
                    <td className="text-right tabular-nums">{r.attempts}</td>
                    <td>{r.reason}</td>
                    <td>{r.expiresAt ? (r.expiresAt > now ? vn(r.expiresAt) : <span className="text-zinc-400">Đã hết hạn</span>) : <b className="text-rose-600">Vĩnh viễn</b>}</td>
                    <td className="text-zinc-500">{vn(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title={`Tài khoản admin / nhân viên (${staff.length})`} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Đăng nhập gần nhất</th><th>IP</th><th>Telegram</th></tr></thead>
            <tbody>
              {staff.map((u) => (
                <tr key={u.id}>
                  <td>{u.username ?? u.email}{u.status === 'BANNED' && <span className="ml-1 text-rose-600">(đã khóa)</span>}</td>
                  <td>{u.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Nhân viên'}</td>
                  <td className="text-zinc-500">{vn(u.lastLoginAt)}</td>
                  <td className="font-mono">{u.lastLoginIp ?? '—'}</td>
                  <td>{u.telegramId ? (u.telegramName ?? 'Đã kết nối') : '—'}{u.adminTelegramIds.length > 0 && <span className="text-zinc-500"> + {u.adminTelegramIds.length} phụ</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Tài khoản đáng ngờ" bodyClassName="space-y-4 p-5">
        <div>
          <p className="mb-2 text-sm font-medium text-zinc-700">Bị nhập sai mật khẩu ≥ 3 lần trong 24 giờ (có thể đang bị dò)</p>
          {failed.length === 0 ? (
            <p className="text-sm text-zinc-500">Không có.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {failed.map((f) => {
                const u = failedUsers.find((x) => x.id === f.actorId);
                return (
                  <li key={f.actorId}>
                    <b>{u ? (u.username ?? u.email) : f.actorId}</b>{u && u.role !== 'USER' && <span className="text-rose-600"> (ADMIN)</span>}: {f._count._all} lần
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-zinc-700">Một IP đăng ký ≥ 3 tài khoản (nghi tạo tài khoản ảo)</p>
          {sharedIps.length === 0 ? (
            <p className="text-sm text-zinc-500">Không có.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {sharedIps.map((g) => (
                <li key={g.registerIp}>
                  <Link href={`/admin/users?q=${encodeURIComponent(g.registerIp ?? '')}`} className="font-mono text-indigo-600 hover:underline">{g.registerIp}</Link>: {g._count._all} tài khoản
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}
