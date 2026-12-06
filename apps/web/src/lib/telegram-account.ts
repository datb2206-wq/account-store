// Tài khoản tạo tự động khi khách bấm Start ở bot Telegram bán hàng (không cần đăng ký trên web).
// Email là địa chỉ giữ chỗ (không gửi được thư), tên đăng nhập tg_<Telegram ID>, mật khẩu ngẫu nhiên gửi cho khách trong tin chào mừng.
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@accszone/database';
import type { Locale } from '@/i18n/config';
import { writeAudit } from '@/lib/audit';

export const TG_EMAIL_DOMAIN = 'telegram.invalid'; // .invalid: tên miền dành riêng, không bao giờ nhận thư
export const isTelegramPlaceholderEmail = (email: string) => email.endsWith(`@${TG_EMAIL_DOMAIN}`);
export const telegramUsername = (telegramId: number | string) => `tg_${telegramId}`;

// 10 ký tự dễ đọc (bỏ 0/O, 1/l/I) để khách gõ tay được
const PW_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newPassword = () => Array.from({ length: 10 }, () => PW_CHARS[randomInt(PW_CHARS.length)]).join('');

export async function createTelegramAccount(telegramId: number, telegramName: string | null, locale: Locale) {
  const id = String(telegramId);
  // Mật khẩu ngẫu nhiên gửi cho khách trong tin chào mừng (đăng nhập web được ngay, đổi trong 👤 Tài khoản)
  const password = newPassword();
  const passwordHash = await bcrypt.hash(password, 10);
  const create = (username: string | null) =>
    prisma.user.create({
      data: { email: `tg_${id}@${TG_EMAIL_DOMAIN}`, username, passwordHash, telegramId: id, telegramName, locale, emailOptOut: true },
      select: { id: true },
    });
  // Tài khoản mới thật sự được tạo -> ghi nhật ký "Tạo tài khoản" (kèm báo Telegram admin "Thành viên mới")
  const logNew = async (u: { id: string }): Promise<{ id: string; password?: string }> => {
    await writeAudit({ actorId: u.id, action: 'auth.register', entity: 'User', entityId: u.id, after: { via: 'telegram', telegramName }, ip: 'Bot Telegram' }).catch(() => null);
    return { id: u.id, password };
  };
  try {
    return await logNew(await create(telegramUsername(id)));
  } catch (err) {
    if ((err as { code?: string })?.code !== 'P2002') throw err;
    // 2 tin nhắn đến cùng lúc: tài khoản vừa được tạo ở request kia -> dùng lại
    const existing = await prisma.user.findUnique({ where: { telegramId: id }, select: { id: true } });
    if (existing) return existing;
    // Tên tg_<id> đã có người đăng ký trên web -> tạo không kèm tên đăng nhập
    return create(null)
      .then(logNew)
      .catch(() => prisma.user.findUnique({ where: { telegramId: id }, select: { id: true } }));
  }
}
