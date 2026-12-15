# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

# Native build toolchain for better-sqlite3
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json tsconfig.web.json ./
COPY vite.config.ts svelte.config.js tailwind.config.js postcss.config.js index.html ./
COPY public ./public
COPY migrations ./migrations
COPY src ./src

RUN npm run build

# Prune devDependencies for minimal runtime image
RUN npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/badminton.db

# Create persistent SQLite volume directory owned by non-root node user
RUN mkdir -p /app/data && chown -R node:node /app

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/migrations ./migrations

USER node

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server/entry-node.js"]
