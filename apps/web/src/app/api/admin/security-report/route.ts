import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@accszone/database';
import { adminRoute, parseBody } from '@/lib/admin-route';
import { writeAudit } from '@/lib/audit';
import { csvCell } from '@/lib/csv';
import { getClientIp } from '@/lib/http';
import { clearFailedLogins, clearIpBlockCache, ipBlockKey } from '@/lib/ip-block';
import {
  adminAccounts,
  liveFailIps,
  permanentBlocks,
  protectionLayers,
  suspiciousAccounts,
  topBlockedRanges,
  topFailedAccounts,
  vnTime,
} from '@/lib/security-report';

type Table = { title: string; head: string[]; rows: (string | number)[][] };

const PARTS: Record<string, () => Promise<Table>> = {
  'failed-accounts': async () => ({
    title: 'Tài khoản bị nhập sai mật khẩu nhiều nhất (30 ngày)',
    head: ['Tài khoản', 'Số lần sai', 'Bị khoá', 'Đã nạp (USD)'],
    rows: (await topFailedAccounts(100)).map((r) => [r.name, r.count, r.banned ? 'Có' : '', r.deposited ? r.deposited.toFixed(2) : '']),
  }),
  ranges: async () => ({
    title: 'Dải IP bị chặn nhiều nhất',
    head: ['Dải IP', 'Số IP', 'Từ', 'Đến'],
    rows: (await topBlockedRanges(200)).map((r) => [r.range, r.count, vnTime(r.from), vnTime(r.to)]),
  }),
  'live-fails': async () => ({
    title: 'IP đang nhập sai mật khẩu (24 giờ)',
    head: ['IP', 'Số lần sai', 'Trạng thái', 'Tên đã thử', 'Lần sai cuối'],
    rows: (await liveFailIps()).map((r) => [r.ip, r.count, r.blocked ? 'Đang khoá' : 'Theo dõi', r.names.join(', '), vnTime(r.last)]),
  }),
  admins: async () => ({
    title: 'Tài khoản quản trị',
    head: ['Tài khoản', 'Email', 'Quyền', 'Telegram', 'Trạng thái', 'Ngày tạo', 'Đăng nhập gần nhất', 'IP'],
    rows: (await adminAccounts()).map((u) => [
      u.username ?? '',
      u.email,
      u.role === 'SUPER_ADMIN' ? 'Cao nhất' : (u.adminRole?.name ?? 'Nhân viên'),
      u.telegramId ? `${u.telegramName ?? 'Đã kết nối'}${u.adminTelegramIds.length ? ` + ${u.adminTelegramIds.length} phụ` : ''}` : 'Chưa kết nối',
      u.status === 'BANNED' ? 'Bị khoá' : 'Hoạt động',
      vnTime(u.createdAt),
      vnTime(u.lastLoginAt),
      u.lastLoginIp ?? '',
    ]),
  }),
  suspicious: async () => ({
    title: 'Tài khoản đáng ngờ (chưa nạp tiền, không phải admin)',
    head: ['Tài khoản', 'Lý do nghi', 'Ngày tạo', 'IP', 'Sai MK', 'Trạng thái'],
    rows: (await suspiciousAccounts(5000)).map((r) => [r.name, r.reason, vnTime(r.createdAt), r.ip, r.fails, r.banned ? 'Bị khoá' : 'Hoạt động']),
  }),
  blocked: async () => {
    const { rows } = await permanentBlocks('', 1, 100_000);
    return {
      title: 'IP bị chặn vĩnh viễn',
      head: ['IP', 'Số lần', 'Lý do', 'Thời gian chặn', 'Khách đã nạp'],
      rows: rows.map((r) => [r.ip, r.attempts, r.reason, vnTime(r.createdAt), r.payers.map((p) => `${p.name} ($${p.amount.toFixed(2)})`).join(', ')]),
    };
  },
  layers: async () => ({ title: 'Các lớp bảo vệ đang bật', head: ['Lớp bảo vệ', 'Thiết lập hiện tại'], rows: await protectionLayers() }),
};

const NL = String.fromCharCode(13, 10);
const toCsv = (t: Table) => [t.head, ...t.rows].map((r) => r.map((c) => csvCell(String(c))).join(',')).join(NL);

// Xuất Excel (CSV): ?part=<tên bảng> hoặc ?part=all (tất cả bảng nối tiếp nhau)
export const GET = adminRoute(async (req) => {
  const part = req.nextUrl.searchParams.get('part') ?? 'all';
  const names = part === 'all' ? Object.keys(PARTS) : PARTS[part] ? [part] : [];
  if (!names.length) return NextResponse.json({ error: 'Không có bảng này' }, { status: 400 });
  const tables = await Promise.all(names.map((n) => PARTS[n]!()));
  const body = tables.map((t) => (names.length > 1 ? `${csvCell(t.title)}${NL}${toCsv(t)}` : toCsv(t))).join(NL + NL);
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(String.fromCharCode(0xfeff) + body + NL, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="bao-mat-${part}-${date}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});

// Gỡ khoá 1 IP trong bảng "IP nhập sai mật khẩu": xóa bộ đếm sai + bỏ chặn (nếu đang chặn)
const schema = z.object({ action: z.literal('clear'), ip: z.string().trim().min(2).max(64) });
export const POST = adminRoute(async (req, _ctx, user) => {
  const { ip } = await parseBody(req, schema);
  const key = ip.endsWith('::/64') ? ip : ipBlockKey(ip);
  await clearFailedLogins(key.endsWith('::/64') ? key.replace(/::\/64$/, '::1') : key);
  const row = await prisma.blockedIp.findUnique({ where: { ip: key } });
  if (row) await prisma.blockedIp.delete({ where: { id: row.id } });
  await clearIpBlockCache(key);
  await writeAudit({ actorId: user.id, action: 'ip.unblock', entity: 'BlockedIp', entityId: row?.id ?? null, before: row ?? { ip: key }, ip: getClientIp(req) });
  return NextResponse.json({ ok: true });
});
