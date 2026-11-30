FROM node:20-alpine AS builder
WORKDIR /workspace

COPY packages/economy-sdk ./packages/economy-sdk
RUN npm --prefix packages/economy-sdk install && npm --prefix packages/economy-sdk run build

COPY server/package.json ./server/package.json
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('server/package.json','utf8'));delete p.dependencies['@lemon/economy-sdk'];fs.writeFileSync('server/package.json',JSON.stringify(p,null,2));" \
  && npm --prefix server install --no-audit --no-fund --no-package-lock

COPY server/tsconfig.json server/nest-cli.json ./server/
COPY server/src ./server/src

RUN mkdir -p /workspace/server/node_modules/@lemon/economy-sdk \
  && cp -r /workspace/packages/economy-sdk/package.json /workspace/packages/economy-sdk/dist /workspace/server/node_modules/@lemon/economy-sdk/ \
  && npm --prefix server run build

FROM node:20-alpine AS runner
WORKDIR /app/server
ENV NODE_ENV=production

COPY --from=builder /workspace/server/package.json ./package.json
COPY --from=builder /workspace/server/node_modules ./node_modules
COPY --from=builder /workspace/server/dist ./dist

EXPOSE 3020
CMD ["node", "dist/main.js"]
