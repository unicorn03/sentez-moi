-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('customer', 'admin');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending', 'dibayar', 'diproses', 'dikirim', 'selesai', 'dibatalkan', 'kedaluwarsa');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "google_sub" VARCHAR(255) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "avatar_url" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'customer',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(150) NOT NULL,
    "brand" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "image_url" TEXT,
    "stock_volume_ml" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "product_id" UUID NOT NULL,
    "volume_ml" INTEGER NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "shipping_weight_gram" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping_cost_cache" (
    "id" SERIAL NOT NULL,
    "origin_id" VARCHAR(20) NOT NULL,
    "destination_id" VARCHAR(20) NOT NULL,
    "weight_gram" INTEGER NOT NULL,
    "courier" VARCHAR(50) NOT NULL,
    "response_payload" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_cost_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_number" VARCHAR(50) NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'pending',
    "subtotal_amount" DECIMAL(12,2) NOT NULL,
    "shipping_cost" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "total_weight_gram" INTEGER NOT NULL,
    "courier_code" VARCHAR(30) NOT NULL,
    "courier_service" VARCHAR(50) NOT NULL,
    "destination_city_id" VARCHAR(20) NOT NULL,
    "shipping_address" TEXT NOT NULL,
    "snap_token" VARCHAR(255),
    "snap_redirect_url" TEXT,
    "paid_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "product_name_snapshot" VARCHAR(150) NOT NULL,
    "volume_ml_snapshot" INTEGER NOT NULL,
    "unit_price_snapshot" DECIMAL(12,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "total_deducted_ml" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "midtrans_order_id" VARCHAR(50) NOT NULL,
    "midtrans_transaction_id" VARCHAR(100) NOT NULL,
    "transaction_status" VARCHAR(30) NOT NULL,
    "status_code" VARCHAR(10) NOT NULL,
    "payment_type" VARCHAR(50),
    "gross_amount" VARCHAR(30) NOT NULL,
    "signature_key" VARCHAR(128) NOT NULL,
    "raw_payload" JSONB NOT NULL,
    "processed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_security_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "midtrans_order_id" VARCHAR(50),
    "source_ip" VARCHAR(45),
    "user_agent" TEXT,
    "violation_type" VARCHAR(50) NOT NULL,
    "expected_sig_prefix" VARCHAR(16),
    "received_sig_prefix" VARCHAR(16),
    "raw_payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_security_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_product_id_volume_ml_key" ON "product_variants"("product_id", "volume_ml");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_cost_cache_origin_id_destination_id_weight_gram_co_key" ON "shipping_cost_cache"("origin_id", "destination_id", "weight_gram", "courier");

-- CreateIndex
CREATE UNIQUE INDEX "orders_order_number_key" ON "orders"("order_number");

-- CreateIndex
CREATE INDEX "orders_user_id_idx" ON "orders"("user_id");

-- CreateIndex
CREATE INDEX "payment_transactions_order_id_idx" ON "payment_transactions"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_midtrans_order_id_transaction_status_s_key" ON "payment_transactions"("midtrans_order_id", "transaction_status", "status_code");

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "products" ADD CONSTRAINT "chk_stock_volume_non_negative" CHECK ("stock_volume_ml" >= 0);
ALTER TABLE "product_variants" ADD CONSTRAINT "chk_allowed_decant_volumes" CHECK ("volume_ml" IN (2, 5, 8, 10));
ALTER TABLE "product_variants" ADD CONSTRAINT "chk_positive_weight" CHECK ("shipping_weight_gram" > 0);
ALTER TABLE "order_items" ADD CONSTRAINT "chk_positive_quantity" CHECK ("quantity" > 0);