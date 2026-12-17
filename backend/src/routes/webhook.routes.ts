import { Router } from 'express';
import { handleMidtransWebhook } from '../controllers/webhook.controller';

export const webhookRouter = Router();

webhookRouter.post('/midtrans', handleMidtransWebhook);
