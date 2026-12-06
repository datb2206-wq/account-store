// Bot admin: chính bot "Thông báo Telegram" (Admin > Thông báo Telegram), bật thêm "Nhận lệnh admin".
// Chỉ nhân viên đã liên kết Telegram (Admin > Thông báo Telegram > Kết nối Telegram của tôi) mới dùng được,
// mỗi lệnh kiểm tra đúng quyền như trên web (lib/permissions.ts) và ghi nhật ký hoạt động.
import { adjustBalance, buildBalanceReport, buildDailyReport, buildMonthlyReport, creditDeposit, DomainError, getTelegramSettings, manualRefundOrder, notifyDeposit, rejectDeposit, supplierClient, type TelegramSettings } from '@accszone/core';
import { Prisma, prisma } from '@accszone/database';
import { periodStarts, periodStats } from './admin-stats';
import { writeAudit } from './audit';
import { invalidateCache, SHOP_STOCK_CACHE } from './cache';
import { formatUsd } from './format';
import { can, type Permission } from './permissions';
import { STAFF_ROLES } from './auth';
import { rateLimit } from './rate-limit';
import { answerCallback, consumeLinkCode, displayName, editOrSend, escapeHtml, getShopBotSettings, sendText, tg, warrantyKey, type Keyboard, type TgMessage, type TgUpdate, type TgUser } from './telegram-bot';
import { getRedis } from './redis';
import { SHOP_TEXT, tr } from './telegram-shop-i18n';
import type { Locale } from '@/i18n/config';

const AUDIT_IP = 'telegram';
// Admin xem tên gốc (thường là tiếng Việt từ web nguồn), không phải bản dịch
const srcName = (v: unknown) => {
  const m = (v && typeof v === 'object' ? v : {}) as Record<string, string>;
  return m.vi ?? m.src ?? m.en ?? Object.values(m)[0] ?? '';
};

interface Staff {
  id: string;
  email: string;
  role: 'USER' | 'STAFF' | 'SUPER_ADMIN';
  adminRole: { permissions: string[] } | null;
}

interface Ctx {
  token: string;
  chatId: number;
  messageId?: number;
  from: TgUser;
  staff: Staff;
}

const MAX_EXTRA = 5; // số Telegram phụ tối đa trên 1 tài khoản nhân viên

const HELP = `🤖 <b>Lệnh admin</b>
/menu — menu nút bấm (tiện dùng trên điện thoại)
/baocao — báo cáo hôm nay (đơn, doanh thu, lãi, nạp, số dư nguồn API)
/baocaothang — báo cáo tháng này (tự gửi 23:55 ngày cuối tháng)
/baocaothang 10/2026 — báo cáo 1 tháng cũ (hoặc /baocaothang truoc = tháng trước)
/doanhthu — doanh thu, lợi nhuận hôm nay / tuần / tháng
/sodu — số dư các nguồn API + tổng + đã tiêu hôm nay
/nap — yêu cầu nạp tiền đang chờ duyệt
/don &lt;mã đơn&gt; — tra đơn, hoàn tiền
/khach &lt;email hoặc username&gt; — xem khách
/congtien &lt;email&gt; &lt;số USD&gt; &lt;ghi chú&gt; — cộng tiền (số âm = trừ)
/sp &lt;từ khóa&gt; — tìm sản phẩm, bật/tắt bán`;

export async function handleAdminUpdate(update: TgUpdate, settings: TelegramSettings) {
  const msg = update.message;
  const cb = update.callback_query;
  const from = msg?.from ?? cb?.from;
  const chat = msg?.chat ?? cb?.message?.chat;
  if (!from || !chat) return;
  const token = settings.botToken;
  const text = msg?.text?.trim() ?? '';

  // Liên kết: /start <mã> (mã tạo ở trang admin, hết hạn sau 10 phút). "/start reply" = mở chat để trả lời bảo hành
  if (chat.type === 'private' && text.startsWith('/start ') && text !== '/start reply') {
    const userId = await consumeLinkCode(text.slice(7).trim());
    const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, status: true, telegramId: true, adminTelegramIds: true } }) : null;
    if (!user || user.status === 'BANNED' || !STAFF_ROLES.includes(user.role)) {
      await sendText(token, chat.id, '⚠️ Link đã hết hạn hoặc không hợp lệ. Mở lại Admin → Thông báo Telegram → "Kết nối Telegram của tôi".');
      return;
    }
    const telegramId = String(from.id);
    // Tài khoản đã gắn Telegram khác -> thêm làm Telegram phụ (không đè Telegram chính), tối đa MAX_EXTRA người
    const asExtra = !!user.telegramId && user.telegramId !== telegramId;
    if (asExtra && !user.adminTelegramIds.includes(telegramId) && user.adminTelegramIds.length >= MAX_EXTRA) {
      await sendText(token, chat.id, `⚠️ Tài khoản này đã có ${MAX_EXTRA} Telegram phụ. Gỡ bớt ở Admin → Thông báo Telegram rồi thử lại.`);
      return;
    }
    // 1 Telegram chỉ thuộc 1 tài khoản nhân viên: gỡ khỏi danh sách phụ của tài khoản khác
    const others = await prisma.user.findMany({ where: { adminTelegramIds: { has: telegramId }, NOT: { id: user.id } }, select: { id: true, adminTelegramIds: true } });
    await prisma.$transaction([
      ...others.map((o) => prisma.user.update({ where: { id: o.id }, data: { adminTelegramIds: o.adminTelegramIds.filter((x) => x !== telegramId) } })),
      ...(asExtra
        ? [prisma.user.update({ where: { id: user.id }, data: { adminTelegramIds: [...new Set([...user.adminTelegramIds, telegramId])] } })]
        : [
            prisma.user.updateMany({ where: { telegramId, NOT: { id: user.id } }, data: { telegramId: null, telegramName: null } }),
            prisma.user.update({ where: { id: user.id }, data: { telegramId, telegramName: displayName(from) || null, adminTelegramIds: user.adminTelegramIds.filter((x) => x !== telegramId) } }),
          ]),
    ]);
    await writeAudit({ actorId: user.id, action: 'telegram.link', entity: 'User', entityId: user.id, after: { telegramId, name: displayName(from), extra: asExtra }, ip: AUDIT_IP });
    await sendText(token, chat.id, `✅ Đã kết nối Telegram với <b>${escapeHtml(user.email)}</b>.\n\n${HELP}`);
    return;
  }

  // Telegram chính hoặc Telegram phụ của 1 tài khoản nhân viên (ưu tiên Telegram chính)
  const fromId = String(from.id);
  const staffSelect = { id: true, email: true, role: true, status: true, adminRole: { select: { permissions: true } } } as const;
  const staff =
    (await prisma.user.findUnique({ where: { telegramId: fromId }, select: staffSelect }).then((u) => (u && STAFF_ROLES.includes(u.role) ? u : null))) ??
    (await prisma.user.findFirst({ where: { adminTelegramIds: { has: fromId }, role: { in: [...STAFF_ROLES] } }, select: staffSelect }));
  if (!staff || staff.status === 'BANNED' || !STAFF_ROLES.includes(staff.role)) {
    // Người lạ: không trả lời trong nhóm; chat riêng thì hướng dẫn
    if (cb) await answerCallback(token, cb.id, 'Bạn chưa kết nối Telegram với tài khoản admin.');
    else if (chat.type === 'private' && text.startsWith('/')) await sendText(token, chat.id, 'Bot này chỉ dành cho quản trị viên.');
    return;
  }
  const limit = await rateLimit(`tg:admin:${from.id}`, 60, 60).catch(() => ({ ok: true as const }));
  if (!limit.ok) return;

  const ctx: Ctx = { token, chatId: chat.id, messageId: cb?.message?.message_id, from, staff };
  try {
    if (cb) {
      await onCallback(ctx, cb.data ?? '', cb.id);
    } else if (text === '/start reply') {
      await relayPendingReply(ctx, text);
    } else if (text.startsWith('/')) {
      await onCommand(ctx, text);
    } else if (msg?.reply_to_message && text && (await relayWarrantyReply(ctx, msg.reply_to_message, text))) {
      // đã chuyển cho khách
    } else if (text) {
      await relayPendingReply(ctx, text);
    }
  } catch (err) {
    const message = DomainError.is(err) ? err.message : err instanceof Error ? err.message : String(err);
    if (!DomainError.is(err)) console.error('[telegram-admin]', err);
    if (cb) await answerCallback(token, cb.id, `❌ ${message}`);
    else await sendText(token, chat.id, `❌ ${escapeHtml(message.slice(0, 500))}`).catch(() => {});
  }
}

type WarrantyTicket = { chat: number; code: string; locale: Locale };
const readTicket = async (chatId: number, messageId?: number) => {
  if (!messageId) return null;
  const raw = await getRedis().get(warrantyKey(chatId, messageId)).catch(() => null);
  return raw ? (JSON.parse(raw) as WarrantyTicket) : null;
};

// Nút "💬 Trả lời khách": bot gửi tin chờ nhập (force_reply) -> admin gõ câu trả lời ngay trên điện thoại
// Nút "💬 Trả lời khách": trong nhóm bot chỉ nhận tin Reply nó (chế độ riêng tư của Telegram) -> hay bị lỡ.
// Nên mở ô nhập ở CHAT RIÊNG với bot admin: tin tiếp theo admin gõ ở đó (15 phút) được chuyển cho khách.
type PendingReply = WarrantyTicket & { group: number; groupMsg?: number };
const pendingKey = (tgId: number) => `tg:wrpend:${tgId}`;
let botUsername: string | null = null;

async function askWarrantyReply(ctx: Ctx, cbId: string) {
  const ticket = await readTicket(ctx.chatId, ctx.messageId);
  if (!ticket) return answerCallback(ctx.token, cbId, 'Yêu cầu này đã quá hạn (30 ngày).');
  const pending: PendingReply = { ...ticket, group: ctx.chatId, groupMsg: ctx.messageId };
  await getRedis().set(pendingKey(ctx.from.id), JSON.stringify(pending), 'EX', 900).catch(() => {});
  const sentPrivate = await sendText(ctx.token, ctx.from.id, `✍️ <b>Trả lời khách</b> · đơn <code>${escapeHtml(ticket.code)}</code>\n\nGõ câu trả lời ngay tại đây rồi gửi (trong 15 phút). Bot sẽ chuyển cho khách qua bot bán hàng.`)
    .then(() => true)
    .catch(() => false);
  if (sentPrivate) {
    if (!botUsername) botUsername = await tg<{ username: string }>(ctx.token, 'getMe').then((m) => m.username).catch(() => null);
    // Mở luôn chat riêng với bot (điện thoại + máy tính)
    if (ctx.chatId !== ctx.from.id && botUsername) {
      return tg(ctx.token, 'answerCallbackQuery', { callback_query_id: cbId, url: `https://t.me/${botUsername}?start=reply` }).catch(() => answerCallback(ctx.token, cbId, '📩 Mở chat riêng với bot admin để gõ câu trả lời'));
    }
    return answerCallback(ctx.token, cbId, '✍️ Gõ câu trả lời ở chat riêng với bot');
  }
  // Chưa từng chat riêng với bot -> nhập ngay trong nhóm (phải Reply tin này)
  await answerCallback(ctx.token, cbId);
  const prompt = await tg<{ message_id: number }>(ctx.token, 'sendMessage', {
    chat_id: ctx.chatId,
    text: `✍️ Bấm <b>Trả lời (Reply)</b> tin này, gõ câu trả lời cho khách (đơn <code>${escapeHtml(ticket.code)}</code>) rồi gửi:`,
    parse_mode: 'HTML',
    reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'Câu trả lời cho khách…' },
    ...(ctx.messageId && { reply_parameters: { message_id: ctx.messageId, allow_sending_without_reply: true } }),
  });
  await getRedis().set(warrantyKey(ctx.chatId, prompt.message_id), JSON.stringify(ticket), 'EX', 86400).catch(() => {});
}

async function sendToCustomer(ctx: Ctx, t: WarrantyTicket, text: string) {
  const shop = await getShopBotSettings();
  if (!shop.enabled || !shop.botToken) {
    await sendText(ctx.token, ctx.chatId, '⚠️ Bot bán hàng đang tắt, không gửi được cho khách.');
    return false;
  }
  const st = SHOP_TEXT[t.locale] ?? SHOP_TEXT.en;
  try {
    await sendText(shop.botToken, t.chat, tr(st, 'wrReply', { code: escapeHtml(t.code), text: escapeHtml(text.slice(0, 3500)) }), [[{ text: st.btnWarranty, callback_data: `wr:${t.code}` }, { text: st.btnMenu, callback_data: 'm' }]]);
  } catch (err) {
    await sendText(ctx.token, ctx.chatId, `❌ Không gửi được cho khách: ${escapeHtml(err instanceof Error ? err.message : String(err))}\n(Khách đã chặn bot hoặc chưa từng bấm Start)`);
    return false;
  }
  await writeAudit({ actorId: ctx.staff.id, action: 'telegram.warranty.reply', entity: 'Order', entityId: t.code, after: { text: text.slice(0, 500) }, ip: AUDIT_IP });
  return true;
}

// Tin admin gõ ở chat riêng (hoặc trong nhóm nếu bot đọc được) sau khi bấm "Trả lời khách"
async function relayPendingReply(ctx: Ctx, text: string) {
  const raw = await getRedis().get(pendingKey(ctx.from.id)).catch(() => null);
  if (!raw) {
    if (text === '/start reply') await sendText(ctx.token, ctx.chatId, 'Không có yêu cầu bảo hành nào đang chờ trả lời. Bấm "💬 Trả lời khách" dưới tin bảo hành trong nhóm.');
    return;
  }
  const p = JSON.parse(raw) as PendingReply;
  if (text === '/start reply') return sendText(ctx.token, ctx.chatId, `✍️ Gõ câu trả lời cho khách (đơn <code>${escapeHtml(p.code)}</code>) rồi gửi:`);
  if (ctx.chatId !== ctx.from.id && ctx.chatId !== p.group) return;
  if (!(await sendToCustomer(ctx, p, text))) return;
  await getRedis().del(pendingKey(ctx.from.id)).catch(() => {});
  if (ctx.chatId === ctx.from.id) await sendText(ctx.token, ctx.chatId, `✅ Đã gửi cho khách (đơn <code>${escapeHtml(p.code)}</code>).`);
  // Ghi lại trong nhóm (trả lời đúng tin bảo hành) để cả nhóm thấy đã trả lời gì
  await tg(ctx.token, 'sendMessage', {
    chat_id: p.group,
    text: `💬 <b>${escapeHtml(ctx.staff.email.split('@')[0] ?? '')}</b> đã trả lời khách · đơn <code>${escapeHtml(p.code)}</code>:\n<blockquote>${escapeHtml(text.slice(0, 1500))}</blockquote>`,
    parse_mode: 'HTML',
    ...(p.groupMsg && { reply_parameters: { message_id: p.groupMsg, allow_sending_without_reply: true } }),
  }).catch(() => {});
}

// Nút "✅ Đã xử lý": đổi nút thành dòng ghi người xử lý + báo khách
async function markWarrantyDone(ctx: Ctx, cbId: string) {
  const ticket = await readTicket(ctx.chatId, ctx.messageId);
  const time = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  await tg(ctx.token, 'editMessageReplyMarkup', {
    chat_id: ctx.chatId,
    message_id: ctx.messageId,
    reply_markup: { inline_keyboard: [[{ text: `✅ Đã xử lý · ${ctx.staff.email.split('@')[0]} · ${time}`, callback_data: 'noop' }]] },
  }).catch(() => {});
  await answerCallback(ctx.token, cbId, '✅ Đã đánh dấu xử lý xong');
  if (!ticket) return;
  const shop = await getShopBotSettings();
  if (shop.enabled && shop.botToken) {
    const st = SHOP_TEXT[ticket.locale] ?? SHOP_TEXT.en;
    await sendText(shop.botToken, ticket.chat, tr(st, 'wrDone', { code: escapeHtml(ticket.code) }), [[{ text: st.btnMenu, callback_data: 'm' }]]).catch(() => {});
  }
  await writeAudit({ actorId: ctx.staff.id, action: 'telegram.warranty.done', entity: 'Order', entityId: ticket.code, ip: AUDIT_IP });
}

// Admin Reply tin "YÊU CẦU BẢO HÀNH" trong nhóm -> gửi câu trả lời cho khách qua bot bán hàng
async function relayWarrantyReply(ctx: Ctx, replied: TgMessage, text: string) {
  const t = await readTicket(ctx.chatId, replied.message_id);
  if (!t) return false; // reply tin khác trong nhóm -> bỏ qua
  if (await sendToCustomer(ctx, t, text)) {
    await getRedis().del(pendingKey(ctx.from.id)).catch(() => {});
    await sendText(ctx.token, ctx.chatId, `✅ Đã gửi trả lời cho khách (đơn <code>${escapeHtml(t.code)}</code>).`);
  }
  return true;
}

function allowed(ctx: Ctx, perm: Permission) {
  return can(ctx.staff, perm);
}
const deny = (ctx: Ctx) => sendText(ctx.token, ctx.chatId, '⛔ Bạn không có quyền thực hiện lệnh này.');

async function onCommand(ctx: Ctx, text: string) {
  const [rawCmd = '', ...rest] = text.split(/\s+/);
  const cmd = rawCmd.split('@')[0]!.toLowerCase(); // /lenh@ten_bot trong nhóm
  const arg = rest.join(' ').trim();
  switch (cmd) {
    case '/start':
    case '/help':
      return sendText(ctx.token, ctx.chatId, HELP);
    case '/menu':
      return showMenu(ctx);
    case '/baocaothang':
      if (!allowed(ctx, 'dashboard.view')) return deny(ctx);
      {
        const offset = monthOffset(arg);
        if (offset === null) return sendText(ctx.token, ctx.chatId, 'Cú pháp: /baocaothang (tháng này) · /baocaothang 10/2026 · /baocaothang 10 · /baocaothang truoc');
        return monthlyReport(ctx, offset);
      }
    case '/baocao':
      return allowed(ctx, 'dashboard.view') ? dailyReport(ctx) : deny(ctx);
    case '/doanhthu':
      return allowed(ctx, 'dashboard.view') ? revenue(ctx) : deny(ctx);
    case '/sodu':
      return allowed(ctx, 'suppliers.view') ? supplierBalances(ctx) : deny(ctx);
    case '/nap':
      return allowed(ctx, 'payments.view') ? pendingDeposits(ctx) : deny(ctx);
    case '/don':
      return allowed(ctx, 'orders.view') ? showOrder(ctx, arg) : deny(ctx);
    case '/khach':
      return allowed(ctx, 'users.view') ? showCustomer(ctx, arg) : deny(ctx);
    case '/congtien':
      return allowed(ctx, 'users.balance') ? addBalance(ctx, rest) : deny(ctx);
    case '/sp':
      return allowed(ctx, 'products.view') ? searchProducts(ctx, arg) : deny(ctx);
    default:
      return sendText(ctx.token, ctx.chatId, HELP);
  }
}

async function onCallback(ctx: Ctx, data: string, cbId: string) {
  const [kind, id = ''] = data.split(':');
  switch (kind) {
    case 'ap':
      if (!allowed(ctx, 'payments.edit')) return answerCallback(ctx.token, cbId, '⛔ Không có quyền duyệt nạp tiền');
      return approveDeposit(ctx, id, cbId);
    case 'rj':
      if (!allowed(ctx, 'payments.edit')) return answerCallback(ctx.token, cbId, '⛔ Không có quyền duyệt nạp tiền');
      return rejectDepositCb(ctx, id, cbId);
    case 'rf':
      if (!allowed(ctx, 'orders.refund')) return answerCallback(ctx.token, cbId, '⛔ Không có quyền hoàn tiền');
      await answerCallback(ctx.token, cbId);
      return editOrSend(ctx.token, ctx.chatId, ctx.messageId, '⚠️ Hoàn <b>toàn bộ</b> tiền đơn này cho khách?', [[{ text: '✅ Đồng ý hoàn tiền', callback_data: `rfy:${id}` }, { text: '✖️ Hủy', callback_data: `od:${id}` }]]);
    case 'rfy':
      if (!allowed(ctx, 'orders.refund')) return answerCallback(ctx.token, cbId, '⛔ Không có quyền hoàn tiền');
      return refundOrder(ctx, id, cbId);
    case 'od': {
      await answerCallback(ctx.token, cbId);
      const o = await prisma.order.findUnique({ where: { id }, select: { code: true } });
      return o ? showOrder(ctx, o.code, true) : undefined;
    }
    // Nút dưới tin báo trong nhóm: mở chi tiết đơn ở tin MỚI (không ghi đè tin báo)
    case 'ov':
    case 'rfn': {
      await answerCallback(ctx.token, cbId);
      const o = await prisma.order.findUnique({ where: { id }, select: { code: true } });
      if (!o) return;
      if (kind === 'rfn' && !allowed(ctx, 'orders.refund')) return sendText(ctx.token, ctx.chatId, '⛔ Bạn không có quyền hoàn tiền.');
      return showOrder(ctx, o.code, false, kind === 'rfn');
    }
    case 'wrp':
      return askWarrantyReply(ctx, cbId);
    case 'wdn':
      return markWarrantyDone(ctx, cbId);
    case 'noop':
      return answerCallback(ctx.token, cbId);
    // Menu nút bấm (/menu)
    case 'mn':
      await answerCallback(ctx.token, cbId);
      return showMenu(ctx);
    case 'bc':
      await answerCallback(ctx.token, cbId, '⏳ Đang lấy báo cáo…');
      return allowed(ctx, 'dashboard.view') ? dailyReport(ctx) : deny(ctx);
    case 'sd':
      await answerCallback(ctx.token, cbId, '⏳ Đang hỏi số dư các nguồn…');
      return allowed(ctx, 'suppliers.view') ? supplierBalances(ctx) : deny(ctx);
    case 'bm':
      await answerCallback(ctx.token, cbId, '⏳ Đang tính báo cáo tháng…');
      return allowed(ctx, 'dashboard.view') ? monthlyReport(ctx, Math.max(Math.min(Number(id) || 0, 0), -60)) : deny(ctx);
    case 'dt':
      await answerCallback(ctx.token, cbId);
      return allowed(ctx, 'dashboard.view') ? revenue(ctx) : deny(ctx);
    case 'np':
      await answerCallback(ctx.token, cbId);
      return allowed(ctx, 'payments.view') ? pendingDeposits(ctx) : deny(ctx);
    case 'tp':
      if (!allowed(ctx, 'products.edit')) return answerCallback(ctx.token, cbId, '⛔ Không có quyền sửa sản phẩm');
      return toggleProduct(ctx, id, cbId);
    default:
      return answerCallback(ctx.token, cbId);
  }
}

// ---------------------------------------------------------------- Thống kê
async function revenue(ctx: Ctx) {
  const p = periodStarts();
  const [today, week, month] = await Promise.all([periodStats(p.today), periodStats(p.week), periodStats(p.month)]);
  const line = (label: string, s: Awaited<ReturnType<typeof periodStats>>) =>
    `<b>${label}</b>: ${s.orders} đơn · doanh thu <b>${formatUsd(s.revenue)}</b> · lãi <b>${formatUsd(s.profit)}</b> · ${s.users} khách mới`;
  return sendText(ctx.token, ctx.chatId, ['📊 <b>Doanh thu</b>', line('Hôm nay', today), line('Tuần này', week), line('Tháng này', month)].join('\n'));
}

const menuKb = (): Keyboard => [
  [{ text: '📊 Báo cáo hôm nay', callback_data: 'bc' }, { text: '💼 Số dư nguồn API', callback_data: 'sd' }],
  [{ text: '🗓 Báo cáo tháng', callback_data: 'bm' }, { text: '📈 Doanh thu', callback_data: 'dt' }],
  [{ text: '💳 Nạp chờ duyệt', callback_data: 'np' }],
];

function showMenu(ctx: Ctx) {
  return sendText(
    ctx.token,
    ctx.chatId,
    '🤖 <b>Menu admin</b>\nBấm nút bên dưới.\n\nTra cứu thì gõ lệnh:\n/don &lt;mã đơn&gt; · /khach &lt;email/username&gt; · /sp &lt;từ khóa&gt;\n/congtien &lt;email&gt; &lt;số USD&gt; &lt;ghi chú&gt;',
    menuKb(),
  );
}

// "" = tháng này; "truoc" = tháng trước; "10" = tháng 10 gần nhất (năm nay, hoặc năm ngoái nếu chưa tới); "10/2026"
function monthOffset(arg: string): number | null {
  const a = arg.trim().toLowerCase();
  if (!a) return 0;
  if (/^(truoc|trước|prev|-1)$/.test(a)) return -1;
  const m = a.match(/^(\d{1,2})(?:[/.-](\d{4}))?$/);
  if (!m) return null;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return null;
  const vn = new Date(Date.now() + 7 * 3600_000);
  const curY = vn.getUTCFullYear();
  const curM = vn.getUTCMonth() + 1;
  let year = m[2] ? Number(m[2]) : curY;
  if (!m[2] && month > curM) year -= 1;
  const offset = year * 12 + month - (curY * 12 + curM);
  return offset > 0 || offset < -60 ? null : offset;
}

async function monthlyReport(ctx: Ctx, offset: number) {
  const text = await buildMonthlyReport(offset);
  const nav = [{ text: '⬅️ Tháng trước', callback_data: `bm:${offset - 1}` }, ...(offset < 0 ? [{ text: 'Tháng sau ➡️', callback_data: `bm:${offset + 1}` }] : [{ text: '🔄 Cập nhật', callback_data: 'bm:0' }])];
  return sendText(ctx.token, ctx.chatId, text, [nav]);
}

async function dailyReport(ctx: Ctx) {
  const text = await buildDailyReport();
  return sendText(ctx.token, ctx.chatId, text.replace('Báo cáo cuối ngày', 'Báo cáo hôm nay (tới lúc này)'), [[{ text: '🔄 Cập nhật', callback_data: 'bc' }, { text: '💼 Số dư nguồn API', callback_data: 'sd' }]]);
}

async function supplierBalances(ctx: Ctx) {
  const r = await buildBalanceReport();
  return sendText(ctx.token, ctx.chatId, r.text, [[{ text: '🔄 Cập nhật số dư', callback_data: 'sd' }, { text: '📊 Báo cáo hôm nay', callback_data: 'bc' }]]);
}

// ---------------------------------------------------------------- Nạp tiền
const METHOD: Record<string, string> = { USDT_TRC20: 'USDT TRC20', USDT_BEP20: 'USDT BEP20', BANK_TRANSFER: 'Ngân hàng', MOMO: 'MoMo', CUSTOM: 'Nạp thủ công', CARD: 'Thẻ cào', PIX: 'PIX' };

export function depositText(t: { id: string; method: string; amount: Prisma.Decimal; customerRef: string | null; bankRef: string | null; transferCode: string | null; originalAmount: Prisma.Decimal | null; originalCurrency: string | null; proofImageUrl: string | null; user: { email: string; username: string | null } }) {
  return [
    `💳 <b>Yêu cầu nạp chờ duyệt</b>`,
    `Khách: <b>${escapeHtml(t.user.username ?? t.user.email)}</b>`,
    `Phương thức: ${METHOD[t.method] ?? t.method}`,
    `Số tiền: <b>${formatUsd(t.amount)}</b>${t.originalAmount && t.originalCurrency ? ` (${Number(t.originalAmount).toLocaleString('en-US')} ${t.originalCurrency})` : ''}`,
    ...(t.transferCode ? [`Nội dung CK: <code>${escapeHtml(t.transferCode)}</code>`] : []),
    ...(t.customerRef ? [`Mã GD khách khai: <code>${escapeHtml(t.customerRef)}</code>`] : []),
    ...(t.method === 'PIX' && t.bankRef ? [`Mã PIX: <code>${escapeHtml(t.bankRef.replace(/^pix:/, ''))}</code> (đối chiếu bên cổng PIX)`] : []),
    ...(t.proofImageUrl ? ['📎 Có biên lai (xem trên web)'] : []),
  ].join('\n');
}

// Chống mã trùng: mã GD khách khai đã xuất hiện ở yêu cầu nạp khác (dùng lại biên lai / 1 lần trả báo cho 2 lệnh)
async function duplicateRefs(t: { id: string; customerRef: string | null; bankRef: string | null }) {
  const or: Prisma.TransactionWhereInput[] = [];
  const ref = t.customerRef?.trim();
  if (ref) or.push({ customerRef: { equals: ref, mode: 'insensitive' } }, { bankRef: { equals: ref, mode: 'insensitive' } });
  if (t.bankRef) or.push({ bankRef: t.bankRef });
  if (!or.length) return [];
  return prisma.transaction.findMany({
    where: { type: 'DEPOSIT', id: { not: t.id }, status: { in: ['PENDING', 'COMPLETED'] }, OR: or },
    select: { id: true, status: true, amount: true, user: { select: { email: true, username: true } } },
    take: 5,
  });
}

function duplicateText(list: Awaited<ReturnType<typeof duplicateRefs>>) {
  if (!list.length) return '';
  const done = list.filter((x) => x.status === 'COMPLETED').length;
  return [
    '',
    `⚠️ <b>MÃ TRÙNG</b>: mã giao dịch này đã có ở ${list.length} yêu cầu nạp khác${done ? ` (${done} đã được cộng tiền)` : ''}:`,
    ...list.map((x) => `• ${escapeHtml(x.user.username ?? x.user.email)} · ${formatUsd(x.amount)} · ${x.status === 'COMPLETED' ? 'đã duyệt' : 'đang chờ'}`),
    'Không duyệt qua Telegram được, kiểm tra kỹ trên web.',
  ].join('\n');
}

export const depositButtons = (id: string): Keyboard => [[{ text: '✅ Duyệt', callback_data: `ap:${id}` }, { text: '❌ Từ chối', callback_data: `rj:${id}` }]];

const depositSelect = {
  id: true,
  method: true,
  amount: true,
  customerRef: true,
  bankRef: true,
  transferCode: true,
  originalAmount: true,
  originalCurrency: true,
  proofImageUrl: true,
  network: true,
  txHash: true,
  user: { select: { email: true, username: true } },
} satisfies Prisma.TransactionSelect;

async function pendingDeposits(ctx: Ctx) {
  const list = await prisma.transaction.findMany({
    where: { type: 'DEPOSIT', status: 'PENDING', claimedAt: { not: null } },
    orderBy: { claimedAt: 'asc' },
    take: 10,
    select: depositSelect,
  });
  if (!list.length) return sendText(ctx.token, ctx.chatId, '✅ Không có yêu cầu nạp nào đang chờ duyệt.');
  for (const t of list) {
    const dup = await duplicateRefs(t);
    await sendText(ctx.token, ctx.chatId, depositText(t) + duplicateText(dup), dup.length ? undefined : depositButtons(t.id));
  }
}

async function approveDeposit(ctx: Ctx, id: string, cbId: string) {
  const t = await prisma.transaction.findFirst({ where: { id, type: 'DEPOSIT' }, select: { ...depositSelect, status: true } });
  if (!t) return answerCallback(ctx.token, cbId, 'Không tìm thấy yêu cầu nạp');
  // USDT duyệt tay phải có TxID để chặn cộng tiền 2 lần cho 1 giao dịch -> làm trên web
  if (t.network && !t.txHash) return answerCallback(ctx.token, cbId, 'Nạp USDT cần nhập TxID: hãy duyệt trên trang web.');
  // Mã GD trùng với yêu cầu khác -> không cho duyệt nhanh qua Telegram
  const dup = await duplicateRefs(t);
  if (dup.length) {
    await answerCallback(ctx.token, cbId, '⚠️ Mã giao dịch trùng với yêu cầu khác, hãy kiểm tra và duyệt trên web.');
    return editOrSend(ctx.token, ctx.chatId, ctx.messageId, depositText(t) + duplicateText(dup));
  }
  const result = await prisma.$transaction((tx) => creditDeposit(tx, id, { reviewedById: ctx.staff.id, note: 'Duyệt qua Telegram' }));
  await writeAudit({ actorId: ctx.staff.id, action: 'transaction.approve', entity: 'Transaction', entityId: id, before: { status: t.status, amount: t.amount }, after: { status: 'COMPLETED', amount: result.amount, via: 'telegram' }, ip: AUDIT_IP });
  await answerCallback(ctx.token, cbId, '✅ Đã duyệt');
  await editOrSend(ctx.token, ctx.chatId, ctx.messageId, `${depositText(t)}\n\n✅ <b>Đã duyệt</b> bởi ${escapeHtml(ctx.staff.email)} · số dư khách: ${formatUsd(result.balanceAfter)}`);
  void notifyDeposit(id);
}

async function rejectDepositCb(ctx: Ctx, id: string, cbId: string) {
  const t = await prisma.transaction.findFirst({ where: { id, type: 'DEPOSIT' }, select: depositSelect });
  if (!t) return answerCallback(ctx.token, cbId, 'Không tìm thấy yêu cầu nạp');
  await rejectDeposit(id, ctx.staff.id, 'Từ chối qua Telegram');
  await writeAudit({ actorId: ctx.staff.id, action: 'transaction.reject', entity: 'Transaction', entityId: id, after: { status: 'REJECTED', via: 'telegram' }, ip: AUDIT_IP });
  await answerCallback(ctx.token, cbId, 'Đã từ chối');
  await editOrSend(ctx.token, ctx.chatId, ctx.messageId, `${depositText(t)}\n\n❌ <b>Đã từ chối</b> bởi ${escapeHtml(ctx.staff.email)}`);
}

// ---------------------------------------------------------------- Đơn hàng
const STATUS: Record<string, string> = { COMPLETED: '✅ Hoàn tất', PENDING: '⏳ Đang xử lý', FAILED: '❌ Lỗi', REFUNDED: '↩️ Đã hoàn tiền' };

async function showOrder(ctx: Ctx, code: string, edit = false, askRefund = false) {
  if (!code) return sendText(ctx.token, ctx.chatId, 'Cú pháp: /don &lt;mã đơn&gt;');
  const o = await prisma.order.findFirst({
    where: { code: { equals: code.trim(), mode: 'insensitive' } },
    select: {
      id: true,
      code: true,
      status: true,
      quantity: true,
      totalAmount: true,
      unitCost: true,
      failReason: true,
      createdAt: true,
      user: { select: { email: true, username: true } },
      product: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  });
  if (!o) return sendText(ctx.token, ctx.chatId, `Không tìm thấy đơn <code>${escapeHtml(code)}</code>.`);
  const text = [
    `🧾 <b>Đơn ${o.code}</b> — ${STATUS[o.status] ?? o.status}`,
    `Sản phẩm: ${escapeHtml(srcName(o.product.name))} × ${o.quantity}`,
    `Khách: ${escapeHtml(o.user.username ?? o.user.email)}`,
    `Thành tiền: <b>${formatUsd(o.totalAmount)}</b>${o.unitCost ? ` · vốn ${formatUsd(o.unitCost.mul(o.quantity))}` : ''}`,
    `Nguồn: ${o.supplier ? escapeHtml(o.supplier.name) : 'Kho riêng'}`,
    `Thời gian: ${o.createdAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
    ...(o.failReason ? [`Lý do: ${escapeHtml(o.failReason)}`] : []),
  ].join('\n');
  const refundable = o.status === 'COMPLETED' || o.status === 'PENDING';
  if (askRefund && refundable) {
    // Bấm "Hoàn tiền" ở tin báo: hiện đơn + hỏi xác nhận luôn (bấm nhầm không mất tiền)
    return sendText(ctx.token, ctx.chatId, `${text}\n\n⚠️ Hoàn <b>toàn bộ</b> tiền đơn này cho khách?`, [[{ text: '✅ Đồng ý hoàn tiền', callback_data: `rfy:${o.id}` }, { text: '✖️ Hủy', callback_data: `od:${o.id}` }]]);
  }
  const kb: Keyboard = refundable ? [[{ text: '💸 Hoàn tiền toàn bộ', callback_data: `rf:${o.id}` }]] : [];
  return edit ? editOrSend(ctx.token, ctx.chatId, ctx.messageId, text, kb) : sendText(ctx.token, ctx.chatId, text, kb);
}

async function refundOrder(ctx: Ctx, orderId: string, cbId: string) {
  const result = await manualRefundOrder({ orderId, actorId: ctx.staff.id, reason: 'Hoàn tiền qua Telegram' });
  await answerCallback(ctx.token, cbId, `✅ Đã hoàn ${formatUsd(result.amount)}`);
  return showOrder(ctx, (await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { code: true } })).code, true);
}

// ---------------------------------------------------------------- Khách hàng
async function findCustomer(q: string) {
  const v = q.trim();
  if (!v) return null;
  return prisma.user.findFirst({
    where: { OR: [{ email: { equals: v, mode: 'insensitive' } }, { username: { equals: v, mode: 'insensitive' } }] },
    select: { id: true, email: true, username: true, balance: true, status: true, role: true, createdAt: true, telegramName: true },
  });
}

async function showCustomer(ctx: Ctx, q: string) {
  if (!q) return sendText(ctx.token, ctx.chatId, 'Cú pháp: /khach &lt;email hoặc username&gt;');
  const u = await findCustomer(q);
  if (!u) return sendText(ctx.token, ctx.chatId, 'Không tìm thấy khách này.');
  const [orders, deposits] = await Promise.all([
    prisma.order.aggregate({ where: { userId: u.id, status: 'COMPLETED' }, _count: true, _sum: { totalAmount: true } }),
    prisma.transaction.aggregate({ where: { userId: u.id, type: 'DEPOSIT', status: 'COMPLETED' }, _sum: { amount: true } }),
  ]);
  return sendText(
    ctx.token,
    ctx.chatId,
    [
      `👤 <b>${escapeHtml(u.username ?? u.email)}</b>${u.status === 'BANNED' ? ' · 🔒 bị khóa' : ''}`,
      `Email: ${escapeHtml(u.email)}`,
      `Số dư: <b>${formatUsd(u.balance)}</b>`,
      `Đã nạp: ${formatUsd(deposits._sum.amount)} · Đã mua: ${orders._count} đơn (${formatUsd(orders._sum.totalAmount)})`,
      `Telegram: ${u.telegramName ? escapeHtml(u.telegramName) : 'chưa kết nối'}`,
      `Đăng ký: ${u.createdAt.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
    ].join('\n'),
  );
}

async function addBalance(ctx: Ctx, args: string[]) {
  const [who = '', amountRaw = '', ...noteParts] = args;
  const note = noteParts.join(' ').trim();
  if (!who || !/^-?\d+(\.\d{1,6})?$/.test(amountRaw) || Number(amountRaw) === 0 || !note) {
    return sendText(ctx.token, ctx.chatId, 'Cú pháp: /congtien &lt;email&gt; &lt;số USD&gt; &lt;ghi chú&gt;\nVD: /congtien khach@gmail.com 10 bù đơn lỗi (số âm = trừ tiền)');
  }
  const u = await findCustomer(who);
  if (!u) return sendText(ctx.token, ctx.chatId, 'Không tìm thấy khách này.');
  const tx = await adjustBalance(ctx.staff.id, u.id, new Prisma.Decimal(amountRaw).toFixed(6), `${note} (qua Telegram)`.slice(0, 500));
  await writeAudit({ actorId: ctx.staff.id, action: 'balance.adjust', entity: 'User', entityId: u.id, after: { amount: amountRaw, note, via: 'telegram' }, ip: AUDIT_IP });
  return sendText(ctx.token, ctx.chatId, `✅ ${Number(amountRaw) > 0 ? 'Đã cộng' : 'Đã trừ'} <b>${formatUsd(Math.abs(Number(amountRaw)))}</b> cho ${escapeHtml(u.username ?? u.email)}. Số dư mới: <b>${formatUsd(tx.balanceAfter)}</b>`);
}

// ---------------------------------------------------------------- Sản phẩm
const productLine = (p: { name: Prisma.JsonValue; price: Prisma.Decimal; isActive: boolean }) => `${p.isActive ? '🟢' : '⚪'} ${srcName(p.name)} · ${formatUsd(p.price)}`;

async function searchProducts(ctx: Ctx, q: string) {
  if (q.length < 2) return sendText(ctx.token, ctx.chatId, 'Cú pháp: /sp &lt;từ khóa&gt; (ít nhất 2 ký tự)');
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM products WHERE name::text ILIKE ${`%${q}%`} ORDER BY "isActive" DESC, "updatedAt" DESC LIMIT 10`;
  if (!ids.length) return sendText(ctx.token, ctx.chatId, 'Không tìm thấy sản phẩm nào.');
  const products = await prisma.product.findMany({ where: { id: { in: ids.map((r) => r.id) } }, select: { id: true, name: true, price: true, isActive: true } });
  const kb: Keyboard = products.map((p) => [{ text: productLine(p).slice(0, 60), callback_data: `tp:${p.id}` }]);
  return sendText(ctx.token, ctx.chatId, `🔎 Kết quả cho "<b>${escapeHtml(q)}</b>" — bấm để bật/tắt bán (🟢 đang bán, ⚪ đang tắt):`, kb);
}

async function toggleProduct(ctx: Ctx, id: string, cbId: string) {
  const p = await prisma.product.findUnique({ where: { id }, select: { isActive: true, name: true } });
  if (!p) return answerCallback(ctx.token, cbId, 'Không tìm thấy sản phẩm');
  const updated = await prisma.product.update({ where: { id }, data: { isActive: !p.isActive }, select: { id: true, name: true, price: true, isActive: true } });
  await invalidateCache(SHOP_STOCK_CACHE);
  await writeAudit({ actorId: ctx.staff.id, action: 'product.update', entity: 'Product', entityId: id, before: { isActive: p.isActive }, after: { isActive: updated.isActive, via: 'telegram' }, ip: AUDIT_IP });
  await answerCallback(ctx.token, cbId, updated.isActive ? '🟢 Đã bật bán' : '⚪ Đã tắt bán');
  return sendText(ctx.token, ctx.chatId, `${productLine(updated)}\n${updated.isActive ? 'Đã <b>bật</b> bán.' : 'Đã <b>tắt</b> bán.'}`, [[{ text: updated.isActive ? '⚪ Tắt bán' : '🟢 Bật bán', callback_data: `tp:${id}` }]]);
}

// Khách bấm "Tôi đã chuyển khoản" -> báo vào chat Thông báo Telegram, kèm nút Duyệt / Từ chối (khi đã bật lệnh admin)
export async function notifyDepositClaim(id: string) {
  try {
    const s = await getTelegramSettings();
    if (!s.enabled || !s.botToken || !s.chatId || !s.events.deposit) return;
    const t = await prisma.transaction.findFirst({ where: { id, type: 'DEPOSIT', status: 'PENDING' }, select: depositSelect });
    if (!t) return;
    const dup = await duplicateRefs(t);
    await sendText(s.botToken, s.chatId, depositText(t) + duplicateText(dup), s.adminCommands && !dup.length ? depositButtons(t.id) : undefined);
  } catch (err) {
    console.warn(`[telegram] deposit claim notify failed: ${err instanceof Error ? err.message : err}`);
  }
}
