import nodemailer from "nodemailer";
import { eq } from "drizzle-orm";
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
    await db.update(outbox).set({ sentAt: new Date() }).where(eq(outbox.id, row.id));
  } catch (e) {
    await db
      .update(outbox)
      .set({ error: e instanceof Error ? e.message.slice(0, 500) : "send failed" })
      .where(eq(outbox.id, row.id));
  }
}
