import { NextResponse } from 'next/server';
import { parseBody, userRoute } from '@/lib/admin-route';
import { createBankDeposit } from '@accszone/core';
import { getClientIp, tooManyRequests } from '@/lib/http';
import { autoBlockIp, blockedIpResponse } from '@/lib/ip-block';
import { rateLimit } from '@/lib/rate-limit';
import { bankDepositSchema } from '@/lib/validation';

export const POST = userRoute(async (req, _ctx, user) => {
  const blocked = await blockedIpResponse(getClientIp(req));
  if (blocked) return blocked;
  const limit = await rateLimit(`deposit:create:${user.id}`, 10, 60 * 60);
  if (!limit.ok) {
    // Spam tạo hóa đơn nạp tiền (quá 10 lần / giờ) -> khóa IP 24 giờ
    await autoBlockIp(getClientIp(req), 'Spam tạo hóa đơn nạp tiền (quá 10 lần / giờ)', 24 * 60).catch(() => null);
    return tooManyRequests(limit.retryAfter);
  }

  const input = await parseBody(req, bankDepositSchema, 'Please check the highlighted fields');
  const deposit = await createBankDeposit(user.id, input);
  return NextResponse.json({ deposit }, { status: 201 });
});
