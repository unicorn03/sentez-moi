import type { Request, Response, NextFunction } from 'express';
import { processMidtransWebhook } from '../services/webhook.service';

export async function handleMidtransWebhook(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await processMidtransWebhook(req.body, {
      sourceIp: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
