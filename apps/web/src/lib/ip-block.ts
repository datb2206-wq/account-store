// Chặn IP (Admin > Block IP). Kiểm tra ở các API quan trọng: đăng nhập, đăng ký, mua hàng, nạp tiền, tải đơn.
//
// Tự chặn:
//  - Đăng nhập sai (đếm trong 24 giờ, cùng IP): 5 lần -> khóa 30 phút, 7 lần -> 60 phút, 9 lần -> VĨNH VIỄN
//  - Sai API key 20 lần / giờ, spam tạo hóa đơn nạp tiền, spam tải đơn hàng -> khóa VĨNH VIỄN
// Mỗi lần khóa báo nhóm Telegram admin; IP thuộc khách đã từng nạp tiền thì báo thêm tin riêng 💎 để admin xem gỡ.
// IPv6: khóa cả dải /64 (1 nhà mạng cấp cho khách nguyên dải, khách đổi địa chỉ trong dải là né được nếu chỉ khóa 1 địa chỉ).
import { escapeHtml, getConfig, sendAlert, usd } from '@accszone/core';
import { prisma } from '@accszone/database';
import { jsonError } from './http';
import { rateLimit, resetRateLimit } from './rate-limit';
import { getRedis } from './redis';

const CACHE_SEC = 60;
const cacheKey = (ip: string) => `ipblock:${ip}`;

export const IP_BLOCKED_ERROR = 'Access from your IP address has been blocked';

// Bậc khóa khi đăng nhập sai: [số lần sai trong 24 giờ, số phút khóa (null = vĩnh viễn)]
export const LOGIN_FAIL_TIERS: [number, number | null][] = [
  [5, 30],
  [7, 60],
  [9, null],
];
const FAIL_WINDOW_SEC = 24 * 3600;

// Mở rộng IPv6 viết tắt (::) rồi lấy 4 nhóm đầu -> "2402:800:6133:7976::/64". IPv4 giữ nguyên.
export function ipBlockKey(ip: string) {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  if (full.length < 4) return ip;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export async function isIpBlocked(ip: string) {
  if (!ip || ip === 'unknown') return false;
  const keys = [...new Set([ip, ipBlockKey(ip)])];
  const redis = getRedis();
  const cached = await redis.get(cacheKey(ip)).catch(() => null);
  if (cached !== null) return cached === '1';
  const hit = await prisma.blockedIp.findFirst({
    where: { ip: { in: keys }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true },
  });
  await redis.set(cacheKey(ip), hit ? '1' : '0', 'EX', CACHE_SEC).catch(() => null);
  return !!hit;
}

/** Trả về Response 403 nếu IP bị chặn, null nếu cho qua */
export async function blockedIpResponse(ip: string) {
  return (await isIpBlocked(ip)) ? jsonError(403, IP_BLOCKED_ERROR) : null;
}

/** Xóa cache sau khi admin thêm / gỡ chặn để có hiệu lực ngay. Gỡ dải IPv6 /64 thì xóa cache theo mẫu. */
export async function clearIpBlockCache(ip: string) {
  const redis = getRedis();
  if (ip.endsWith('::/64')) {
    const prefix = ip.slice(0, -5);
    const keys = await redis.keys(`${cacheKey(prefix)}*`).catch(() => [] as string[]);
    if (keys.length) await redis.del(...keys).catch(() => null);
    return;
  }
  await redis.del(cacheKey(ip)).catch(() => null);
}

const fmtMinutes = (m: number | null) => (m === null ? 'VĨNH VIỄN' : m >= 60 * 24 ? `${Math.round(m / 60 / 24)} ngày` : m >= 60 ? `${m / 60} giờ` : `${m} phút`);

/** Thông tin thêm cho tin báo khóa IP */
export type BlockContext = {
  failCount?: number; // số lần đăng nhập sai (khóa do dò mật khẩu)
  tried?: string[]; // email / tên đăng nhập đã thử từ IP này
  userAgent?: string | null;
};

/**
 * Chặn IP (hoặc dải /64 của IPv6) do hệ thống tự phát hiện, rồi báo nhóm Telegram.
 * minutes = null -> vĩnh viễn. Trả về key đã chặn.
 */
export async function autoBlockIp(ip: string, reason: string, minutes: number | null, attempts = 0, ctx: BlockContext = {}) {
  if (!ip || ip === 'unknown') return null;
  const key = ipBlockKey(ip);
  const expiresAt = minutes === null ? null : new Date(Date.now() + minutes * 60_000);
  const row = await prisma.blockedIp.upsert({
    where: { ip: key },
    create: { ip: key, reason, attempts, expiresAt },
    update: { reason, attempts: attempts || undefined, expiresAt, createdAt: new Date() },
  });
  await Promise.all([clearIpBlockCache(ip), key !== ip && clearIpBlockCache(key)]);
  await prisma.auditLog
    .create({ data: { actorId: null, action: 'ip.auto_block', entity: 'BlockedIp', entityId: row.id, after: { ip: key, reason, minutes, attempts, tried: ctx.tried ?? [] }, ip } })
    .catch(() => null);
  await alertBlocked(ip, key, reason, minutes, ctx).catch((err) => console.warn('[ip-block] alert failed', err));
  return key;
}

const LINE = '━━━━━━━━━━━━━━';
// 06/12/2026 12:09:02 (giờ Việt Nam)
function vnStamp(d = new Date()) {
  const v = new Date(d.getTime() + 7 * 3_600_000).toISOString();
  return `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)} ${v.slice(11, 19)}`;
}
const lockText = (minutes: number | null) => (minutes === null ? 'khoá vĩnh viễn' : `khoá ${fmtMinutes(minutes)}`);
const sameIp = (ip: string, key: string, other: string | null) => !!other && (other === ip || (key.endsWith('::/64') && ipBlockKey(other) === key));

async function alertBlocked(ip: string, key: string, reason: string, minutes: number | null, ctx: BlockContext) {
  const shown = key.endsWith('::/64') ? key : ip;
  const tried = [...new Set((ctx.tried ?? []).map((t) => t.toLowerCase()))].slice(0, 10);
  const cause = ctx.failCount ? `❌ Sai mật khẩu: ${ctx.failCount} lần → ${lockText(minutes)}` : `❌ ${escapeHtml(reason)} → ${lockText(minutes)}`;
  const ipWhere = key.endsWith('::/64') ? { startsWith: key.slice(0, -4) } : { equals: ip };

  // Khách liên quan: tài khoản bị thử đăng nhập từ IP này + tài khoản từng dùng IP này
  const users = await prisma.user.findMany({
    where: {
      OR: [
        ...(tried.length ? [{ email: { in: tried } }, { username: { in: tried, mode: 'insensitive' as const } }] : []),
        { lastLoginIp: ipWhere },
        { registerIp: ipWhere },
      ],
    },
    select: { id: true, username: true, email: true, balance: true, lastLoginIp: true, registerIp: true },
    take: 20,
  });
  const paid = users.length
    ? await prisma.transaction.groupBy({ by: ['userId'], where: { userId: { in: users.map((u) => u.id) }, type: 'DEPOSIT', status: 'COMPLETED' }, _sum: { amount: true } })
    : [];
  const brl = Number(((await getConfig('currency.rates').catch(() => null)) as Record<string, number> | null)?.BRL ?? 0);
  const money = (v: { toString(): string }) => {
    const n = Number(v.toString());
    return brl > 0 ? `${usd(n)} (≈ R$ ${(n * brl).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : usd(n);
  };

  // Tin 1: khách đã nạp tiền -> tin riêng, cần hỗ trợ
  const depositors = paid.filter((p) => p._sum.amount && Number(p._sum.amount) > 0).slice(0, 3);
  for (const p of depositors) {
    const u = users.find((x) => x.id === p.userId)!;
    const own = sameIp(ip, key, u.lastLoginIp) || sameIp(ip, key, u.registerIp);
    await sendAlert(
      'ipBlock',
      [
        '💎 <b>KHÁCH ĐÃ NẠP BỊ KHOÁ · CẦN HỖ TRỢ</b>',
        LINE,
        `👤 Khách: <b>${escapeHtml(u.username ?? u.email)}</b>`,
        `💰 Đã nạp: ${money(p._sum.amount!)} · Số dư: ${money(u.balance)}`,
        `🌐 IP: <code>${escapeHtml(shown)}</code> ${own ? '(✅ đúng IP của khách)' : '(⚠️ IP lạ)'}`,
        cause,
        `🕒 ${vnStamp()}`,
        LINE,
        own
          ? '🆘 Nhiều khả năng khách quên mật khẩu.\n👉 Khi khách nhắn: gỡ khoá tại Admin → Block IP hoặc đổi mật khẩu hộ khách.'
          : '⚠️ Có thể người khác đang dò tài khoản của khách, xác nhận với khách trước khi gỡ khoá.',
      ].join('\n'),
      { time: false },
    );
  }
  if (depositors.length) return;

  // Tin 2: không phải khách đã nạp
  const permanent = minutes === null;
  const ua = ctx.userAgent?.trim();
  await sendAlert(
    'ipBlock',
    [
      permanent ? `🚨 <b>KHOÁ VĨNH VIỄN IP · ${ctx.failCount ? 'SAI MẬT KHẨU' : 'SPAM'}</b>` : `🔒 <b>KHOÁ IP · ${ctx.failCount ? 'SAI MẬT KHẨU' : 'SPAM'}</b>`,
      LINE,
      `🌐 IP: <code>${escapeHtml(shown)}</code>`,
      ...(tried.length ? [`👤 Tài khoản đã thử: ${escapeHtml(tried.join(', '))}`] : []),
      cause,
      `🕒 ${vnStamp()}`,
      ...(ua ? [`📱 ${escapeHtml(ua.length > 40 ? `${ua.slice(0, 40)}…` : ua)}`] : []),
      LINE,
      ctx.failCount ? 'ℹ️ Không phải khách đã nạp – nhiều khả năng là người dò mật khẩu.' : 'ℹ️ Không phải khách đã nạp.',
      permanent ? '⛔ Không tự mở. Gỡ tại Admin → Block IP nếu cần.' : `⏳ Hết ${fmtMinutes(minutes)} sẽ tự mở.`,
    ].join('\n'),
    { time: false },
  );
}

export const FAIL_PREFIX = 'loginfail24:';
export const idsKey = (key: string) => `loginfail24ids:${key}`;
export const uaKey = (key: string) => `loginfail24ua:${key}`;
export const lastKey = (key: string) => `loginfail24last:${key}`;

/** Gọi khi đăng nhập sai mật khẩu. Trả về true nếu IP vừa bị tự động chặn. */
export async function recordFailedLogin(ip: string, info: { identifier?: string; userAgent?: string | null } = {}) {
  if (!ip || ip === 'unknown') return false;
  const key = ipBlockKey(ip);
  const k = `loginfail24:${key}`;
  const m = getRedis().multi().incr(k).expire(k, FAIL_WINDOW_SEC, 'NX');
  if (info.identifier) m.sadd(idsKey(key), info.identifier.slice(0, 80)).expire(idsKey(key), FAIL_WINDOW_SEC);
  if (info.userAgent) m.set(uaKey(key), info.userAgent.slice(0, 300), 'EX', FAIL_WINDOW_SEC);
  m.set(lastKey(key), String(Date.now()), 'EX', FAIL_WINDOW_SEC);
  const res = await m.exec();
  const n = Number(res?.[0]?.[1] ?? 0);
  const tier = LOGIN_FAIL_TIERS.find(([at]) => n === at) ?? (n > LOGIN_FAIL_TIERS.at(-1)![0] ? LOGIN_FAIL_TIERS.at(-1) : undefined);
  if (!tier) return false;
  const [tried, userAgent] = await Promise.all([getRedis().smembers(idsKey(key)).catch(() => []), getRedis().get(uaKey(key)).catch(() => null)]);
  await autoBlockIp(ip, `Đăng nhập sai ${n} lần trong 24 giờ`, tier[1], n, { failCount: n, tried, userAgent });
  return true;
}

/** Đăng nhập đúng: xóa bộ đếm sai của IP (admin gõ nhầm vài lần rồi vào được thì không bị tính dồn) */
export async function clearFailedLogins(ip: string) {
  if (!ip || ip === 'unknown') return;
  const key = ipBlockKey(ip);
  await getRedis().del(`loginfail24:${key}`, idsKey(key), uaKey(key), lastKey(key)).catch(() => null);
}

/**
 * Đếm hành vi xấu theo IP (sai API key, spam hóa đơn, spam tải đơn): vượt `limit` lần trong `windowSec` -> khóa vĩnh viễn.
 * Trả về true nếu vừa chặn.
 */
export async function countAbuse(kind: string, ip: string, limit: number, windowSec: number, reason: string) {
  if (!ip || ip === 'unknown') return false;
  const key = `abuse:${kind}:${ipBlockKey(ip)}`;
  const r = await rateLimit(key, limit - 1, windowSec).catch(() => ({ ok: true as const }));
  if (r.ok) return false;
  await resetRateLimit(key).catch(() => null);
  await autoBlockIp(ip, reason, null, limit);
  return true;
}
