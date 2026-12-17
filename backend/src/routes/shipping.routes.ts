import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { getShippingCost } from '../controllers/shipping.controller';

const shippingCostSchema = z.object({
  destination_id: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/, 'destination_id harus berupa ID numerik yang valid'),
  weight_gram: z
    .number()
    .int('weight_gram harus berupa bilangan bulat')
    .positive('weight_gram harus lebih dari 0')
    .max(30000, 'weight_gram maksimal 30.000 gram'),
  courier: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?::[a-z0-9]+)*$/, 'Format kode kurir tidak valid (contoh: jne atau jne:pos)')
    .default('jne'),
});

export const shippingRouter = Router();

shippingRouter.post('/cost', requireAuth, validateBody(shippingCostSchema), getShippingCost);
