import { OrderStatus, Prisma } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/apiError';
import {
  generateMidtransSignature,
  verifySignatureConstantTime,
} from '../utils/crypto.util';

interface RequestMeta {
  sourceIp?: string;
  userAgent?: string;
}

interface MidtransWebhookPayload {
  order_id: string;
  status_code: string;
  gross_amount: string;
  signature_key: string;
  transaction_status: string;
  transaction_id: string;
  payment_type?: string;
  fraud_status?: string;
}

interface LockedOrderRow {
  id: string;
  order_number: string;
  status: OrderStatus;
  total_amount: string;
}

export interface WebhookProcessResult {
  orderNumber: string;
  previousStatus: OrderStatus;
  currentStatus: OrderStatus;
  duplicate: boolean;
  transitionApplied: boolean;
  message: string;
}

function toSafeJson(value: unknown): Prisma.InputJsonValue {
  try {
    return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
  } catch {
    return { unserializable: true };
  }
}

function parseAmountToCents(raw: string): bigint | null {
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const whole = match[1];
  const frac = (match[2] ?? '').padEnd(2, '0');
  if (!whole) {
    return null;
  }
  return BigInt(whole) * 100n + BigInt(frac);
}

function mapMidtransToOrderStatus(
  transactionStatus: string,
  fraudStatus?: string
): OrderStatus | null {
  const txStatus = transactionStatus.toLowerCase();
  const fraud = fraudStatus?.toLowerCase();

  if (txStatus === 'settlement') {
    return 'dibayar';
  }
  if (txStatus === 'capture') {
    if (fraud === 'accept') return 'dibayar';
    if (fraud === 'challenge') return 'pending';
    if (fraud === 'deny') return 'dibatalkan';
    return null;
  }
  if (txStatus === 'pending') {
    return 'pending';
  }
  if (txStatus === 'deny' || txStatus === 'cancel') {
    return 'dibatalkan';
  }
  if (txStatus === 'expire') {
    return 'kedaluwarsa';
  }
  return null;
}

function isAllowedTransition(current: OrderStatus, target: OrderStatus): boolean {
  if (current === target) {
    return false;
  }
  return current === 'pending' && (target === 'dibayar' || target === 'dibatalkan' || target === 'kedaluwarsa');
}

async function logSecurityAnomaly(params: {
  orderId?: string;
  violationType: string;
  expectedSigPrefix?: string;
  receivedSigPrefix?: string;
  rawPayload: unknown;
  meta: RequestMeta;
}): Promise<void> {
  await prisma.webhookSecurityLog.create({
    data: {
      midtransOrderId: params.orderId ? params.orderId.slice(0, 50) : null,
      sourceIp: params.meta.sourceIp ? params.meta.sourceIp.slice(0, 45) : null,
      userAgent: params.meta.userAgent ? params.meta.userAgent.slice(0, 500) : null,
      violationType: params.violationType.slice(0, 50),
      expectedSigPrefix: params.expectedSigPrefix ? params.expectedSigPrefix.slice(0, 16) : null,
      receivedSigPrefix: params.receivedSigPrefix ? params.receivedSigPrefix.slice(0, 16) : null,
      rawPayload: toSafeJson(params.rawPayload),
    },
  });
}

function extractWebhookPayload(raw: unknown): MidtransWebhookPayload | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const {
    order_id,
    status_code,
    gross_amount,
    signature_key,
    transaction_status,
    transaction_id,
    payment_type,
    fraud_status,
  } = obj;

  if (
    typeof order_id !== 'string' || !order_id ||
    typeof status_code !== 'string' || !status_code ||
    typeof gross_amount !== 'string' || !gross_amount ||
    typeof signature_key !== 'string' || !signature_key ||
    typeof transaction_status !== 'string' || !transaction_status ||
    typeof transaction_id !== 'string' || !transaction_id
  ) {
    return null;
  }

  return {
    order_id,
    status_code,
    gross_amount,
    signature_key,
    transaction_status,
    transaction_id,
    payment_type: typeof payment_type === 'string' ? payment_type : undefined,
    fraud_status: typeof fraud_status === 'string' ? fraud_status : undefined,
  };
}

export async function processMidtransWebhook(
  rawBody: unknown,
  meta: RequestMeta
): Promise<WebhookProcessResult> {
  const payload = extractWebhookPayload(rawBody);
  if (!payload) {
    const maybeOrderId =
      typeof rawBody === 'object' && rawBody !== null && 'order_id' in rawBody && typeof (rawBody as { order_id: unknown }).order_id === 'string'
        ? (rawBody as { order_id: string }).order_id
        : undefined;

    await logSecurityAnomaly({
      orderId: maybeOrderId,
      violationType: 'MALFORMED_PAYLOAD',
      rawPayload: rawBody,
      meta,
    });
    throw new ApiError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Struktur payload webhook tidak lengkap atau tipe data salah');
  }

  const expectedSignature = generateMidtransSignature({
    orderId: payload.order_id,
    statusCode: payload.status_code,
    grossAmount: payload.gross_amount,
    signatureSecretKey: env.MIDTRANS_SIGNATURE_SECRET_KEY,
  });

  if (!verifySignatureConstantTime(expectedSignature, payload.signature_key)) {
    await logSecurityAnomaly({
      orderId: payload.order_id,
      violationType: 'INVALID_SIGNATURE',
      expectedSigPrefix: expectedSignature,
      receivedSigPrefix: payload.signature_key,
      rawPayload: rawBody,
      meta,
    });
    throw new ApiError(401, 'INVALID_SIGNATURE', 'Signature key webhook tidak valid');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
        SELECT id, order_number, status::text AS status, total_amount::text AS total_amount
        FROM orders
        WHERE order_number = ${payload.order_id}
        FOR UPDATE
      `;

      const order = lockedOrders[0];
      if (!order) {
        return { kind: 'ORDER_NOT_FOUND' as const };
      }

      const expectedCents = parseAmountToCents(order.total_amount);
      const receivedCents = parseAmountToCents(payload.gross_amount);
      if (expectedCents === null || receivedCents === null || expectedCents !== receivedCents) {
        return { kind: 'AMOUNT_MISMATCH' as const };
      }

      const existingPayment = await tx.paymentTransaction.findUnique({
        where: {
          midtransOrderId_transactionStatus_statusCode: {
            midtransOrderId: payload.order_id,
            transactionStatus: payload.transaction_status,
            statusCode: payload.status_code,
          },
        },
        select: { id: true },
      });

      if (existingPayment) {
        return {
          kind: 'OK' as const,
          result: {
            orderNumber: order.order_number,
            previousStatus: order.status,
            currentStatus: order.status,
            duplicate: true,
            transitionApplied: false,
            message: 'Notifikasi duplikat diabaikan (idempoten)',
          },
        };
      }

      await tx.paymentTransaction.create({
        data: {
          orderId: order.id,
          midtransOrderId: payload.order_id.slice(0, 50),
          midtransTransactionId: payload.transaction_id.slice(0, 100),
          transactionStatus: payload.transaction_status.slice(0, 30),
          statusCode: payload.status_code.slice(0, 10),
          paymentType: payload.payment_type ? payload.payment_type.slice(0, 50) : null,
          grossAmount: payload.gross_amount.slice(0, 30),
          signatureKey: payload.signature_key.trim().toLowerCase(),
          rawPayload: toSafeJson(rawBody),
        },
      });

      const targetStatus = mapMidtransToOrderStatus(payload.transaction_status, payload.fraud_status);
      if (!targetStatus) {
        return {
          kind: 'OK' as const,
          result: {
            orderNumber: order.order_number,
            previousStatus: order.status,
            currentStatus: order.status,
            duplicate: false,
            transitionApplied: false,
            message: `Status Midtrans '${payload.transaction_status}' dicatat tanpa perubahan status pesanan`,
          },
        };
      }

      if (!isAllowedTransition(order.status, targetStatus)) {
        if (
          (order.status === 'dibatalkan' || order.status === 'kedaluwarsa') &&
          targetStatus === 'dibayar'
        ) {
          console.warn(
            `[LATE_SETTLEMENT_AFTER_RELEASE] order=${order.order_number} current=${order.status} incoming=${targetStatus}`
          );
        }

        return {
          kind: 'OK' as const,
          result: {
            orderNumber: order.order_number,
            previousStatus: order.status,
            currentStatus: order.status,
            duplicate: false,
            transitionApplied: false,
            message: `Transisi status '${order.status}' -> '${targetStatus}' diabaikan (state machine)`,
          },
        };
      }

      // 6. Jika pesanan gagal/kedaluwarsa dari status pending, kembalikan stok volume induk secara atomik
      if (order.status === 'pending' && (targetStatus === 'dibatalkan' || targetStatus === 'kedaluwarsa')) {
        const orderItems = await tx.orderItem.findMany({
          where: { orderId: order.id },
          select: {
            totalDeductedMl: true,
            variant: { select: { productId: true } },
          },
        });

        const restoreByProduct = new Map<string, number>();
        for (const item of orderItems) {
          restoreByProduct.set(
            item.variant.productId,
            (restoreByProduct.get(item.variant.productId) ?? 0) + item.totalDeductedMl
          );
        }

        const sortedProductIds = Array.from(restoreByProduct.keys()).sort();
        for (const productId of sortedProductIds) {
          const ml = restoreByProduct.get(productId);
          if (ml && ml > 0) {
            await tx.product.update({
              where: { id: productId },
              data: { stockVolumeMl: { increment: ml } },
            });
          }
        }
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: targetStatus,
          ...(targetStatus === 'dibayar' ? { paidAt: new Date() } : {}),
        },
      });

      return {
        kind: 'OK' as const,
        result: {
          orderNumber: order.order_number,
          previousStatus: order.status,
          currentStatus: targetStatus,
          duplicate: false,
          transitionApplied: true,
          message: `Status pesanan diperbarui menjadi '${targetStatus}'`,
        },
      };
    }).then(async (outcome) => {
      if (outcome.kind === 'ORDER_NOT_FOUND') {
        await logSecurityAnomaly({
          orderId: payload.order_id,
          violationType: 'ORDER_NOT_FOUND',
          expectedSigPrefix: expectedSignature,
          receivedSigPrefix: payload.signature_key,
          rawPayload: rawBody,
          meta,
        });
        throw new ApiError(404, 'ORDER_NOT_FOUND', 'Pesanan pada notifikasi webhook tidak ditemukan');
      }

      if (outcome.kind === 'AMOUNT_MISMATCH') {
        await logSecurityAnomaly({
          orderId: payload.order_id,
          violationType: 'AMOUNT_MISMATCH',
          expectedSigPrefix: expectedSignature,
          receivedSigPrefix: payload.signature_key,
          rawPayload: rawBody,
          meta,
        });
        throw new ApiError(403, 'AMOUNT_MISMATCH', 'Nominal gross_amount tidak sesuai dengan tagihan pesanan');
      }

      return outcome.result;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const currentOrder = await prisma.order.findUnique({
        where: { orderNumber: payload.order_id },
        select: { orderNumber: true, status: true },
      });
      if (currentOrder) {
        return {
          orderNumber: currentOrder.orderNumber,
          previousStatus: currentOrder.status,
          currentStatus: currentOrder.status,
          duplicate: true,
          transitionApplied: false,
          message: 'Notifikasi duplikat tertahan constraint database (idempoten)',
        };
      }
    }
    throw err;
  }
}