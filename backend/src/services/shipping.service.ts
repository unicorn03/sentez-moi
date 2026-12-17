import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/apiError';

const SHIPPING_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const RAJAONGKIR_TIMEOUT_MS = 5000;

const shippingRateItemSchema = z.object({
  name: z.string(),
  code: z.string(),
  service: z.string(),
  description: z.string().nullish().transform((v) => v ?? ''),
  cost: z.number().finite().nonnegative(),
  etd: z.string().nullish().transform((v) => v ?? ''),
});

const rajaOngkirResponseSchema = z.object({
  meta: z.object({
    code: z.number(),
    status: z.string(),
    message: z.string().nullish().transform((v) => v ?? ''),
  }),
  data: z.array(shippingRateItemSchema).nullish(),
});

const cachedRatesSchema = z.array(shippingRateItemSchema);

export type ShippingRateItem = {
  name: string;
  code: string;
  service: string;
  description: string;
  cost: number;
  etd: string;
};

export interface ShippingCostResult {
  source: 'cache' | 'live';
  originId: string;
  destinationId: string;
  weightGram: number;
  courier: string;
  rates: ShippingRateItem[];
  cachedAt: string;
}

function normalizeCourierList(rawCourier: string): string {
  const uniqueSorted = Array.from(
    new Set(
      rawCourier
        .split(':')
        .map((code) => code.trim().toLowerCase())
        .filter((code) => code.length > 0)
    )
  ).sort();

  if (uniqueSorted.length === 0) {
    throw new ApiError(400, 'INVALID_COURIER', 'Minimal satu kode kurir wajib diisi');
  }

  return uniqueSorted.join(':');
}

function isTimeoutError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('name' in err)) {
    return false;
  }
  const name = (err as { name: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function mapProviderHttpStatus(status: number, providerMessage?: string): ApiError {
  if (status === 429) {
    return new ApiError(
      429,
      'SHIPPING_RATE_LIMITED',
      'Layanan perhitungan ongkos kirim sedang mencapai batas kuota. Silakan coba beberapa saat lagi.'
    );
  }
  if (status === 401 || status === 403) {
    return new ApiError(
      502,
      'SHIPPING_PROVIDER_AUTH_ERROR',
      'Autentikasi ke layanan logistik ditolak. Periksa konfigurasi server.'
    );
  }
  if (status === 400 || status === 404 || status === 422) {
    return new ApiError(
      400,
      'INVALID_SHIPPING_DESTINATION',
      providerMessage
        ? `Parameter pengiriman ditolak layanan logistik: ${providerMessage}`
        : 'Tujuan pengiriman, berat, atau kurir tidak valid.'
    );
  }
  if (status >= 500) {
    return new ApiError(
      503,
      'SHIPPING_PROVIDER_UNAVAILABLE',
      'Layanan perhitungan ongkos kirim sedang mengalami gangguan. Silakan coba lagi.'
    );
  }
  return new ApiError(
    502,
    'SHIPPING_PROVIDER_ERROR',
    'Respons layanan logistik tidak dapat diproses.'
  );
}

export async function calculateDomesticShippingCost(params: {
  destinationId: string;
  weightGram: number;
  courier: string;
}): Promise<ShippingCostResult> {
  const originId = env.STORE_ORIGIN_CITY_ID;
  const destinationId = params.destinationId.trim();
  const weightGram = params.weightGram;
  const courier = normalizeCourierList(params.courier);

  const cached = await prisma.shippingCostCache.findUnique({
    where: {
      originId_destinationId_weightGram_courier: {
        originId,
        destinationId,
        weightGram,
        courier,
      },
    },
  });

  if (cached && cached.expiresAt > new Date()) {
    const parsedCache = cachedRatesSchema.safeParse(cached.responsePayload);
    if (parsedCache.success && parsedCache.data.length > 0) {
      return {
        source: 'cache',
        originId,
        destinationId,
        weightGram,
        courier,
        rates: parsedCache.data,
        cachedAt: cached.createdAt.toISOString(),
      };
    }
  }

  const baseUrl = env.RAJAONGKIR_BASE_URL.replace(/\/+$/, '');
  const endpointUrl = `${baseUrl}/calculate/domestic-cost`;
  const formBody = new URLSearchParams({
    origin: originId,
    destination: destinationId,
    weight: String(weightGram),
    courier,
  });

  let response: Response;
  try {
    response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        key: env.RAJAONGKIR_API_KEY,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: formBody.toString(),
      signal: AbortSignal.timeout(RAJAONGKIR_TIMEOUT_MS),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new ApiError(
        504,
        'SHIPPING_PROVIDER_TIMEOUT',
        'Permintaan tarif ongkos kirim melewati batas waktu. Silakan coba kembali beberapa saat lagi.'
      );
    }
    throw new ApiError(
      503,
      'SHIPPING_PROVIDER_UNAVAILABLE',
      'Tidak dapat terhubung ke layanan perhitungan ongkos kirim saat ini.'
    );
  }

  const rawText = await response.text();
  let jsonBody: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      jsonBody = JSON.parse(rawText);
    } catch {
      if (!response.ok) {
        throw mapProviderHttpStatus(response.status);
      }
      throw new ApiError(
        502,
        'SHIPPING_INVALID_RESPONSE',
        'Format respons layanan logistik bukan JSON yang valid.'
      );
    }
  }

  const parsedEnvelope = rajaOngkirResponseSchema.safeParse(jsonBody);
  const metaMessage = parsedEnvelope.success ? parsedEnvelope.data.meta.message : undefined;

  if (!response.ok) {
    throw mapProviderHttpStatus(response.status, metaMessage);
  }

  if (!parsedEnvelope.success) {
    throw new ApiError(
      502,
      'SHIPPING_INVALID_RESPONSE',
      'Struktur data tarif dari layanan logistik tidak sesuai spesifikasi.'
    );
  }

  if (parsedEnvelope.data.meta.code !== 200) {
    throw mapProviderHttpStatus(parsedEnvelope.data.meta.code, metaMessage);
  }

  const rates: ShippingRateItem[] = (parsedEnvelope.data.data ?? []).map((item) => ({
    name: item.name,
    code: item.code,
    service: item.service,
    description: item.description,
    cost: item.cost,
    etd: item.etd,
  }));

  if (rates.length === 0) {
    throw new ApiError(
      404,
      'SHIPPING_RATES_NOT_FOUND',
      'Tarif pengiriman tidak tersedia untuk tujuan dan kurir yang dipilih.'
    );
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + SHIPPING_CACHE_TTL_MS);

  try {
    await prisma.shippingCostCache.upsert({
      where: {
        originId_destinationId_weightGram_courier: {
          originId,
          destinationId,
          weightGram,
          courier,
        },
      },
      update: {
        responsePayload: rates,
        expiresAt,
        createdAt: now,
      },
      create: {
        originId,
        destinationId,
        weightGram,
        courier,
        responsePayload: rates,
        expiresAt,
        createdAt: now,
      },
    });
  } catch (cacheErr) {
    console.warn('[SHIPPING_CACHE_WRITE_FAILED]', cacheErr instanceof Error ? cacheErr.message : cacheErr);
  }

  return {
    source: 'live',
    originId,
    destinationId,
    weightGram,
    courier,
    rates,
    cachedAt: now.toISOString(),
  };
}
