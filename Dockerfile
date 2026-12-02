# syntax=docker/dockerfile:1

# ---- Stage 1: builder ----
# Full deps + source; produces dist/ (frontend bundle) and dist/server/server.js.
# Node 22 required: Vite 8 (rolldown) needs util.styleText (Node 20.19+); aligns with local dev.
# pnpm is the package manager here: the repo ships pnpm-lock.yaml (v9), not package-lock.json.
FROM node:22-alpine AS builder

WORKDIR /app

# Non-interactive corepack download; pnpm version is pinned here (no packageManager field:
# pnpm 12 would then demand a lockfile rewrite that drops importer deps).
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

# Install ALL deps (incl. dev: vite, typescript, tsx) — needed for build only
COPY package.json pnpm-lock.yaml ./
# strict-dep-builds off: pnpm 12 otherwise fails on esbuild postinstall it deems unapproved.
RUN pnpm install --frozen-lockfile --config.strict-dep-builds=false

# Copy sources and build
COPY . .
RUN pnpm build

# ---- Stage 2: runtime ----
# Minimal: only prod deps + compiled output. No source, no dev deps.
FROM node:22-alpine AS runtime

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

# Production deps only
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --config.strict-dep-builds=false && pnpm store prune

# Compiled output from builder (frontend dist/ + dist/server/server.js)
COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production
ENV PORT=7777
EXPOSE 7777

# Compiled CJS server serves dist/ (static) + /api/* (CBR proxy)
CMD ["node", "dist/server/server.js"]
