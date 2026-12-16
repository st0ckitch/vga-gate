# One image for both Railway services: "web" (pnpm start) and "worker" (pnpm worker).
FROM node:22-bookworm-slim

# pg_dump and pg_restore must match the server's major version (16) for the daily backup
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-16 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# pnpm is downloaded once into a place the unprivileged user can read, not fetched again at start-up
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# The build only loads the code: it never connects. These placeholders are replaced by the real variables at run time.
RUN DATABASE_URL=postgres://build:build@127.0.0.1:5432/build BETTER_AUTH_SECRET=build-step-placeholder-build-step-placeholder BETTER_AUTH_URL=http://localhost:3000 pnpm build
RUN mkdir -p var .next/cache && chown -R node:node var .next/cache && chmod -R a+rX /opt/corepack

USER node
EXPOSE 3000
CMD ["pnpm", "start"]
