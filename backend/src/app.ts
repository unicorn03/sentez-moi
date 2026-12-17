import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { prisma } from './config/prisma';
import { authRouter } from './routes/auth.routes';
import { productRouter } from './routes/product.routes';
import { shippingRouter } from './routes/shipping.routes';
import { orderRouter } from './routes/order.routes';
import { webhookRouter } from './routes/webhook.routes';
import { errorHandler } from './middlewares/error.middleware';
import path from 'node:path';

export const app = express();

app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser(env.COOKIE_SECRET));

app.use(express.static(path.resolve(process.cwd(), 'public')));

app.get('/api/health', async (_req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      success: true,
      service: 'sentez-moi-api',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRouter);
app.use('/api/products', productRouter);
app.use('/api/shipping', shippingRouter);
app.use('/api/orders', orderRouter);
app.use('/api/webhooks', webhookRouter);

app.use(errorHandler);
