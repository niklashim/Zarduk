FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --no-audit --no-fund

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --offline --no-audit --no-fund

FROM dependencies AS build
COPY . .
RUN npm run build

FROM dependencies AS e2e
RUN npx playwright install --with-deps chromium
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
COPY . .
CMD ["sh", "-c", "npm test && npm run test:e2e"]

FROM node:24-bookworm-slim AS codex-bridge
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates tini bubblewrap && rm -rf /var/lib/apt/lists/*
RUN npm install --global @openai/codex@0.169.0 && npm cache clean --force
WORKDIR /app
COPY scripts/host-bridge.mjs scripts/host-folders.mjs scripts/codex-executor.mjs scripts/codex-status.mjs ./scripts/
RUN mkdir -p /state /home/node/.codex && chown node:node /state /home/node/.codex
USER node
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["node", "scripts/host-bridge.mjs"]

# Anthropic's CLI, only for `ant auth login` (Claude Console sign-in). Pinned
# release, verified against its published checksums.
FROM node:24-bookworm-slim AS ant
ARG TARGETARCH
ARG ANT_VERSION=2.9.0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
    case "$arch" in \
      amd64) sha=69158f6a17e92e8e559e0061bea2530ac5b60976fb6d697673136d110ebe351f ;; \
      arm64) sha=2bbccb2861c647cbad708d83921dfc3e0689233fc0f50be4745df3e973166cc9 ;; \
      *) echo "No pinned ant build for $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/ant.tgz "https://github.com/anthropics/anthropic-cli/releases/download/v${ANT_VERSION}/ant_${ANT_VERSION}_linux_${arch}.tar.gz"; \
    echo "$sha  /tmp/ant.tgz" | sha256sum -c -; \
    tar -xzf /tmp/ant.tgz -C /usr/local/bin ant; \
    rm /tmp/ant.tgz

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates tini && rm -rf /var/lib/apt/lists/*
COPY --from=ant /usr/local/bin/ant /usr/local/bin/ant
# Claude Console sign-in profile (mounted as a private volume in compose).
RUN mkdir -p /home/node/.config/anthropic && chown -R node:node /home/node/.config && chmod 700 /home/node/.config/anthropic
WORKDIR /app
COPY --from=build /app/package*.json ./
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir -p /data /worker-auth && chown node:node /data && chgrp node /worker-auth && chmod 2750 /worker-auth
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/apps/server/src/index.js"]

FROM runtime AS worker
# Pin the CLI whose documented v1 JSON event and permission interfaces we use.
RUN npm install --global opencode-ai@1.19.5 && npm cache clean --force && mkdir -p /etc/opencode && chmod 755 /etc/opencode
CMD ["node", "dist/apps/server/src/worker.js"]

FROM runtime AS opencode
RUN npm install --global @opencode/cli@2.3.0 && npm cache clean --force && mkdir -p /etc/opencode /oc-data && chown node:node /oc-data
CMD ["node", "dist/apps/server/src/opencode-gateway.js"]
