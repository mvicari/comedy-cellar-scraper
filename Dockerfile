# Build native production dependencies separately so compiler tooling is not
# retained in the runtime image.
FROM node:22-slim AS dependencies

WORKDIR /app

ENV NODE_ENV=production

RUN apt-get update && apt-get install -y \
    --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY compat/domutils ./compat/domutils

RUN npm ci --omit=dev && npm cache clean --force

# Keep only runtime dependencies in the final, unprivileged image.
FROM node:22-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production

COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package*.json ./
COPY --chown=node:node . .

RUN mkdir -p /app/data && chown node:node /app/data

USER node

EXPOSE 3000

VOLUME ["/app/data"]

# Health check with longer start period for initial scraping
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD node -e "require('http').get({ host: '127.0.0.1', port: 3000, path: '/health', headers: { 'X-Forwarded-Proto': 'https' } }, (r) => r.statusCode === 200 ? process.exit(0) : process.exit(1)).on('error', () => process.exit(1))"

CMD ["node", "server.js"]
