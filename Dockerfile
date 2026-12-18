# 极简 Docker 一键自托管镜像：内置多供应商抓取管线 + 本地实时精读 + 自定义定时 + 静态前端
FROM node:22-alpine AS builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY lib/ai-protocol.mjs lib/ai-protocol.d.mts /app/lib/
COPY web/ ./
RUN NEXT_PUBLIC_BASE_PATH="" npm run build

FROM node:22-alpine
WORKDIR /app
ENV TZ=Asia/Shanghai \
    LOCAL_HOST=0.0.0.0 \
    LOCAL_PORT=3789 \
    STATIC_DIR=/app/public \
    LOCAL_DATA_DIR=/app/data \
    AUTO_OPEN_BROWSER=0
RUN apk add --no-cache tzdata

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY brief.mjs sources.json ./
COPY lib/ ./lib/
COPY scripts/ ./scripts/
COPY --from=builder /app/web/out ./public

EXPOSE 3789
VOLUME ["/app/data"]
CMD ["node", "scripts/local-server.mjs"]
