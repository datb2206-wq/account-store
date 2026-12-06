// Chặn IP (Admin > Block IP). Kiểm tra ở các API quan trọng: đăng nhập, đăng ký, mua hàng, nạp tiền, tải đơn.
//
// Tự chặn:
//  - Đăng nhập sai (đếm trong 24 giờ, cùng IP): 5 lần -> khóa 30 phút, 7 lần -> 60 phút, 9 lần -> VĨNH VIỄN
//  - Sai API key 20 lần / giờ, spam tạo hóa đơn nạp tiền, spam tải đơn hàng -> khóa VĨNH VIỄN
// Mỗi lần khóa báo nhóm Telegram admin; IP thuộc khách đã từng nạp tiền thì báo thêm tin riêng 💎 để admin xem gỡ.
// IPv6: khóa cả dải /64 (1 nhà mạng cấp cho khách nguyên dải, khách đổi địa chỉ trong dải là né được nếu chỉ khóa 1 địa chỉ).
import { escapeHtml, sendAlert, usd } from '@accszone/core';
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

/**
 * Chặn IP (hoặc dải /64 của IPv6) do hệ thống tự phát hiện, rồi báo nhóm Telegram.
 * minutes = null -> vĩnh viễn. Trả về key đã chặn.
 */
export async function autoBlockIp(ip: string, reason: string, minutes: number | null, attempts = 0) {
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
    .create({ data: { actorId: null, action: 'ip.auto_block', entity: 'BlockedIp', entityId: row.id, after: { ip: key, reason, minutes, attempts }, ip } })
    .catch(() => null);
  await alertBlocked(ip, key, reason, minutes).catch(() => null);
  return key;
}

async function alertBlocked(ip: string, key: string, reason: string, minutes: number | null) {
  const where = key.endsWith('::/64') ? { startsWith: key.slice(0, -4) } : { equals: ip };
  const owners = await prisma.user.findMany({
    where: { OR: [{ lastLoginIp: where }, { registerIp: where }] },
    select: { id: true, username: true, email: true, role: true },
    take: 5,
  });
  const head = minutes === null ? '🚨 <b>Khóa VĨNH VIỄN IP</b>' : `🛡 <b>Khóa IP ${fmtMinutes(minutes)}</b>`;
  const who = owners.length ? `\nIP này từng dùng bởi: ${owners.map((u) => `<b>${escapeHtml(u.username ?? u.email)}</b>${u.role !== 'USER' ? ' (ADMIN)' : ''}`).join(', ')}` : '';
  await sendAlert('ipBlock', `${head}\nIP: <code>${escapeHtml(key)}</code>\nLý do: ${escapeHtml(reason)}${who}\nGỡ chặn: Admin → Block IP`);

  // Khách đã nạp tiền bị khóa: tin riêng để admin để ý gỡ (có thể khách quên mật khẩu, không phải kẻ gian)
  if (!owners.length) return;
  const paid = await prisma.transaction.groupBy({
    by: ['userId'],
    where: { userId: { in: owners.map((u) => u.id) }, type: 'DEPOSIT', status: 'COMPLETED' },
    _sum: { amount: true },
  });
  for (const p of paid) {
    const u = owners.find((o) => o.id === p.userId);
    if (!u || !p._sum.amount) continue;
    await sendAlert(
      'ipBlock',
      `💎 <b>Khách đã nạp tiền bị khóa IP</b>\nKhách: <b>${escapeHtml(u.username ?? u.email)}</b> (đã nạp ${usd(p._sum.amount)})\nIP: <code>${escapeHtml(key)}</code> · ${fmtMinutes(minutes)}\nLý do: ${escapeHtml(reason)}\nNếu là khách thật quên mật khẩu: Admin → Block IP → Gỡ chặn.`,
    );
  }
}

/** Gọi khi đăng nhập sai mật khẩu. Trả về true nếu IP vừa bị tự động chặn. */
export async function recordFailedLogin(ip: string) {
  if (!ip || ip === 'unknown') return false;
  const k = `loginfail24:${ipBlockKey(ip)}`;
  const res = await getRedis().multi().incr(k).expire(k, FAIL_WINDOW_SEC, 'NX').exec();
  const n = Number(res?.[0]?.[1] ?? 0);
  const tier = LOGIN_FAIL_TIERS.find(([at]) => n === at) ?? (n > LOGIN_FAIL_TIERS.at(-1)![0] ? LOGIN_FAIL_TIERS.at(-1) : undefined);
  if (!tier) return false;
  await autoBlockIp(ip, `Đăng nhập sai ${n} lần trong 24 giờ`, tier[1], n);
  return true;
}

/** Đăng nhập đúng: xóa bộ đếm sai của IP (admin gõ nhầm vài lần rồi vào được thì không bị tính dồn) */
export async function clearFailedLogins(ip: string) {
  if (!ip || ip === 'unknown') return;
  await getRedis().del(`loginfail24:${ipBlockKey(ip)}`).catch(() => null);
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
