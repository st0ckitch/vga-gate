import { PgBoss } from "pg-boss";
import { BOSS_SCHEMA, type QueueName, QUEUES, SCHEDULES } from "./queues";

const g = globalThis as unknown as { __boss?: Promise<PgBoss>; __workerStarted?: boolean };

/** One connection to the job queue per process. The schema and queues already exist (see scripts/migrate.ts). */
export function boss(): Promise<PgBoss> {
  g.__boss ??= (async () => {
    const b = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: BOSS_SCHEMA, migrate: false, createSchema: false, max: 4 });
    b.on("error", (e) => console.error("job queue:", e instanceof Error ? e.message : e));
    await b.start();
    return b;
  })();
  return g.__boss;
}

export async function enqueue(queue: QueueName, data: object = {}, opts: { singletonKey?: string; retryLimit?: number; startAfter?: number } = {}) {
  const b = await boss();
  return b.send(queue, data, { retryLimit: opts.retryLimit ?? 0, singletonKey: opts.singletonKey, startAfter: opts.startAfter });
}

type Handler = (data: Record<string, unknown>) => Promise<unknown>;

/** Handlers are imported lazily so that the web process only loads what it runs. */
const HANDLERS: Record<QueueName, () => Promise<Handler>> = {
  [QUEUES.importRun]: async () => {
    const { runImport } = await import("../services/imports");
    return (d) => runImport(String(d.batchId));
  },
  [QUEUES.vinDecode]: async () => {
    const { decodeVin } = await import("../services/vin");
    return (d) => decodeVin(String(d.vin), typeof d.year === "number" ? d.year : null);
  },
  [QUEUES.remindersTick]: async () => {
    const { sendSaleReminders } = await import("../services/watch");
    return () => sendSaleReminders();
  },
  [QUEUES.dailyTick]: async () => {
    const { runDaily } = await import("./daily");
    return () => runDaily();
  },
  [QUEUES.bidsTick]: async () => {
    const { runBidsTick } = await import("./daily");
    return () => runBidsTick();
  },
  [QUEUES.webhookDeliver]: async () => {
    const { deliverWebhook } = await import("./daily");
    return (d) => deliverWebhook(String(d.deliveryId));
  },
  [QUEUES.notifyDeliver]: async () => {
    const { deliverNotifications } = await import("./daily");
    return () => deliverNotifications();
  },
};

/** Starts the workers and the schedules. Called by the worker process, or by the web process when WORKER_INLINE is not "0". */
export async function startWorker() {
  if (g.__workerStarted) return;
  g.__workerStarted = true;
  const b = await boss();
  for (const queue of Object.values(QUEUES)) {
    const load = HANDLERS[queue];
    await b.work(queue, async (jobs) => {
      const handler = await load();
      for (const job of jobs) await handler((job.data ?? {}) as Record<string, unknown>);
    });
    const cron = SCHEDULES[queue];
    if (cron) await b.schedule(queue, cron);
  }
  console.log("background worker started");
}
