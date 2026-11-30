// Worker BullMQ: chạy song song với web (pnpm dev chạy cả 2).
//   expire-deposits  mỗi 1 phút  -> đánh dấu yêu cầu nạp hết hạn
//   scan-usdt        mỗi 30 giây  -> tự phát hiện / xác nhận giao dịch USDT
//   sync-suppliers   mỗi N phút  -> tạo job sync-supplier cho từng nhà cung cấp đang bật
//   sweep-reseller-orders mỗi 1 phút -> đơn RESELLER còn PENDING: kiểm tra lại web gốc / hoàn tiền sau 24h
//   update-fx-rates  mỗi FX_UPDATE_HOURS giờ (chỉ khi đặt FX_RATES_URL) -> cập nhật tỷ giá currency.rates
//   run-automations  mỗi 5 phút  -> công việc tự động admin tạo (dọn dữ liệu cũ)
//   send-email-campaigns mỗi 1 phút -> gửi tiếp 1 đợt email chiến dịch
//   run-monitor      mỗi 5 phút  -> cảnh báo Telegram (nguồn API lỗi, kho riêng sắp hết, tiền vào chưa cộng, cộng trùng, job bị dừng)
//   daily-report     23:55 giờ VN -> báo cáo cuối ngày qua Telegram
//   fulfill-order    theo sự kiện -> web đẩy vào ngay khi khách mua hàng RESELLER
import { Queue, Worker, type Job } from 'bullmq';
import { prisma } from '@accszone/database';
import { AUTOMATION_EVERY_MS, backfillSellerEarnings, reportSystemError, reportSystemOk, runMonitor, sendBalanceReport, sendMonthlyReport, sendDailyReport, watchSupplierBalances, expireStaleDeposits, fulfillResellerOrder, notifyLowBalance, processEmailCampaigns, processTranslations, releaseSellerEarnings, runDueAutomations, scanUsdtDeposits, sendShopBroadcast, supplierClient, sweepPixDeposits, sweepResellerOrders, syncSupplier, updateFxRates } from '@accszone/core';
import {
  FULFILL_JOB_OPTIONS,
  fulfillJobId,
  JOBS,
  QUEUE_NAME,
  redisConnectionOptions,
  SYNC_JOB_OPTIONS,
  syncSupplierJobId,
  type FulfillOrderData,
  type SyncSupplierData,
} from '@accszone/core/queue';

const SYNC_MINUTES = Number(process.env.SUPPLIER_SYNC_MINUTES || 10);
const FX_RATES_URL = process.env.FX_RATES_URL?.trim() || '';
const FX_UPDATE_HOURS = Number(process.env.FX_UPDATE_HOURS || 6);
// Worker bắt buộc maxRetriesPerRequest = null (BullMQ dùng lệnh block của Redis)
const connection = { ...redisConnectionOptions(process.env.REDIS_URL), maxRetriesPerRequest: null };

const log = (scope: string) => ({
  info: (msg: string) => console.log(`${new Date().toISOString()} [${scope}] ${msg}`),
  warn: (msg: string) => console.warn(`${new Date().toISOString()} [${scope}] ⚠ ${msg}`),
});

const queue = new Queue(QUEUE_NAME, {
  connection,
  defaultJobOptions: { removeOnComplete: { count: 200 }, removeOnFail: { count: 500 } },
});

// ---- Theo dõi job định kỳ: quá lâu không chạy xong / bị lỗi -> báo Telegram (lỗi nghiêm trọng)
const startedAt = Date.now();
const lastDone = new Map<string, number>();
const failing = new Set<string>();
const WATCHED: Record<string, { label: string; everyMin: number }> = {
  [JOBS.scanUsdt]: { label: 'Quét nạp USDT', everyMin: 1 },
  [JOBS.expireDeposits]: { label: 'Hết hạn yêu cầu nạp', everyMin: 5 },
  [JOBS.sweepOrders]: { label: 'Kiểm tra đơn API', everyMin: 2 },
  [JOBS.syncSuppliers]: { label: 'Đồng bộ nguồn API', everyMin: SYNC_MINUTES },
};
// Báo web biết worker còn sống (web kiểm tra key này, worker chết hẳn thì web báo)
const WORKER_HEARTBEAT_KEY = 'monitor:worker:heartbeat';

async function checkJobs() {
  for (const [name, w] of Object.entries(WATCHED)) {
    const limitMs = Math.max(3 * w.everyMin, 15) * 60_000;
    if (Date.now() - startedAt < limitMs) continue; // worker mới khởi động
    const ago = Date.now() - (lastDone.get(name) ?? startedAt);
    const title = `Công việc tự động "${w.label}" bị dừng`;
    if (ago > limitMs) await reportSystemError(`stale:${name}`, title, `Đã ${Math.round(ago / 60_000)} phút không chạy xong (bình thường mỗi ${w.everyMin} phút).`);
    else await reportSystemOk(`stale:${name}`, `Công việc tự động "${w.label}" chạy lại bình thường`);
  }
}

// jobId cố định theo đơn: web vừa đẩy job mà job quét cũng nhặt đơn đó -> không chạy trùng
const enqueueFulfill = (orderId: string) =>
  queue.add(JOBS.fulfillOrder, { orderId } satisfies FulfillOrderData, { ...FULFILL_JOB_OPTIONS, jobId: fulfillJobId(orderId) });

// Số dư tại nguồn API dưới ngưỡng (Admin > Thông báo Telegram) -> báo Telegram. Lỗi ở đây không làm hỏng job đồng bộ.
async function checkSupplierBalance(supplierId: string) {
  try {
    const s = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { name: true, adapter: true, baseUrl: true, apiKeyEnc: true, priceRate: true, proxyEnc: true } });
    const client = s && supplierClient(s);
    if (!s || !client?.getBalance) return;
    const balance = Number(await client.getBalance());
    if (Number.isFinite(balance)) await notifyLowBalance(supplierId, s.name, balance);
  } catch (err) {
    log('sync').warn(`balance check ${supplierId}: ${err instanceof Error ? err.message : err}`);
  }
}

async function processJob(job: Job) {
  switch (job.name) {
    case JOBS.expireDeposits: {
      const { count } = await expireStaleDeposits();
      if (count > 0) log('expire').info(`marked ${count} deposit(s) as EXPIRED`);
      return { expired: count };
    }

    case JOBS.scanUsdt: {
      const result = await scanUsdtDeposits(log('usdt'));
      if (result.credited || result.autoMatched || result.errors) log('usdt').info(JSON.stringify(result));
      return result;
    }

    case JOBS.syncSuppliers: {
      const suppliers = await prisma.supplier.findMany({ where: { isActive: true }, select: { id: true } });
      for (const s of suppliers) {
        await queue.add(JOBS.syncSupplier, { supplierId: s.id, trigger: 'schedule' } satisfies SyncSupplierData, {
          ...SYNC_JOB_OPTIONS,
          jobId: syncSupplierJobId(s.id),
        });
      }
      return { queued: suppliers.length };
    }

    case JOBS.syncSupplier: {
      const data = job.data as SyncSupplierData;
      try {
        const result = await syncSupplier(data.supplierId);
        log('sync').info(JSON.stringify(result));
        await checkSupplierBalance(data.supplierId);
        await prisma.auditLog.create({
          data: { actorId: data.actorId ?? null, action: 'supplier.sync', entity: 'Supplier', entityId: data.supplierId, after: { ...result, trigger: data.trigger } },
        });
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log('sync').warn(`supplier ${data.supplierId}: ${message}`);
        await prisma.auditLog.create({
          data: { actorId: data.actorId ?? null, action: 'supplier.sync.failed', entity: 'Supplier', entityId: data.supplierId, after: { error: message, trigger: data.trigger, attempt: job.attemptsMade + 1 } },
        });
        throw err;
      }
    }

    case JOBS.fulfillOrder: {
      const { orderId } = job.data as FulfillOrderData;
      const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      return { outcome: await fulfillResellerOrder(orderId, { isLastAttempt }, log('order')) };
    }

    case JOBS.sweepOrders: {
      const ids = await sweepResellerOrders(log('order'));
      for (const orderId of ids) await enqueueFulfill(orderId);
      return { queued: ids.length };
    }

    case JOBS.sweepPix: {
      const r = await sweepPixDeposits();
      if (r.completed) log('pix').info(`credited ${r.completed}/${r.checked} PIX deposits`);
      return r;
    }
    case JOBS.monitor: {
      await checkJobs();
      return runMonitor(log('monitor'));
    }

    case JOBS.dailyReport:
      return sendDailyReport();

    case JOBS.balanceReport:
      return sendBalanceReport();

    case JOBS.monthlyReport:
      return sendMonthlyReport();

    case JOBS.balanceWatch:
      return watchSupplierBalances();

    case JOBS.emailCampaigns:
      return processEmailCampaigns(log('email'));

    case JOBS.translations:
      return processTranslations(log('translate'));

    case JOBS.automations: {
      // CTV: tiền bán hàng hết thời gian giữ -> vào số dư người bán
      const backfilled = await backfillSellerEarnings();
      if (backfilled) log('ctv').info(`backfilled ${backfilled} seller earnings`);
      const released = await releaseSellerEarnings();
      if (released) log('ctv').info(`released ${released} seller earnings`);
      return runDueAutomations(log('auto'));
    }

    case JOBS.tgBroadcast: {
      const { text } = job.data as { text: string };
      const r = await sendShopBroadcast(text, (p) => job.updateProgress({ ...p }));
      log('broadcast').info(`sent ${r.sent}/${r.total}, failed ${r.failed}`);
      return r;
    }

    case JOBS.updateFx:
      if (!FX_RATES_URL) return { skipped: true };
      return updateFxRates(FX_RATES_URL, log('fx'));

    default:
      throw new Error(`Unknown job: ${job.name}`);
  }
}

async function main() {
  // upsertJobScheduler: idempotent, khởi động lại worker không tạo lịch trùng
  // Redis gói free (Upstash) tính theo số lệnh: job không gấp chạy thưa hơn để tiết kiệm hạn mức
  await queue.upsertJobScheduler(JOBS.expireDeposits, { every: 5 * 60_000 }, { name: JOBS.expireDeposits });
  await queue.upsertJobScheduler(JOBS.scanUsdt, { every: 30_000 }, { name: JOBS.scanUsdt });
  await queue.upsertJobScheduler(JOBS.syncSuppliers, { every: SYNC_MINUTES * 60_000 }, { name: JOBS.syncSuppliers });
  await queue.upsertJobScheduler(JOBS.sweepOrders, { every: 2 * 60_000 }, { name: JOBS.sweepOrders });
  await queue.upsertJobScheduler(JOBS.emailCampaigns, { every: 2 * 60_000 }, { name: JOBS.emailCampaigns });
  await queue.upsertJobScheduler(JOBS.translations, { every: 60_000 }, { name: JOBS.translations });
  await queue.upsertJobScheduler(JOBS.sweepPix, { every: 60_000 }, { name: JOBS.sweepPix });
  await queue.upsertJobScheduler(JOBS.monitor, { every: 5 * 60_000 }, { name: JOBS.monitor });
  await queue.upsertJobScheduler(JOBS.dailyReport, { pattern: '55 23 * * *', tz: 'Asia/Ho_Chi_Minh' }, { name: JOBS.dailyReport });
  await queue.upsertJobScheduler(JOBS.balanceReport, { pattern: '55 23 * * *', tz: 'Asia/Ho_Chi_Minh' }, { name: JOBS.balanceReport });
  await queue.upsertJobScheduler(JOBS.monthlyReport, { pattern: '55 23 28-31 * *', tz: 'Asia/Ho_Chi_Minh' }, { name: JOBS.monthlyReport });
  await queue.upsertJobScheduler(JOBS.balanceWatch, { every: 10 * 60_000 }, { name: JOBS.balanceWatch });
  await queue.upsertJobScheduler(JOBS.automations, { every: AUTOMATION_EVERY_MS }, { name: JOBS.automations });
  if (FX_RATES_URL) {
    await queue.upsertJobScheduler(JOBS.updateFx, { every: FX_UPDATE_HOURS * 3600_000 }, { name: JOBS.updateFx });
    await queue.add(JOBS.updateFx, {}, { jobId: `fx-startup-${Date.now()}` }); // chạy 1 lần ngay khi khởi động
  } else {
    await queue.removeJobScheduler(JOBS.updateFx); // đã tắt FX_RATES_URL -> gỡ lịch cũ
  }

  const worker = new Worker(QUEUE_NAME, processJob, {
    connection,
    concurrency: 3,
    // Mặc định BullMQ hỏi Redis mỗi 5 giây khi rảnh và kiểm tra job treo mỗi 30 giây -> ~30 nghìn lệnh/ngày dù không có việc.
    // Chờ lâu hơn khi rảnh (job mới vẫn được nhận ngay, Redis báo về khi có job) + kiểm tra treo mỗi 5 phút.
    drainDelay: 60,
    stalledInterval: 5 * 60_000,
  });
  worker.on('failed', (job, err) => {
    log('worker').warn(`job ${job?.name} (${job?.id}) failed: ${err.message}`);
    const w = job && WATCHED[job.name];
    if (w) {
      failing.add(job.name);
      void reportSystemError(`fail:${job.name}`, `Công việc tự động "${w.label}" bị lỗi`, err.message);
    }
  });
  worker.on('completed', (job) => {
    lastDone.set(job.name, Date.now());
    const w = WATCHED[job.name];
    if (w && failing.delete(job.name)) void reportSystemOk(`fail:${job.name}`, `Công việc tự động "${w.label}" chạy lại bình thường`);
  });
  const beat = () => queue.client.then((r) => r.set(WORKER_HEARTBEAT_KEY, String(Date.now()))).catch(() => {});
  void beat();
  setInterval(beat, 60_000).unref();
  worker.on('error', (err) => log('worker').warn(`worker error: ${err.message}`));
  log('worker').info(`started — queue "${QUEUE_NAME}", supplier sync every ${SYNC_MINUTES} min`);

  const shutdown = async (signal: string) => {
    log('worker').info(`${signal} received, shutting down…`);
    await worker.close(); // chờ job đang chạy xong
    await queue.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Worker failed to start:', err);
  process.exit(1);
});
