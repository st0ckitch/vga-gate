# Deploying to Railway

Nothing was deployed while the app was written. These are the steps, in order.

## Services

| Service | Start command | Notes |
|---|---|---|
| Postgres 16 | Railway template | Create two roles by hand, see below |
| web | `pnpm start` | Set `WORKER_INLINE=0` |
| worker | `pnpm worker` | Same image and variables as web |
| bucket | Railway bucket (S3 API) | Private. Never give it a public address |

Release command for web: `pnpm db:migrate`.

## Database roles (once)

Connect as the Postgres superuser and run, with your own passwords:

```sql
create role auction_migrator login password '...';
create role auction_app login password '...';
alter database railway owner to auction_migrator;
grant connect on database railway to auction_app;
```

`DATABASE_MIGRATE_URL` uses `auction_migrator`, `DATABASE_URL` uses `auction_app`. The migration step gives `auction_app` normal access to every table except `action_log`, where it can only insert and read.

## Variables

Names are in `.env.example`. The ones that must be set: `DATABASE_URL`, `DATABASE_MIGRATE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (the public https address), `DATA_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `S3_BUCKET` with its endpoint and keys, `SMTP_URL`, `MAIL_FROM`, `WORKER_INLINE=0`.

Optional: `ANTHROPIC_API_KEY` (damage estimate), `TELEGRAM_BOT_TOKEN` (Telegram alerts).

Never set `AUTH_RATE_LIMIT`. It exists for local browser tests and is ignored in production.

Keep `DATA_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY` somewhere outside Railway as well. Without the first, buyer numbers cannot be read. Without the second, backups cannot be restored.

## First owner

```bash
pnpm owner:create you@example.com "Your Name"
```

It prints a password once. Sign in, set up the authenticator app, then change the password through "Forgot your password?".

## Backups

The worker makes an encrypted backup every day at 05:30 UTC, keeps 14 on disk and copies each to the bucket under `backups/`.

```bash
pnpm backup
```

```bash
pnpm backup:restore <file.dump.enc> <postgres url of an EMPTY database, as the schema owner>
```

```bash
pnpm backup:test
```

The last command backs up a database, restores it into a new empty one and compares every table row for row. Run it after every Postgres upgrade.
