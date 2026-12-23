import './lib/config';
import cors from 'cors';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { assertConfig, CORS_ORIGINS, ENABLE_SWAGGER, PORT } from './lib/config';
import { asyncHandler, errorHandler, notFoundHandler } from './lib/http';
import { prisma } from './lib/prisma';
import attachmentRoutes from './routes/attachments';
import authRoutes from './routes/auth';
import categoryRoutes from './routes/categories';
import statsRoutes from './routes/stats';
import ticketRoutes from './routes/tickets';
import userRoutes from './routes/users';
import { swaggerSpec } from './swagger';

assertConfig();

const app = express();
app.set('trust proxy', 1); // за nginx: req.ip берётся из X-Forwarded-For
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Через nginx/Vite-proxy фронтенд и API на одном origin, CORS не нужен.
// Если фронтенд на другом адресе — перечислите его в CORS_ORIGIN.
app.use(cors({ origin: CORS_ORIGINS.length > 0 ? CORS_ORIGINS : false }));
app.use(express.json({ limit: '100kb' }));

if (ENABLE_SWAGGER) {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}

app.get(
  '/api/health',
  asyncHandler(async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'OK', message: 'Help Desk API is running' });
    } catch {
      res.status(503).json({ status: 'ERROR', message: 'База данных недоступна' });
    }
  }),
);

app.use('/api/auth', authRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/attachments', attachmentRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/users', userRoutes);
app.use('/api/stats', statsRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(PORT, () => {
  console.log(`Сервер запущен на порту ${PORT}`);
  if (ENABLE_SWAGGER) console.log(`Swagger: http://localhost:${PORT}/api-docs`);
});

const shutdown = () => {
  server.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
