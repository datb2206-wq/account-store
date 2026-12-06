import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { after, NextResponse, type NextRequest } from 'next/server';
import { emailLoginAlert } from '@accszone/core';
import { isTelegramPlaceholderEmail } from '@/lib/telegram-account';
import { prisma } from '@accszone/database';
import { GATE_COOKIE, passedGate } from '@/lib/admin-gate';
import { writeAudit } from '@/lib/audit';
import { createSession, setAuthCookies } from '@/lib/auth';
import { getClientIp, jsonError, readJson, tooManyRequests } from '@/lib/http';
import { blockedIpResponse, clearFailedLogins, recordFailedLogin } from '@/lib/ip-block';
import { rateLimit } from '@/lib/rate-limit';
import { CAPTCHA_ERROR, captchaActive, getSecurity, verifyCaptcha } from '@/lib/security';
import { claimSession } from '@/lib/session-guard';
import { fieldErrors, loginSchema } from '@/lib/validation';

// Hash giả để so sánh khi email không tồn tại -> thời gian phản hồi như nhau,
// kẻ tấn công không dò được email nào đã đăng ký.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= bcrypt.hash('timing-safe-dummy-password', 12));

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const blocked = await blockedIpResponse(ip);
  if (blocked) return blocked;
  const ipLimit = await rateLimit(`login:ip:${ip}`, 30, 15 * 60);
  if (!ipLimit.ok) return tooManyRequests(ipLimit.retryAfter);

  const raw = (await readJson(req)) as Record<string, unknown> | null;
  const security = await getSecurity();
  if (captchaActive(security, 'login') && !(await verifyCaptcha(security.captcha.secretKey, raw?.captchaToken, ip))) {
    return jsonError(400, CAPTCHA_ERROR);
  }
  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(400, 'Please check the highlighted fields', { fields: fieldErrors(parsed.error) });
  }
  const { email, password } = parsed.data;

  // KHÔNG khóa theo tài khoản: kẻ gian nhập sai cố ý sẽ khóa được tài khoản admin / khách.
  // Dò mật khẩu bị chặn theo IP (recordFailedLogin: 5 / 7 / 9 lần -> 30 phút / 60 phút / vĩnh viễn).

  // Có @ = email, không có = tên đăng nhập (VD tài khoản tạo qua bot Telegram: tg_123456)
  const user = await prisma.user.findFirst({
    where: email.includes('@') ? { email } : { username: { equals: email, mode: 'insensitive' } },
    select: { id: true, email: true, username: true, role: true, status: true, passwordHash: true },
  });
  const valid = await bcrypt.compare(password, user?.passwordHash ?? (await getDummyHash()));
  const userAgent = req.headers.get('user-agent');
  if (!user || !valid) {
    // Sai nhiều lần từ cùng 1 IP (kể cả dò email không tồn tại) -> tự chặn IP theo bậc. Nhật ký chỉ ghi khi email có thật.
    await recordFailedLogin(ip, { identifier: email, userAgent }).catch((err) => console.error('auto block ip failed', err));
    if (user) await writeAudit({ actorId: user.id, action: 'auth.login_failed', entity: 'User', entityId: user.id, after: { userAgent }, ip }).catch(() => null);
    return jsonError(401, 'Invalid email or password');
  }
  if (user.status === 'BANNED') return jsonError(403, 'This account has been suspended');
  // Tài khoản admin / nhân viên chỉ đăng nhập được sau khi mở link đăng nhập admin bí mật (nếu đang bật).
  // Trả lời giống sai mật khẩu để người ngoài không biết email này là admin.
  if (user.role !== 'USER' && !(await passedGate(req.cookies.get(GATE_COOKIE)?.value ?? ''))) {
    await writeAudit({ actorId: user.id, action: 'auth.login_gate_denied', entity: 'User', entityId: user.id, after: { userAgent }, ip }).catch(() => null);
    return jsonError(401, 'Invalid email or password');
  }

  await Promise.all([
    prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginIp: ip } }),
    clearFailedLogins(ip),
    writeAudit({ actorId: user.id, action: 'auth.login', entity: 'User', entityId: user.id, after: { userAgent }, ip }).catch(() => null),
  ]);

  const { passwordHash: _, status: __, ...publicUser } = user;
  const res = NextResponse.json({ user: publicUser });
  // Email cảnh báo đăng nhập (nếu admin bật), gửi sau khi đã trả kết quả
  if (!isTelegramPlaceholderEmail(user.email)) after(() => emailLoginAlert(user, ip, userAgent ?? ''));
  const sid = randomUUID();
  await claimSession(user.id, user.role, sid);
  setAuthCookies(res, await createSession(user, sid));
  return res;
}
