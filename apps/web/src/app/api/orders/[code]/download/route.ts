import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getClientIp, jsonError } from '@/lib/http';
import { blockedIpResponse, countAbuse } from '@/lib/ip-block';
import { getOrderForUser } from '@/lib/purchase';

// Ô CSV: bọc ngoặc kép khi cần; ô bắt đầu bằng = + - @ bị Excel hiểu là công thức -> thêm ' phía trước
function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// Tải hàng đã mua: ?format=txt (mặc định, mỗi dòng 1 tài khoản) hoặc ?format=csv
// (tách các trường theo dấu "|", VD user|pass|cookie -> 3 cột; có BOM để Excel đọc đúng UTF-8).
// ?view=1: mở file .txt ngay trong trình duyệt thay vì tải về (link file trong Lịch sử mua hàng)
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const ip = getClientIp(req);
  const blocked = await blockedIpResponse(ip);
  if (blocked) return blocked;
  // Spam tải đơn hàng (quá 30 lần / 10 phút từ 1 IP) -> khóa IP vĩnh viễn
  if (await countAbuse('download', ip, 30, 600, 'Spam tải đơn hàng (quá 30 lần / 10 phút)').catch(() => false)) return jsonError(403, 'Access from your IP address has been blocked');
  const user = await getCurrentUser();
  if (!user) return jsonError(401, 'Unauthorized');

  const result = await getOrderForUser((await params).code, user.id);
  if (!result) return jsonError(404, 'Order not found');

  const csv = req.nextUrl.searchParams.get('format') === 'csv';
  const view = !csv && req.nextUrl.searchParams.get('view') === '1';
  const body = csv
    ? '﻿' + result.items.map((line) => line.split('|').map(csvCell).join(',')).join('\r\n') + '\r\n'
    : result.items.join('\n') + '\n';

  return new Response(body, {
    headers: {
      'Content-Type': csv ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8',
      'Content-Disposition': `${view ? 'inline' : 'attachment'}; filename="${result.order.code}.${csv ? 'csv' : 'txt'}"`,
      'Cache-Control': 'no-store',
    },
  });
}
