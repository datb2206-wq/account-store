// Số liệu trang Admin > Bảo mật (báo cáo) và các file Excel (CSV) xuất từ trang đó.
import { getTelegramSettings } from '@accszone/core';
import { prisma } from '@accszone/database';
import { getGateToken } from './admin-gate';
import { FAIL_PREFIX, LOGIN_FAIL_TIERS, idsKey, isIpBlocked, lastKey } from './ip-block';
import { getRedis } from './redis';
import { getSecurity } from './security';
import { isRandomBotName, isReservedUsername } from './validation';

const DAY = 86_400_000;
const STAFF = ['STAFF', 'SUPER_ADMIN'] as const;

export const vnTime = (d: Date | null | undefined) =>
  d ? d.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 19) : '';

// Tổng tiền đã nạp (USD) theo tài khoản
async function depositsOf(userIds: string[]) {
  if (!userIds.length) return new Map<string, number>();
  const rows = await prisma.transaction.groupBy({ by: ['userId'], where: { userId: { in: userIds }, type: 'DEPOSIT', status: 'COMPLETED' }, _sum: { amount: true } });
  return new Map(rows.filter((r) => r._sum.amount && Number(r._sum.amount) > 0).map((r) => [r.userId, Number(r._sum.amount)]));
}

export async function summary() {
  const now = new Date();
  const [temp, perm, admins] = await Promise.all([
    prisma.blockedIp.count({ where: { expiresAt: { gt: now } } }),
    prisma.blockedIp.count({ where: { expiresAt: null } }),
    prisma.user.findMany({ where: { role: { in: [...STAFF] } }, select: { telegramId: true } }),
  ]);
  return { temp, perm, admins: admins.length, adminsNoTelegram: admins.filter((a) => !a.telegramId).length };
}

// Tài khoản bị nhập sai mật khẩu nhiều nhất (30 ngày)
export async function topFailedAccounts(limit = 10) {
  const rows = await prisma.auditLog.groupBy({
    by: ['actorId'],
    where: { action: 'auth.login_failed', createdAt: { gt: new Date(Date.now() - 30 * DAY) }, actorId: { not: null } },
    _count: { _all: true },
    orderBy: { _count: { actorId: 'desc' } },
    take: limit,
  });
  const ids = rows.map((r) => r.actorId!);
  const [users, paid] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, username: true, status: true, role: true } }),
    depositsOf(ids),
  ]);
  return rows.map((r) => {
    const u = users.find((x) => x.id === r.actorId);
    return { id: r.actorId!, name: u ? (u.username ?? u.email) : '(đã xóa)', count: r._count._all, banned: u?.status === 'BANNED', admin: !!u && u.role !== 'USER', deposited: paid.get(r.actorId!) ?? 0 };
  });
}

// Dải IP bị chặn nhiều nhất: IPv4 gộp theo 2 số đầu (14.251.x.x), IPv6 theo 2 nhóm đầu
export async function topBlockedRanges(limit = 10) {
  const rows = await prisma.blockedIp.findMany({ select: { ip: true, createdAt: true } });
  const groups = new Map<string, { count: number; from: Date; to: Date }>();
  for (const r of rows) {
    const range = r.ip.includes(':') ? `${r.ip.split(':').slice(0, 2).join(':')}:…` : `${r.ip.split('.').slice(0, 2).join('.')}.x.x`;
    const g = groups.get(range);
    if (!g) groups.set(range, { count: 1, from: r.createdAt, to: r.createdAt });
    else {
      g.count++;
      if (r.createdAt < g.from) g.from = r.createdAt;
      if (r.createdAt > g.to) g.to = r.createdAt;
    }
  }
  return [...groups.entries()]
    .map(([range, g]) => ({ range, ...g }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

// IP đang nhập sai (bộ đếm 24 giờ trong Redis, luật 5 / 7 / 9 lần)
export async function liveFailIps() {
  const redis = getRedis();
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', `${FAIL_PREFIX}*`, 'COUNT', 500);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0' && keys.length < 2000);
  const out = await Promise.all(
    keys.map(async (k) => {
      const ip = k.slice(FAIL_PREFIX.length);
      const [count, names, last, blocked] = await Promise.all([redis.get(k), redis.smembers(idsKey(ip)), redis.get(lastKey(ip)), isIpBlocked(ip.replace(/::\/64$/, '::1'))]);
      return { ip, count: Number(count ?? 0), names, last: last ? new Date(Number(last)) : null, blocked };
    }),
  );
  return out.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
}

export async function adminAccounts() {
  return prisma.user.findMany({
    where: { role: { in: [...STAFF] } },
    select: { id: true, email: true, username: true, role: true, status: true, createdAt: true, lastLoginAt: true, lastLoginIp: true, telegramId: true, telegramName: true, adminTelegramIds: true, adminRole: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

// Tài khoản đáng ngờ: chưa nạp tiền, không phải admin, khớp ít nhất 1 dấu hiệu
const SQL_RE = /(sql|select|union|drop_?table|insert|delete|script|xss|or1=1|1=1)/i;
const AUTOGEN_RE = /^[a-z]{1,6}\d{5,}$/i; // jp507497, user1796421183
export async function suspiciousAccounts(limit = 200) {
  const since = new Date(Date.now() - 30 * DAY);
  const [users, failed, blocked, sharedIps] = await Promise.all([
    prisma.user.findMany({
      where: { role: 'USER' },
      select: { id: true, email: true, username: true, status: true, createdAt: true, registerIp: true, lastLoginIp: true },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    }),
    prisma.auditLog.groupBy({ by: ['actorId'], where: { action: 'auth.login_failed', createdAt: { gt: since }, actorId: { not: null } }, _count: { _all: true } }),
    prisma.blockedIp.findMany({ select: { ip: true } }),
    prisma.user.groupBy({ by: ['registerIp'], where: { registerIp: { not: null } }, _count: { _all: true }, having: { registerIp: { _count: { gte: 3 } } } }),
  ]);
  const failMap = new Map(failed.map((f) => [f.actorId!, f._count._all]));
  const blockedSet = new Set(blocked.map((b) => b.ip));
  const sharedSet = new Set(sharedIps.map((s) => s.registerIp!));
  const flagged: { id: string; name: string; reason: string; createdAt: Date; ip: string; fails: number; banned: boolean }[] = [];
  for (const u of users) {
    const name = u.username ?? u.email.split('@')[0]!;
    if (u.email.endsWith('@telegram.invalid') && !u.username?.match(/test/i)) continue; // tài khoản bot Telegram tự tạo
    const ip = u.registerIp ?? u.lastLoginIp ?? '';
    const fails = failMap.get(u.id) ?? 0;
    const reasons: string[] = [];
    if (SQL_RE.test(name) || SQL_RE.test(u.email)) reasons.push('Thử tấn công SQL');
    if (isReservedUsername(name)) reasons.push(/test/i.test(name) ? 'Tài khoản test' : 'Mạo danh admin / shop');
    else if (/test/i.test(name)) reasons.push('Tài khoản test');
    if (isRandomBotName(name)) reasons.push('Tên bot ngẫu nhiên');
    else if (AUTOGEN_RE.test(name)) reasons.push('Tên tự sinh');
    if (ip && blockedSet.has(ip)) reasons.push('IP đang bị chặn');
    if (u.registerIp && sharedSet.has(u.registerIp)) reasons.push('Nhiều tài khoản cùng IP');
    if (fails >= 5) reasons.push(`Nhập sai mật khẩu ${fails} lần`);
    if (!reasons.length) continue;
    flagged.push({ id: u.id, name, reason: reasons.join(' · '), createdAt: u.createdAt, ip, fails, banned: u.status === 'BANNED' });
  }
  const paid = await depositsOf(flagged.map((f) => f.id));
  return flagged.filter((f) => !paid.has(f.id)).slice(0, limit);
}

// IP bị chặn vĩnh viễn (có tìm kiếm, phân trang) + khách đã nạp dùng IP đó
export async function permanentBlocks(q: string, page: number, pageSize = 50) {
  const where = { expiresAt: null, ...(q && { OR: [{ ip: { contains: q } }, { reason: { contains: q, mode: 'insensitive' as const } }] }) };
  const [total, rows] = await Promise.all([
    prisma.blockedIp.count({ where }),
    prisma.blockedIp.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  const ips = rows.map((r) => r.ip).filter((ip) => !ip.endsWith('/64'));
  const owners = ips.length
    ? await prisma.user.findMany({ where: { OR: [{ lastLoginIp: { in: ips } }, { registerIp: { in: ips } }] }, select: { id: true, username: true, email: true, lastLoginIp: true, registerIp: true } })
    : [];
  const paid = await depositsOf(owners.map((o) => o.id));
  return {
    total,
    rows: rows.map((r) => {
      const payers = owners.filter((o) => (o.lastLoginIp === r.ip || o.registerIp === r.ip) && paid.has(o.id));
      return { ...r, payers: payers.map((p) => ({ name: p.username ?? p.email, amount: paid.get(p.id)! })) };
    }),
  };
}

// Các lớp bảo vệ đang bật (đọc từ cài đặt thật)
export async function protectionLayers(): Promise<[string, string][]> {
  const [s, tg, gate] = await Promise.all([getSecurity(), getTelegramSettings(), getGateToken()]);
  const tiers = LOGIN_FAIL_TIERS.map(([n, m]) => `${n} lần ${m === null ? 'vĩnh viễn' : m >= 60 ? `${m / 60} giờ` : `${m} phút`}`).join(' · ');
  const tgOn = tg.enabled && tg.alerts.ipBlock;
  return [
    ['Link đăng nhập admin bí mật', gate ? 'Bật · vào /admin hoặc link sai hiện trang 404' : 'TẮT (bật ở Cài đặt bảo mật)'],
    ['Captcha (Cloudflare Turnstile)', s.captcha.enabled ? `Bật · ${[s.captcha.onLogin && 'đăng nhập', s.captcha.onRegister && 'đăng ký'].filter(Boolean).join(' + ')}` : 'Tắt (bật ở Cài đặt bảo mật nếu bị spam)'],
    ['Nhập sai mật khẩu', `Khoá IP: ${tiers}${tgOn ? ' + báo nhóm Telegram' : ''}`],
    ['Tự khoá tài khoản khi sai nhiều lần', 'Đã tắt (tránh bị cố tình khoá tài khoản admin / khách)'],
    ['Sai API key / spam hóa đơn nạp / spam tải đơn', 'Sai API key 20 lần/giờ · tạo hóa đơn nạp > 10 lần/giờ · tải đơn > 30 lần/10 phút → khoá IP vĩnh viễn'],
    ['Chặn tên đăng ký mạo danh', 'admin, acc04, hotro, support, cskh, quantri, test, root, staff… (kể cả chữ hoa, dấu - _ . và kiểu adm1n)'],
    ['Chặn tên bot ngẫu nhiên', 'Bật (VD accaulwg2d4)'],
    ['Giới hạn đăng ký mỗi IP', s.maxAccountsPerIp > 0 ? `${s.maxAccountsPerIp} tài khoản` : 'Không giới hạn'],
    ['Admin chỉ đăng nhập 1 thiết bị', s.singleSessionStaff ? 'Bật' : 'Tắt'],
    ['Thời gian giữ đăng nhập', '7 ngày'],
    ['Lấy IP người truy cập', 'IP thật do Cloudflare ghi (không giả được qua header) · IPv6 khoá cả dải /64'],
    ['Báo nhóm Telegram khi khoá IP', tgOn ? 'Bật (💎 tin riêng nếu là khách đã nạp)' : 'Tắt (bật ở Thông báo Telegram)'],
  ];
}
