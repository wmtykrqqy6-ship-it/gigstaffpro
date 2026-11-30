-- CRM Phase 3 step 5: QuickBooks Online connection. See docs/PAYMENTS.md.
--
-- ---------------------------------------------------------------------------
-- What this does
-- ---------------------------------------------------------------------------
-- public.qbo_connection holds the one QuickBooks connection: which company
-- (realm_id) and the sign-in tokens Intuit gives back, ENCRYPTED by the
-- server (it never stores them in plain text). One row at most (id = 1).
--
-- Row Level Security is on with NO policies, and anon / signed-in users have
-- no access at all, so only the server (service key) can read or write it.
-- The app asks the server for the connection status instead.
--
-- ---------------------------------------------------------------------------
-- Undo (only if needed; QuickBooks then has to be connected again)
-- ---------------------------------------------------------------------------
--   DROP TABLE IF EXISTS public.qbo_connection;

BEGIN;

CREATE TABLE IF NOT EXISTS public.qbo_connection (
  id                  smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  realm_id            text NOT NULL CHECK (realm_id ~ '^[0-9]{1,30}$'),
  sandbox             boolean NOT NULL DEFAULT false,
  access_token_enc    text NOT NULL CHECK (length(access_token_enc) <= 8000),
  refresh_token_enc   text NOT NULL CHECK (length(refresh_token_enc) <= 8000),
  access_expires_at   timestamptz NOT NULL,
  refresh_expires_at  timestamptz,
  connected_by        uuid,
  connected_at        timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.qbo_connection ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.qbo_connection FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.qbo_connection TO service_role;

COMMIT;
