import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/apiError';
import { calculateDomesticShippingCost } from './shipping.service';

const MIDTRANS_SNAP_TIMEOUT_MS = 10000;

export interface CheckoutItemInput {
  variant_id: string;
  quantity: number;
}

export interface CheckoutInput {
  userId: string;
  items: CheckoutItemInput[];
  destinationCityId: string;
  courierCode: string;
  courierService: string;
  shippingAddress: string;
}

interface LockedProductRow {
  id: string;
  name: string;
  stock_volume_ml: number;
}

interface MidtransSnapResponse {
  token?: unknown;
  redirect_url?: unknown;
  error_messages?: unknown;
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const randomPart = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `SM-${datePart}-${randomPart}`;
}

function isTimeoutError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('name' in err)) {
    return false;
  }
  const name = (err as { name: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function parseIntegerIdr(raw: { toString(): string }, label: string): number {
  const num = Number(raw.toString());
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    throw new ApiError(500, 'INVALID_MONETARY_VALUE', `Nilai ${label} tidak valid untuk Rupiah bulat`);
  }
  return num;
}

async function compensateFailedSnapOrder(
  orderId: string,
  deductionsByProduct: Map<string, number>
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const lockedOrders = await tx.$queryRaw<{ id: string; status: string }[]>`
      SELECT id, status::text AS status
      FROM orders
      WHERE id = ${orderId}::uuid
      FOR UPDATE
    `;

    const order = lockedOrders[0];
    if (!order || order.status !== 'pending') {
      return;
    }

    const sortedProductIds = Array.from(deductionsByProduct.keys()).sort();
    for (const productId of sortedProductIds) {
      const mlToRestore = deductionsByProduct.get(productId);
      if (mlToRestore && mlToRestore > 0) {
        await tx.product.update({
          where: { id: productId },
          data: { stockVolumeMl: { increment: mlToRestore } },
        });
      }
    }

    await tx.order.update({
      where: { id: orderId },
      data: { status: 'dibatalkan' },
    });
  });
}

async function createMidtransSnapTransaction(params: {
  orderNumber: string;
  grossAmount: number;
  customerName: string;
  customerEmail: string;
  itemDetails: { id: string; price: number; quantity: number; name: string }[];
}): Promise<{ token: string; redirectUrl: string }> {
  const authToken = Buffer.from(`${env.MIDTRANS_SERVER_KEY}:`, 'utf8').toString('base64');

  let response: Response;
  try {
    response = await fetch(env.MIDTRANS_SNAP_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        transaction_details: {
          order_id: params.orderNumber,
          gross_amount: params.grossAmount,
        },
        item_details: params.itemDetails,
        customer_details: {
          first_name: params.customerName.slice(0, 50),
          email: params.customerEmail,
        },
      }),
      signal: AbortSignal.timeout(MIDTRANS_SNAP_TIMEOUT_MS),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new ApiError(
        504,
        'PAYMENT_PROVIDER_TIMEOUT',
        'Permintaan ke Midtrans Snap melewati batas waktu. Stok pesanan telah dikembalikan.'
      );
    }
    throw new ApiError(
      503,
      'PAYMENT_PROVIDER_UNAVAILABLE',
      'Tidak dapat terhubung ke layanan pembayaran Midtrans saat ini.'
    );
  }

  let data: MidtransSnapResponse = {};
  try {
    data = (await response.json()) as MidtransSnapResponse;
  } catch {
    throw new ApiError(502, 'PAYMENT_INVALID_RESPONSE', 'Respons Midtrans Snap bukan JSON yang valid');
  }

  if (!response.ok || typeof data.token !== 'string' || typeof data.redirect_url !== 'string') {
    const providerMsg = Array.isArray(data.error_messages)
      ? data.error_messages.join(', ')
      : 'Gagal membuat token pembayaran Midtrans';
    throw new ApiError(502, 'PAYMENT_SNAP_ERROR', providerMsg);
  }

  return { token: data.token, redirectUrl: data.redirect_url };
}

export async function createCheckoutOrder(input: CheckoutInput) {
  const quantityByVariant = new Map<string, number>();
  for (const item of input.items) {
    quantityByVariant.set(
      item.variant_id,
      (quantityByVariant.get(item.variant_id) ?? 0) + item.quantity
    );
  }

  const variantIds = Array.from(quantityByVariant.keys());
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, fullName: true, email: true },
  });
  if (!user) {
    throw new ApiError(401, 'USER_NOT_FOUND', 'Pengguna tidak ditemukan');
  }
  const variants = await prisma.productVariant.findMany({
    where: {
      id: { in: variantIds },
      product: { isActive: true },
    },
    select: {
      id: true,
      productId: true,
      volumeMl: true,
      price: true,
      shippingWeightGram: true,
      product: { select: { name: true } },
    },
  });

  if (variants.length !== variantIds.length) {
    throw new ApiError(400, 'INVALID_VARIANT', 'Satu atau lebih varian produk tidak ditemukan atau tidak aktif');
  }

  let totalWeightGram = 0;
  let subtotalAmount = 0;
  const deductionsByProduct = new Map<string, number>();
  const itemDetailsForSnap: { id: string; price: number; quantity: number; name: string }[] = [];

  for (const variant of variants) {
    const qty = quantityByVariant.get(variant.id);
    if (!qty || qty <= 0) {
      throw new ApiError(400, 'INVALID_QUANTITY', 'Kuantitas item tidak valid');
    }

    const unitPrice = parseIntegerIdr(variant.price, 'harga produk');
    totalWeightGram += variant.shippingWeightGram * qty;
    subtotalAmount += unitPrice * qty;

    const deductedMl = variant.volumeMl * qty;
    deductionsByProduct.set(
      variant.productId,
      (deductionsByProduct.get(variant.productId) ?? 0) + deductedMl
    );

    itemDetailsForSnap.push({
      id: variant.id,
      price: unitPrice,
      quantity: qty,
      name: `${variant.product.name} ${variant.volumeMl}ml`.slice(0, 50),
    });
  }

  const normalizedCourier = input.courierCode.trim().toLowerCase();
  const normalizedService = input.courierService.trim().toLowerCase();

  const shippingQuote = await calculateDomesticShippingCost({
    destinationId: input.destinationCityId,
    weightGram: totalWeightGram,
    courier: normalizedCourier,
  });

  const selectedRate = shippingQuote.rates.find(
    (rate) =>
      rate.code.toLowerCase() === normalizedCourier &&
      rate.service.toLowerCase() === normalizedService
  );

  if (!selectedRate) {
    throw new ApiError(
      400,
      'INVALID_COURIER_SERVICE',
      `Layanan kurir ${input.courierCode.toUpperCase()} ${input.courierService.toUpperCase()} tidak tersedia untuk tujuan dan berat ini.`
    );
  }

  const shippingCost = Math.round(selectedRate.cost);
  const totalAmount = subtotalAmount + shippingCost;

  if (shippingCost > 0) {
    itemDetailsForSnap.push({
      id: `SHIP-${selectedRate.code.toUpperCase()}-${selectedRate.service.toUpperCase()}`.slice(0, 50),
      price: shippingCost,
      quantity: 1,
      name: `Ongkir ${selectedRate.code.toUpperCase()} ${selectedRate.service}`.slice(0, 50),
    });
  }

  const orderNumber = generateOrderNumber();
  const sortedProductIds = Array.from(deductionsByProduct.keys()).sort();

  const createdOrder = await prisma.$transaction(async (tx) => {
    const lockedProducts = await tx.$queryRaw<LockedProductRow[]>(
      Prisma.sql`
        SELECT id, name, stock_volume_ml
        FROM products
        WHERE id = ANY(${sortedProductIds}::uuid[])
        ORDER BY id ASC
        FOR UPDATE
      `
    );

    if (lockedProducts.length !== sortedProductIds.length) {
      throw new ApiError(400, 'PRODUCT_NOT_FOUND', 'Produk untuk varian yang dipilih tidak ditemukan');
    }

    const lockedMap = new Map<string, LockedProductRow>();
    for (const row of lockedProducts) {
      lockedMap.set(row.id, row);
    }

    for (const productId of sortedProductIds) {
      const neededMl = deductionsByProduct.get(productId) ?? 0;
      const lockedProduct = lockedMap.get(productId);
      if (!lockedProduct) {
        throw new ApiError(400, 'PRODUCT_NOT_FOUND', 'Produk tidak ditemukan saat penguncian stok');
      }
      if (lockedProduct.stock_volume_ml < neededMl) {
        throw new ApiError(
          409,
          'INSUFFICIENT_STOCK',
          `Stok volume ${lockedProduct.name} tidak cukup (tersisa ${lockedProduct.stock_volume_ml} ml, dibutuhkan ${neededMl} ml)`
        );
      }

      await tx.product.update({
        where: { id: productId },
        data: { stockVolumeMl: { decrement: neededMl } },
      });
    }

    return tx.order.create({
      data: {
        orderNumber,
        userId: user.id,
        status: 'pending',
        subtotalAmount,
        shippingCost,
        totalAmount,
        totalWeightGram,
        courierCode: selectedRate.code,
        courierService: selectedRate.service,
        destinationCityId: input.destinationCityId,
        shippingAddress: input.shippingAddress,
        items: {
          create: variants.map((variant) => {
            const qty = quantityByVariant.get(variant.id) ?? 0;
            return {
              variantId: variant.id,
              productNameSnapshot: variant.product.name,
              volumeMlSnapshot: variant.volumeMl,
              unitPriceSnapshot: variant.price,
              quantity: qty,
              totalDeductedMl: variant.volumeMl * qty,
            };
          }),
        },
      },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        subtotalAmount: true,
        shippingCost: true,
        totalAmount: true,
        totalWeightGram: true,
        courierCode: true,
        courierService: true,
        createdAt: true,
      },
    });
  });

  let snap: { token: string; redirectUrl: string };
  try {
    snap = await createMidtransSnapTransaction({
      orderNumber: createdOrder.orderNumber,
      grossAmount: totalAmount,
      customerName: user.fullName,
      customerEmail: user.email,
      itemDetails: itemDetailsForSnap,
    });
  } catch (err) {
    try {
      await compensateFailedSnapOrder(createdOrder.id, deductionsByProduct);
    } catch (compErr) {
      console.error('[SNAP_COMPENSATION_FAILED]', createdOrder.orderNumber, compErr);
    }
    throw err;
  }

  const updatedOrder = await prisma.order.update({
    where: { id: createdOrder.id },
    data: {
      snapToken: snap.token,
      snapRedirectUrl: snap.redirectUrl,
    },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      subtotalAmount: true,
      shippingCost: true,
      totalAmount: true,
      totalWeightGram: true,
      courierCode: true,
      courierService: true,
      snapToken: true,
      snapRedirectUrl: true,
      createdAt: true,
    },
  });

  return {
    ...updatedOrder,
    subtotalAmount: Number(updatedOrder.subtotalAmount.toString()),
    shippingCost: Number(updatedOrder.shippingCost.toString()),
    totalAmount: Number(updatedOrder.totalAmount.toString()),
    shippingSource: shippingQuote.source,
  };
}

export async function listUserOrders(userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      subtotalAmount: true,
      shippingCost: true,
      totalAmount: true,
      totalWeightGram: true,
      courierCode: true,
      courierService: true,
      snapToken: true,
      snapRedirectUrl: true,
      paidAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return orders.map((order) => ({
    ...order,
    subtotalAmount: Number(order.subtotalAmount.toString()),
    shippingCost: Number(order.shippingCost.toString()),
    totalAmount: Number(order.totalAmount.toString()),
  }));
}

export async function getUserOrderByNumber(userId: string, orderNumber: string) {
  const order = await prisma.order.findFirst({
    where: { orderNumber, userId },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      subtotalAmount: true,
      shippingCost: true,
      totalAmount: true,
      totalWeightGram: true,
      courierCode: true,
      courierService: true,
      destinationCityId: true,
      shippingAddress: true,
      snapToken: true,
      snapRedirectUrl: true,
      paidAt: true,
      createdAt: true,
      updatedAt: true,
      items: {
        select: {
          variantId: true,
          productNameSnapshot: true,
          volumeMlSnapshot: true,
          unitPriceSnapshot: true,
          quantity: true,
          totalDeductedMl: true,
        },
      },
      payments: {
        orderBy: { processedAt: 'desc' },
        select: {
          midtransTransactionId: true,
          transactionStatus: true,
          statusCode: true,
          paymentType: true,
          grossAmount: true,
          processedAt: true,
        },
      },
    },
  });

  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
  }

  return {
    ...order,
    subtotalAmount: Number(order.subtotalAmount.toString()),
    shippingCost: Number(order.shippingCost.toString()),
    totalAmount: Number(order.totalAmount.toString()),
    items: order.items.map((item) => ({
      ...item,
      unitPriceSnapshot: Number(item.unitPriceSnapshot.toString()),
    })),
  };
}
