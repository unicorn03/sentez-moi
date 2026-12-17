import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/apiError';
import {
  createCheckoutOrder,
  listUserOrders,
  getUserOrderByNumber,
} from '../services/order.service';

export async function checkoutOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Pengguna belum terautentikasi');
    }

    const body = req.body as {
      items: { variant_id: string; quantity: number }[];
      destination_city_id: string;
      courier_code: string;
      courier_service: string;
      shipping_address: string;
    };

    const order = await createCheckoutOrder({
      userId: req.user.sub,
      items: body.items,
      destinationCityId: body.destination_city_id,
      courierCode: body.courier_code,
      courierService: body.courier_service,
      shippingAddress: body.shipping_address,
    });

    res.status(201).json({
      success: true,
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function getMyOrders(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Pengguna belum terautentikasi');
    }

    const orders = await listUserOrders(req.user.sub);
    res.status(200).json({
      success: true,
      data: orders,
    });
  } catch (err) {
    next(err);
  }
}

export async function getMyOrderDetail(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Pengguna belum terautentikasi');
    }

    const orderNumber = req.params.orderNumber;
    if (typeof orderNumber !== 'string' || !orderNumber.trim()) {
      throw new ApiError(400, 'INVALID_ORDER_NUMBER', 'Nomor pesanan tidak valid');
    }

    const order = await getUserOrderByNumber(req.user.sub, orderNumber.trim());
    res.status(200).json({
      success: true,
      data: order,
    });
  } catch (err) {
    next(err);
  }
}
