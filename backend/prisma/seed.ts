import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL tidak ditemukan di .env');
  process.exit(1);
}

const pool = new Pool({ connectionString, max: 2 });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

type SeedVariant = {
  volumeMl: 2 | 5 | 8 | 10;
  price: number;
  shippingWeightGram: number;
};

type SeedProduct = {
  name: string;
  brand: string;
  description: string;
  imageUrl: string | null;
  stockVolumeMl: number;
  variants: SeedVariant[];
};

const SEED_PRODUCTS: SeedProduct[] = [
  {
    name: 'Sampel Parfum Citrus Woody',
    brand: 'Sentez-moi Collection',
    description: 'Data uji awal katalog decant dari botol induk 100 ml.',
    imageUrl: null,
    stockVolumeMl: 100,
    variants: [
      { volumeMl: 2, price: 38000, shippingWeightGram: 40 },
      { volumeMl: 5, price: 75000, shippingWeightGram: 60 },
      { volumeMl: 8, price: 112000, shippingWeightGram: 80 },
      { volumeMl: 10, price: 135000, shippingWeightGram: 100 },
    ],
  },
  {
    name: 'Sampel Parfum Amber Floral',
    brand: 'Sentez-moi Collection',
    description: 'Data uji awal katalog decant dari botol induk 50 ml.',
    imageUrl: null,
    stockVolumeMl: 50,
    variants: [
      { volumeMl: 2, price: 42000, shippingWeightGram: 40 },
      { volumeMl: 5, price: 85000, shippingWeightGram: 60 },
      { volumeMl: 8, price: 128000, shippingWeightGram: 80 },
      { volumeMl: 10, price: 155000, shippingWeightGram: 100 },
    ],
  },
  {
    name: 'Sampel Uji Stok Tipis (7 ml)',
    brand: 'Sentez-moi QA',
    description: 'Data uji ketersediaan dinamis: sisa 7 ml hanya melayani 2 ml (3 unit) dan 5 ml (1 unit).',
    imageUrl: null,
    stockVolumeMl: 7,
    variants: [
      { volumeMl: 2, price: 35000, shippingWeightGram: 40 },
      { volumeMl: 5, price: 70000, shippingWeightGram: 60 },
      { volumeMl: 8, price: 105000, shippingWeightGram: 80 },
      { volumeMl: 10, price: 125000, shippingWeightGram: 100 },
    ],
  },
];

async function main() {
  for (const item of SEED_PRODUCTS) {
    let product = await prisma.product.findFirst({
      where: { name: item.name, brand: item.brand },
    });

    if (!product) {
      product = await prisma.product.create({
        data: {
          name: item.name,
          brand: item.brand,
          description: item.description,
          imageUrl: item.imageUrl,
          stockVolumeMl: item.stockVolumeMl,
          isActive: true,
        },
      });
    }

    for (const variant of item.variants) {
      await prisma.productVariant.upsert({
        where: {
          productId_volumeMl: {
            productId: product.id,
            volumeMl: variant.volumeMl,
          },
        },
        update: {
          price: variant.price,
          shippingWeightGram: variant.shippingWeightGram,
        },
        create: {
          productId: product.id,
          volumeMl: variant.volumeMl,
          price: variant.price,
          shippingWeightGram: variant.shippingWeightGram,
        },
      });
    }

    console.log(`Seeded: ${product.name} (stok: ${product.stockVolumeMl} ml)`);
  }
}

main()
  .catch((err) => {
    console.error('Gagal menjalankan seed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
