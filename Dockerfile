FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci

FROM dependencies AS build
COPY . .
RUN npm run build

FROM dependencies AS e2e
RUN npx playwright install --with-deps chromium
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
COPY . .
CMD ["sh", "-c", "npm test && npm run test:e2e"]

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown node:node /data
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["npm", "start"]

FROM runtime AS worker
# Pin the CLI whose documented v1 JSON event and permission interfaces we use.
RUN npm install --global opencode-ai@1.19.5 && mkdir -p /etc/opencode && chmod 755 /etc/opencode
CMD ["npm", "run", "worker"]

FROM runtime AS opencode
RUN npm install --global @opencode/cli@2.3.0 && mkdir -p /etc/opencode /oc-data && chown node:node /oc-data
CMD ["node", "dist/apps/server/src/opencode-gateway.js"]
