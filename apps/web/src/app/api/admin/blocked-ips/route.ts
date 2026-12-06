import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@accszone/database';
import { adminRoute, badRequest, parseBody } from '@/lib/admin-route';
import { writeAudit } from '@/lib/audit';
import { csvCell } from '@/lib/csv';
import { getClientIp } from '@/lib/http';
import { clearIpBlockCache } from '@/lib/ip-block';
import { blockIpSchema } from '@/lib/marketing-schemas';

// Xuất danh sách IP bị chặn ra file CSV (mở bằng Excel)
export const GET = adminRoute(async () => {
  const rows = await prisma.blockedIp.findMany({ orderBy: { createdAt: 'desc' } });
  const now = new Date();
  const vn = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const lines = ['IP,Lý do,Số lần,Khóa lúc,Khóa đến,Trạng thái,Người chặn'];
  for (const r of rows) {
    const state = r.expiresAt === null ? 'Vĩnh viễn' : r.expiresAt > now ? 'Đang khóa' : 'Hết hạn';
    lines.push([r.ip, r.reason, String(r.attempts), vn(r.createdAt), r.expiresAt ? vn(r.expiresAt) : 'Vĩnh viễn', state, r.createdById ? 'Admin' : 'Hệ thống tự chặn'].map(csvCell).join(','));
  }
  const date = now.toISOString().slice(0, 10);
  const NL = String.fromCharCode(13, 10);
  return new NextResponse(String.fromCharCode(0xfeff) + lines.join(NL) + NL, {

    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ip-bi-chan-${date}.csv"`, 'Cache-Control': 'no-store' },
  });
});

export const POST = adminRoute(async (req, _ctx, user) => {
  const { ip, reason, days } = await parseBody(req, blockIpSchema);
  const myIp = getClientIp(req);
  if (ip === myIp) throw badRequest('Không thể chặn chính IP bạn đang dùng', { ip: ['Đây là IP của bạn'] });
  const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null;
  const row = await prisma.blockedIp.upsert({
    where: { ip },
    create: { ip, reason, expiresAt, createdById: user.id },
    update: { reason, expiresAt, createdById: user.id },
  });
  await clearIpBlockCache(ip);
  await writeAudit({ actorId: user.id, action: 'ip.block', entity: 'BlockedIp', entityId: row.id, after: row, ip: myIp });
  return NextResponse.json({ blocked: row }, { status: 201 });
});

// Gỡ chặn nhiều IP một lần (trang Block IP: tích chọn rồi bấm "Xóa IP đã chọn")
const bulkSchema = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(500) });
export const DELETE = adminRoute(async (req, _ctx, user) => {
  const { ids } = await parseBody(req, bulkSchema);
  const rows = await prisma.blockedIp.findMany({ where: { id: { in: ids } } });
  await prisma.blockedIp.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  await Promise.all(rows.map((r) => clearIpBlockCache(r.ip)));
  await writeAudit({ actorId: user.id, action: 'ip.unblock', entity: 'BlockedIp', before: { count: rows.length, ips: rows.map((r) => r.ip) }, ip: getClientIp(req) });
  return NextResponse.json({ ok: true, removed: rows.length });
});
