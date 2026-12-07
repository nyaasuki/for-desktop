# 网页端镜像：把 app/ 打成网站（npm run build:web），用 nginx 放出来。
# 和旧网页端（ghcr.io/nyaasuki/for-web）一样监听 5000，服务器上的 Caddy 不用改，换个镜像名就行。
# 构建（在 app/ 目录）：docker build -f docker/Dockerfile -t stoat-web .
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web

FROM nginx:1.29-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist-web /usr/share/nginx/html
EXPOSE 5000
