import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL wajib diisi'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET minimal 32 karakter'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  COOKIE_SECRET: z.string().min(16, 'COOKIE_SECRET minimal 16 karakter'),
  GOOGLE_CLIENT_ID: z.string().min(1, 'GOOGLE_CLIENT_ID wajib diisi'),
  GOOGLE_CLIENT_SECRET: z.string().min(1, 'GOOGLE_CLIENT_SECRET wajib diisi'),
  GOOGLE_REDIRECT_URI: z.string().url('GOOGLE_REDIRECT_URI harus berupa URL valid'),
  RAJAONGKIR_BASE_URL: z.string().url().default('https://rajaongkir.komerce.id/api/v1'),
  RAJAONGKIR_API_KEY: z.string().min(1, 'RAJAONGKIR_API_KEY wajib diisi'),
  STORE_ORIGIN_CITY_ID: z.string().min(1, 'STORE_ORIGIN_CITY_ID wajib diisi'),
  MIDTRANS_SERVER_KEY: z.string().min(1, 'MIDTRANS_SERVER_KEY wajib diisi'),
  MIDTRANS_CLIENT_KEY: z.string().min(1, 'MIDTRANS_CLIENT_KEY wajib diisi'),
  MIDTRANS_SIGNATURE_SECRET_KEY: z.string().min(1, 'MIDTRANS_SIGNATURE_SECRET_KEY wajib diisi'),
  MIDTRANS_SNAP_URL: z.string().url().default('https://app.sandbox.midtrans.com/snap/v1/transactions'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Konfigurasi .env tidak valid:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
