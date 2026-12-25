# One image: the API, the built web app and the background worker.
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
COPY packages/emails/package.json packages/emails/
COPY packages/product/package.json packages/product/
RUN npm ci --workspace=api --workspace=web --workspace=emails --workspace=product --include-workspace-root=false --no-audit --no-fund
COPY . .
RUN npm run build --workspace=web \
 && npx prisma generate --schema=packages/api/prisma/schema.prisma \
 && npm run build:openapi --workspace=api

FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
COPY packages/emails/package.json packages/emails/
COPY packages/product/package.json packages/product/
RUN npm ci --workspace=api --workspace=product --include-workspace-root=false --omit=dev --no-audit --no-fund
COPY packages/api/prisma packages/api/prisma
RUN npx prisma generate --schema=packages/api/prisma/schema.prisma

FROM node:22-alpine
RUN apk add --no-cache openssl tini && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app/packages/api
ENV NODE_ENV=production WEB_DIST=/app/packages/web/dist RUN_WORKER=true PORT=3001
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/packages/api/node_modules* ./node_modules/
COPY --from=build /app/packages/api/src ./src
COPY packages/api/package.json ./
COPY packages/api/prisma ./prisma
COPY packages/emails /app/packages/emails
COPY packages/product /app/packages/product
COPY --from=build /app/packages/web/dist /app/packages/web/dist
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/sbin/tini", "--"]
# Database changes first, then the app
CMD ["sh", "-c", "node /app/node_modules/prisma/build/index.js migrate deploy && exec node --import tsx src/index.js"]
