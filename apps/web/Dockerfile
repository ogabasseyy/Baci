FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.22.0 --activate

# Install all workspace dependencies for the build stage
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/cloudflare-evidence-qualification-worker/package.json apps/cloudflare-evidence-qualification-worker/package.json
COPY apps/mobile-admin/package.json apps/mobile-admin/package.json
COPY apps/mobile-storefront/package.json apps/mobile-storefront/package.json
COPY apps/ota-server/package.json apps/ota-server/package.json
COPY apps/quiz-room-prototype/package.json apps/quiz-room-prototype/package.json
COPY apps/storefront-compiler/package.json apps/storefront-compiler/package.json
COPY apps/storefront-edge-platform/package.json apps/storefront-edge-platform/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/web/mcp-server/widgets/package.json apps/web/mcp-server/widgets/package.json
COPY apps/web/builder-mcp-server/widgets/package.json apps/web/builder-mcp-server/widgets/package.json
COPY packages/experience-sdk/package.json packages/experience-sdk/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/tiktok-business/package.json packages/tiktok-business/package.json
COPY patches ./patches
RUN pnpm install --frozen-lockfile && \
    mkdir -p /app/apps/web/node_modules \
             /app/apps/storefront-compiler/node_modules \
             /app/packages/experience-sdk/node_modules \
             /app/packages/shared/node_modules

# Build @baci/storefront-compiler and @baci/web
FROM base AS builder
COPY . .
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /app/apps/storefront-compiler/node_modules ./apps/storefront-compiler/node_modules
COPY --from=deps /app/packages/experience-sdk/node_modules ./packages/experience-sdk/node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @baci/storefront-compiler build && pnpm --filter @baci/web build

# Production dependencies stage (includes miniflare, workerd, and workspace packages)
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/cloudflare-evidence-qualification-worker/package.json apps/cloudflare-evidence-qualification-worker/package.json
COPY apps/mobile-admin/package.json apps/mobile-admin/package.json
COPY apps/mobile-storefront/package.json apps/mobile-storefront/package.json
COPY apps/ota-server/package.json apps/ota-server/package.json
COPY apps/quiz-room-prototype/package.json apps/quiz-room-prototype/package.json
COPY apps/storefront-compiler/package.json apps/storefront-compiler/package.json
COPY apps/storefront-edge-platform/package.json apps/storefront-edge-platform/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/web/mcp-server/widgets/package.json apps/web/mcp-server/widgets/package.json
COPY apps/web/builder-mcp-server/widgets/package.json apps/web/builder-mcp-server/widgets/package.json
COPY packages/experience-sdk/package.json packages/experience-sdk/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/tiktok-business/package.json packages/tiktok-business/package.json
COPY patches ./patches
RUN pnpm install --frozen-lockfile --prod && \
    mkdir -p /app/apps/web/node_modules \
             /app/apps/storefront-compiler/node_modules \
             /app/packages/experience-sdk/node_modules \
             /app/packages/shared/node_modules

# Production runtime image
FROM base AS runner
WORKDIR /app/apps/web
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=builder /app/package.json /app/pnpm-workspace.yaml /app/
COPY --from=builder /app/packages/shared /app/packages/shared
COPY --from=builder /app/packages/experience-sdk /app/packages/experience-sdk
COPY --from=builder /app/apps/storefront-compiler /app/apps/storefront-compiler
RUN rm -rf /app/packages/shared/node_modules \
           /app/packages/experience-sdk/node_modules \
           /app/apps/storefront-compiler/node_modules
COPY --from=prod-deps /app/packages/shared/node_modules /app/packages/shared/node_modules
COPY --from=prod-deps /app/packages/experience-sdk/node_modules /app/packages/experience-sdk/node_modules
COPY --from=prod-deps /app/apps/storefront-compiler/node_modules /app/apps/storefront-compiler/node_modules
COPY --from=prod-deps /app/apps/web/node_modules ./node_modules
COPY --from=builder /app/apps/web/next.config.ts ./next.config.ts
COPY --from=builder /app/apps/web/tsconfig.json ./tsconfig.json
COPY --from=builder /app/apps/web/package.json ./package.json
COPY --from=builder /app/apps/web/public ./public
COPY --from=builder /app/apps/web/src/config ./src/config
COPY --from=builder /app/apps/web/src/lib/cache ./src/lib/cache
COPY --from=builder /app/apps/web/src/lib/image-loader.ts ./src/lib/image-loader.ts
COPY --from=builder /app/apps/web/src/lib/posthog ./src/lib/posthog
# Server preview and published storefront helpers import modules under tools.
COPY --from=builder /app/apps/web/tools ./tools
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next ./.next

USER nextjs

EXPOSE 3000
# nosemgrep: dockerfile.security.missing-user.missing-user
CMD ["pnpm", "start"]

# Development image
FROM base AS dev
WORKDIR /app
ENV NODE_ENV=development
ENV NEXT_TELEMETRY_DISABLED=1

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs nextjs

COPY --chown=nextjs:nodejs . .
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /app/apps/storefront-compiler/node_modules ./apps/storefront-compiler/node_modules
COPY --from=deps /app/packages/experience-sdk/node_modules ./packages/experience-sdk/node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules

USER nextjs

# nosemgrep: dockerfile.security.missing-user.missing-user
CMD ["pnpm", "run", "dev"]
