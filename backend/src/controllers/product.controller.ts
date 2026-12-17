import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/apiError';
import { listActiveProducts, getProductById } from '../services/product.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listProducts(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const products = await listActiveProducts();
    res.status(200).json({
      success: true,
      data: products,
    });
  } catch (err) {
    next(err);
  }
}

export async function getProductDetail(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawId = req.params.id;
    if (typeof rawId !== 'string' || !UUID_REGEX.test(rawId)) {
      throw new ApiError(400, 'INVALID_PRODUCT_ID', 'Format ID produk tidak valid');
    }

    const product = await getProductById(rawId);
    res.status(200).json({
      success: true,
      data: product,
    });
  } catch (err) {
    next(err);
  }
}
