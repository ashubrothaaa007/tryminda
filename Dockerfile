# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

# Use pinned pnpm matching pnpm-lock.yaml
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy application source (private .env* files are excluded by .dockerignore)
COPY . .

# Optional public Supabase browser variables (empty by default for clean Demo Mode)
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_PUBLISHABLE_KEY=""
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_PUBLISHABLE_KEY=${VITE_SUPABASE_PUBLISHABLE_KEY}

RUN pnpm build \
  && pnpm exec esbuild server/docker-server.ts \
    --bundle \
    --platform=node \
    --target=node22 \
    --format=cjs \
    --outfile=dist-server/server.cjs

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/dist-server/server.cjs ./dist-server/server.cjs

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/functions/v1/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server.cjs"]
