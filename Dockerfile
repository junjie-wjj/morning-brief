# 极简 Docker 一键自托管镜像：内置每日 07:00 定时抓取 + 静态前端服务（只需 1 个 LLM_API_KEY）
FROM node:24-alpine AS builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN NEXT_PUBLIC_BASE_PATH="" npm run build

FROM node:24-alpine
WORKDIR /app
ENV TZ=Asia/Shanghai
RUN apk add --no-cache tzdata

COPY brief.mjs ./
COPY lib/ ./lib/
COPY scripts/ ./scripts/
COPY --from=builder /app/web/out ./public

# 极简零依赖静态服务器 + 内置每日定时抓取（无需 Nginx / Turso / 外部 cron）
COPY scripts/docker-entry.mjs ./scripts/docker-entry.mjs
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "scripts/docker-entry.mjs"]
