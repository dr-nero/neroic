FROM node:24-slim
RUN npm install -g pnpm@12.10.0
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile --prod --filter server
COPY server server
ENV DATA_DIR=/data PORT=3000 NODE_ENV=production
RUN mkdir -p /data && chown node:node /data
USER node
WORKDIR /app/server
EXPOSE 3000
CMD ["node", "server.js"]
