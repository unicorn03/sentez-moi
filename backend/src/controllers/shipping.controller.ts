import type { Request, Response, NextFunction } from 'express';
import { calculateDomesticShippingCost } from '../services/shipping.service';

export async function getShippingCost(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.body as {
      destination_id: string;
      weight_gram: number;
      courier: string;
    };

    const result = await calculateDomesticShippingCost({
      destinationId: body.destination_id,
      weightGram: body.weight_gram,
      courier: body.courier,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
