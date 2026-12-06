import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createPixDeposit } from '@accszone/core';
import { parseBody, userRoute } from '@/lib/admin-route';
import { getClientIp, publicUrl, tooManyRequests } from '@/lib/http';
import { autoBlockIp, blockedIpResponse } from '@/lib/ip-block';
import { rateLimit } from '@/lib/rate-limit';

const schema = z.object({
  amount: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, 'Enter a valid amount')),
});

// Nạp PIX: gọi API cổng PIX tạo mã QR, chuyển khách sang trang thanh toán
export const POST = userRoute(async (req, _ctx, user) => {
  const blocked = await blockedIpResponse(getClientIp(req));
  if (blocked) return blocked;
  const limit = await rateLimit(`deposit:pix:${user.id}`, 10, 60 * 60);
  if (!limit.ok) {
    // Spam tạo hóa đơn nạp tiền (quá 10 lần / giờ) -> khóa IP vĩnh viễn
    await autoBlockIp(getClientIp(req), 'Spam tạo hóa đơn nạp tiền (quá 10 lần / giờ)', null).catch(() => null);
    return tooManyRequests(limit.retryAfter);
  }
  const input = await parseBody(req, schema, 'Please check the highlighted fields');
  // Link callback theo tên miền khách đang mở (VD https://acc04.com): cổng PIX gọi lại khi khách trả xong -> tự cộng tiền
  const deposit = await createPixDeposit(user.id, input, { callbackBase: publicUrl(req, '/').origin });
  return NextResponse.json({ deposit }, { status: 201 });
});
