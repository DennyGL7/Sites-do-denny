FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium \
  && rm -rf /var/lib/apt/lists/*

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY automation/ ./automation/
COPY .agent/ ./.agent/
COPY templates/ ./templates/
COPY prospects/ ./prospects/
COPY sites/ ./sites/
COPY docs/ ./docs/

RUN mkdir -p /app/automation/data /app/auth_info /app/sites /app/.wrangler \
  && chown -R node:node /app/automation /app/auth_info /app/sites /app/.wrangler /app/prospects

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8790 \
    BAILEYS_AUTH_DIR=/app/auth_info

USER node

EXPOSE 8790

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8790) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "automation/src/server.mjs"]
