import nodemailer from "nodemailer";
import { eq, lt } from "drizzle-orm";
import { db } from "./db/client";
import { outbox } from "./db/schema";

/**
 * Every email is stored in `outbox` first. With SMTP_URL set it is then sent.
 * Without it (local work, tests) the outbox row is the delivery.
 */
export async function sendMail(to: string, subject: string, body: string) {
  const [row] = await db.insert(outbox).values({ toEmail: to, subject, body }).returning({ id: outbox.id });
  const smtp = process.env.SMTP_URL;
  if (!smtp || !row) return;
  try {
    await nodemailer.createTransport(smtp).sendMail({ from: process.env.MAIL_FROM, to, subject, text: body });
    // once it has really been sent, the stored copy no longer needs the link (it can open an account)
    await db.update(outbox).set({ sentAt: new Date(), body: body.replace(/https?:\/\/\S+/g, "[link removed after sending]") }).where(eq(outbox.id, row.id));
  } catch (e) {
    await db
      .update(outbox)
      .set({ error: e instanceof Error ? e.message.slice(0, 500) : "send failed" })
      .where(eq(outbox.id, row.id));
  }
}

/** Emails older than 30 days are deleted. Links in them have long expired, but there is no reason to keep them. */
export async function pruneOutbox(days = 30) {
  await db.delete(outbox).where(lt(outbox.createdAt, new Date(Date.now() - days * 86400000)));
}
