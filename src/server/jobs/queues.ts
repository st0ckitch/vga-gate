/**
 * Every background queue. The schema owner creates them during `pnpm db:migrate`,
 * because the runtime database user is not allowed to create tables.
 */
export const QUEUES = {
  importRun: "import-run",
  vinDecode: "vin-decode",
  remindersTick: "reminders-tick",
  dailyTick: "daily-tick",
  bidsTick: "bids-tick",
  webhookDeliver: "webhook-deliver",
  notifyDeliver: "notify-deliver",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** cron, in UTC */
export const SCHEDULES: Partial<Record<QueueName, string>> = {
  "reminders-tick": "*/5 * * * *",
  "bids-tick": "*/5 * * * *",
  "notify-deliver": "*/2 * * * *",
  // 05:30 UTC = 09:30 in Tbilisi
  "daily-tick": "30 5 * * *",
};

export const BOSS_SCHEMA = "pgboss";
