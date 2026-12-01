import cors from 'cors';
import express from 'express';
import { randomUUID } from 'node:crypto';
import swaggerUi from 'swagger-ui-express';
import { requireAuth } from './auth.js';
import { activityRouter } from './routes/activity.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { leadRouter } from './routes/leads.routes.js';
import { placeRouter } from './routes/places.routes.js';
import { portfolioRouter } from './routes/portfolio.routes.js';
import { statusRouter } from './routes/statuses.routes.js';
import { logger } from './logger.js';
import { openApiDocument } from './openapi.js';
import { errorHandler } from './middleware/error-handler.js';

export function createApp() {
  const app = express();

  app.use(cors({ origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173' }));
  app.use((req, res, next) => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    res.setHeader('x-request-id', requestId);
    res.locals.requestId = requestId;
    res.on('finish', () => logger.info('http.request', {
      requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
    }));
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.get('/api/openapi.json', (_req, res) => res.json(openApiDocument));
  app.use('/api/auth', authRouter);
  app.use('/api', requireAuth);
  app.use('/api/places', placeRouter);
  app.use('/api/leads', leadRouter);
  app.use('/api/statuses', statusRouter);
  app.use('/api/portfolio', portfolioRouter);
  app.use('/api/activity', activityRouter);
  app.use(errorHandler);

  if (!process.env.DATABASE_URL) {
    logger.warn('configuration.database_missing', {
      message: 'Set DATABASE_URL in backend/.env before using database-backed routes.',
    });
  }

  return app;
}
