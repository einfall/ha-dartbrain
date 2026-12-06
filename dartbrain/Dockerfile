FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY source/package.json source/package-lock.json source/.npmrc ./
RUN npm ci --include=dev
COPY source/ ./
RUN npm run models:dartscribe && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DARTBRAIN_DIR=/data

COPY --from=build /app/package.json /app/LICENSE /app/tsconfig*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/client ./dist/client
COPY --from=build /app/src/server ./src/server
COPY --from=build /app/src/shared ./src/shared
COPY run.mjs ./

EXPOSE 3001/tcp
CMD ["node", "--import", "tsx", "run.mjs"]
