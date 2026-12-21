FROM node:22-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS test
RUN npm ci
RUN mkdir -p node_modules/.vite node_modules/.vite-temp && chown node:node node_modules/.vite node_modules/.vite-temp
COPY src ./src
COPY --chown=node:node tests ./tests
USER node
CMD ["node", "src/server.js"]

FROM base AS runtime
RUN npm ci --omit=dev
COPY src ./src
COPY database ./database
USER node
CMD ["node", "src/server.js"]
