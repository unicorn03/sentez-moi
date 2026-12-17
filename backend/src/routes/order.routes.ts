import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import {
  checkoutOrder,
  getMyOrders,
  getMyOrderDetail,
} from '../controllers/order.controller';

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        variant_id: z.string().uuid('variant_id harus berupa UUID valid'),
        quantity: z.number().int().positive('quantity minimal 1').max(50, 'quantity maksimal 50 per item'),
      })
    )
    .min(1, 'Minimal satu item harus dipesan')
    .max(20, 'Maksimal 20 varian dalam satu pesanan'),
  destination_city_id: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/, 'destination_city_id harus berupa ID numerik'),
  courier_code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+$/, 'courier_code tidak valid'),
  courier_service: z.string().trim().min(1, 'courier_service wajib diisi').max(50),
  shipping_address: z.string().trim().min(10, 'Alamat pengiriman minimal 10 karakter').max(500),
});

export const orderRouter = Router();

orderRouter.use(requireAuth);
orderRouter.post('/checkout', validateBody(checkoutSchema), checkoutOrder);
orderRouter.get('/', getMyOrders);
orderRouter.get('/:orderNumber', getMyOrderDetail);
