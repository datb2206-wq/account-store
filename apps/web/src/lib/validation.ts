import { z } from 'zod';

const email = z.string().trim().toLowerCase().email('Invalid email address').max(254);

// bcrypt chỉ dùng 72 byte đầu -> chặn mật khẩu dài hơn để tránh hiểu nhầm
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((s) => new TextEncoder().encode(s).length <= 72, 'Password is too long');

// Tên mạo danh / tên thử: chặn cả khi viết hoa, chèn - _ . hay đổi chữ thành số (adm1n, t3st, h0tro)
const RESERVED_NAMES = ['admin', 'acc04', 'support', 'hotro', 'cskh', 'moderator', 'official', 'quantri', 'quanly', 'webmaster', 'security'];
// Từ ngắn dễ nằm trong tên thật (contest, latest...): chỉ chặn khi đứng đầu tên (test123, root_vn)
const RESERVED_PREFIX = ['test', 'root', 'staff', 'system', 'owner'];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i', '|': 'l' };
export function isReservedUsername(name: string) {
  const plain = name.toLowerCase().replace(/[\s._-]+/g, '');
  const leet = plain.replace(/[0-9@$!|]/g, (c) => LEET[c] ?? c);
  const leetL = plain.replace(/1/g, 'l').replace(/[0-9@$!|]/g, (c) => LEET[c] ?? c); // 1 cũng hay thay cho l
  if (/^tg_/i.test(name)) return true; // dành cho tài khoản bot Telegram tự tạo (tg_<Telegram ID>)
  const forms = [plain, leet, leetL];
  return RESERVED_NAMES.some((w) => forms.some((f) => f.includes(w))) || RESERVED_PREFIX.some((w) => forms.some((f) => f.startsWith(w)));
}

// Tên bot tạo ngẫu nhiên (VD accaulwg2d4): chuỗi chữ + số lộn xộn, có cụm ≥ 3 phụ âm khó đọc và số chèn ≥ 2 chỗ.
// Bỏ các cụm phụ âm tiếng Việt / tiếng Anh hay gặp trước khi xét để không chặn nhầm tên thật (nguyen, thanh, khoa2k3).
const COMMON_CLUSTERS = /ngh|ng|nh|ch|th|tr|ph|kh|gh|gi|qu|sh|ck|ll|ss|tt|nn|mm|st|str|nd|nt|rt|rd|rn|ld|lt|sch|tch|chr|ght/g;
export function isRandomBotName(name: string) {
  const s = name.toLowerCase();
  if (s.length < 9 || !/^[a-z0-9]+$/.test(s)) return false;
  const digitGroups = s.match(/[0-9]+/g)?.length ?? 0;
  if (digitGroups < 2) return false;
  const letters = s.replace(/[0-9]+/g, ' ').replace(COMMON_CLUSTERS, 'a');
  return /[bcdfghjklmnpqrstvwxz]{3,}/.test(letters);
}

const username = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{3,20}$/, '3–20 characters: letters, numbers, underscore')
    .refine((v) => !isReservedUsername(v), 'This username is not allowed')
    .refine((v) => !isRandomBotName(v), 'This username is not allowed')
    .optional(),
);

export const registerSchema = z.object({ email, password, username });

// Đăng nhập bằng email HOẶC tên đăng nhập (tài khoản tạo qua bot Telegram chỉ có tên đăng nhập dạng tg_123)
export const loginSchema = z.object({
  email: z.union([email, z.string().trim().regex(/^[a-zA-Z0-9_]{3,20}$/, 'Invalid email address')]),
  password: z.string().min(1, 'Password is required').max(200),
});

export const orderSchema = z.object({
  productId: z.string().min(1).max(50),
  quantity: z.coerce.number().int('Quantity must be a whole number').min(1).max(100_000),
  couponCode: z.string().trim().max(40).optional().transform((v) => v || undefined),
});

export const bankDepositSchema = z.object({
  accountIndex: z.coerce.number().int().min(0).max(19),
  amount: z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : v),
    z.string().trim().regex(/^\d{1,15}(\.\d{1,2})?$/, 'Enter a valid amount'),
  ),
});

export const usdtDepositSchema = z.object({
  network: z.enum(['TRC20', 'BEP20']),
  amount: z.coerce.number().int('Whole USDT amounts only (e.g. 25)').min(1).max(100_000),
});

export const verifyDepositSchema = z.object({
  txHash: z.string().trim().max(100).optional(),
});

// Client tự sinh (UUID) mỗi lần mở form mua; gửi lại đúng key khi retry
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

export function fieldErrors(error: z.ZodError) {
  return error.flatten().fieldErrors;
}
