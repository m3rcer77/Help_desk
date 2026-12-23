FROM node:20-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma
RUN npm ci
RUN ./node_modules/.bin/prisma generate

COPY . .
RUN npm run build \
    && mkdir -p uploads \
    && chown -R node:node /app

USER node
ENV NODE_ENV=production
EXPOSE 5000

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Миграции -> seed (категории, администратор) -> сервер
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/seed.js && node dist/index.js"]
