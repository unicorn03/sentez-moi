import { Router } from 'express';
import { listProducts, getProductDetail } from '../controllers/product.controller';

export const productRouter = Router();

productRouter.get('/', listProducts);
productRouter.get('/:id', getProductDetail);
