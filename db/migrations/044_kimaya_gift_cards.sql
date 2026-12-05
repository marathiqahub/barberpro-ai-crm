-- Kimaya shop-scoped gift cards with a payment intent and immutable balance ledger.
CREATE TABLE IF NOT EXISTS shop_gift_card_settings (
  shop_id BIGINT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR','USD','CAD','AUD')),
  min_amount_minor BIGINT NOT NULL DEFAULT 50000 CHECK (min_amount_minor >= 100),
  max_amount_minor BIGINT NOT NULL DEFAULT 1000000 CHECK (max_amount_minor >= min_amount_minor),
  denominations_minor BIGINT[] NOT NULL DEFAULT ARRAY[50000,100000]::BIGINT[],
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS shop_gift_card_orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  purchaser_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 100),
  currency CHAR(3) NOT NULL,
  provider_order_id VARCHAR(100) NOT NULL UNIQUE,
  provider_payment_id VARCHAR(100) UNIQUE,
  status VARCHAR(16) NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','PAID','FAILED')),
  recipient_name VARCHAR(120) NOT NULL,
  recipient_email VARCHAR(254) NOT NULL,
  recipient_phone VARCHAR(30),
  gift_message VARCHAR(500),
  gift_card_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS shop_gift_card_orders_purchaser_idx ON shop_gift_card_orders(purchaser_id,created_at DESC);
CREATE TABLE IF NOT EXISTS shop_gift_cards (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  order_id BIGINT NOT NULL UNIQUE REFERENCES shop_gift_card_orders(id) ON DELETE RESTRICT,
  purchaser_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_name VARCHAR(120) NOT NULL,
  recipient_email VARCHAR(254) NOT NULL,
  recipient_phone VARCHAR(30),
  code_hash CHAR(64) NOT NULL UNIQUE,
  code_hint CHAR(4) NOT NULL,
  currency CHAR(3) NOT NULL,
  initial_amount_minor BIGINT NOT NULL CHECK (initial_amount_minor > 0),
  balance_minor BIGINT NOT NULL CHECK (balance_minor >= 0 AND balance_minor <= initial_amount_minor),
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REDEEMED','VOID','EXPIRED')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shop_gift_cards_shop_idx ON shop_gift_cards(shop_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS shop_gift_cards_recipient_idx ON shop_gift_cards(recipient_email);
CREATE TABLE IF NOT EXISTS shop_gift_card_transactions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  gift_card_id BIGINT NOT NULL REFERENCES shop_gift_cards(id) ON DELETE RESTRICT,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  transaction_type VARCHAR(12) NOT NULL CHECK (transaction_type IN ('ISSUE','REDEEM','REFUND','ADJUST')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  balance_after_minor BIGINT NOT NULL CHECK (balance_after_minor >= 0),
  reference VARCHAR(120),
  performed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shop_gift_card_transactions_card_idx ON shop_gift_card_transactions(gift_card_id,created_at DESC);
ALTER TABLE shop_gift_card_orders ADD CONSTRAINT shop_gift_card_orders_card_fk
  FOREIGN KEY (gift_card_id) REFERENCES shop_gift_cards(id) ON DELETE RESTRICT;
