import { prisma } from '../config/prisma';
import { ApiError } from '../utils/apiError';

function mapProductWithAvailability(product: {
  id: string;
  name: string;
  brand: string;
  description: string | null;
  imageUrl: string | null;
  stockVolumeMl: number;
  variants: {
    id: string;
    volumeMl: number;
    price: { toString(): string };
    shippingWeightGram: number;
  }[];
}) {
  return {
    id: product.id,
    name: product.name,
    brand: product.brand,
    description: product.description,
    imageUrl: product.imageUrl,
    stockVolumeMl: product.stockVolumeMl,
    variants: product.variants.map((variant) => {
      const availableUnits = Math.floor(product.stockVolumeMl / variant.volumeMl);
      return {
        id: variant.id,
        volumeMl: variant.volumeMl,
        price: Number(variant.price.toString()),
        shippingWeightGram: variant.shippingWeightGram,
        availableUnits,
        inStock: availableUnits > 0,
      };
    }),
  };
}

export async function listActiveProducts() {
  const products = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      brand: true,
      description: true,
      imageUrl: true,
      stockVolumeMl: true,
      variants: {
        orderBy: { volumeMl: 'asc' },
        select: {
          id: true,
          volumeMl: true,
          price: true,
          shippingWeightGram: true,
        },
      },
    },
  });

  return products.map(mapProductWithAvailability);
}

export async function getProductById(productId: string) {
  const product = await prisma.product.findFirst({
    where: { id: productId, isActive: true },
    select: {
      id: true,
      name: true,
      brand: true,
      description: true,
      imageUrl: true,
      stockVolumeMl: true,
      variants: {
        orderBy: { volumeMl: 'asc' },
        select: {
          id: true,
          volumeMl: true,
          price: true,
          shippingWeightGram: true,
        },
      },
    },
  });

  if (!product) {
    throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Produk tidak ditemukan');
  }

  return mapProductWithAvailability(product);
}
