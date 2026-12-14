FROM public.ecr.aws/docker/library/node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS dependencies
WORKDIR /app
ENV NPM_CONFIG_REGISTRY=https://registry.npmmirror.com \
    NPM_CONFIG_FETCH_RETRIES=5
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@12
COPY package.json package-lock.json ./
RUN npm ci
COPY scripts ./scripts
RUN npm run setup:upstream

FROM public.ecr.aws/docker/library/node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=dependencies --chown=node:node /app/.upstream ./.upstream
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src ./src
RUN mkdir .sessions .jobs \
    && chown node:node .sessions .jobs
ENV NODE_ENV=production
ENV DISTRIBUTION_BROWSER_LOGIN_ENABLED=false
USER node
EXPOSE 9091
CMD ["./node_modules/.bin/tsx", "src/server.mjs"]
