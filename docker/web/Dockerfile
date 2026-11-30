FROM node:20-alpine AS builder
WORKDIR /workspace

COPY packages/economy-sdk ./packages/economy-sdk
COPY web/package.json ./web/package.json
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('web/package.json','utf8'));delete p.dependencies['@lemon/economy-sdk'];delete p.dependencies['@lemon/economy-ui'];fs.writeFileSync('web/package.json',JSON.stringify(p,null,2));" \
  && npm --prefix web install --no-audit --no-fund --no-package-lock

COPY web ./web
RUN npm --prefix web run build

FROM nginx:1.27-alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /workspace/web/dist/lemon-economy-web/browser /usr/share/nginx/html
EXPOSE 80
