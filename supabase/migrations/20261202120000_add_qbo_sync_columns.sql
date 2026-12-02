-- CRM Phase 3 step 5b: sending booked quotes and payments to QuickBooks.
-- See docs/PAYMENTS.md. Run AFTER 20261130120000_add_qbo_connection.sql.
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- Adds columns that remember what has already been sent to QuickBooks, so
-- nothing is sent twice, and the last error if a send failed:
--   quotes:          qbo_customer_id, qbo_invoice_id, qbo_synced_at, qbo_error
--   quote_payments:  qbo_payment_id, qbo_fee_id, qbo_synced_at, qbo_error
-- Both tables keep their admin-only rules; nothing else changes. Existing
-- rows get empty values (nothing is sent until the sync is turned on, and
-- only for quotes signed on or after the start date picked in Settings).
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed)
-- ---------------------------------------------------------------------------
--   ALTER TABLE public.quotes DROP COLUMN IF EXISTS qbo_customer_id, DROP COLUMN IF EXISTS qbo_invoice_id,
--     DROP COLUMN IF EXISTS qbo_synced_at, DROP COLUMN IF EXISTS qbo_error;
--   ALTER TABLE public.quote_payments DROP COLUMN IF EXISTS qbo_payment_id, DROP COLUMN IF EXISTS qbo_fee_id,
--     DROP COLUMN IF EXISTS qbo_synced_at, DROP COLUMN IF EXISTS qbo_error;

BEGIN;

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS qbo_customer_id text CHECK (qbo_customer_id IS NULL OR qbo_customer_id ~ '^[0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS qbo_invoice_id  text CHECK (qbo_invoice_id IS NULL OR qbo_invoice_id ~ '^[0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS qbo_synced_at   timestamptz,
  ADD COLUMN IF NOT EXISTS qbo_error       text CHECK (qbo_error IS NULL OR length(qbo_error) <= 500);

ALTER TABLE public.quote_payments
  ADD COLUMN IF NOT EXISTS qbo_payment_id text CHECK (qbo_payment_id IS NULL OR qbo_payment_id ~ '^[0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS qbo_fee_id     text CHECK (qbo_fee_id IS NULL OR qbo_fee_id ~ '^[0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS qbo_synced_at  timestamptz,
  ADD COLUMN IF NOT EXISTS qbo_error      text CHECK (qbo_error IS NULL OR length(qbo_error) <= 500);

COMMIT;
