-- Additive diagnostics; does not change existing orders or messages.
BEGIN;

CREATE TABLE public.whatsapp_account_events (
  event_key TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  event TEXT NOT NULL,
  provider_timestamp BIGINT NOT NULL,
  violation_type TEXT,
  ban_state TEXT,
  ban_date TEXT,
  restrictions JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_account_events_created_idx
  ON public.whatsapp_account_events (created_at DESC);

ALTER TABLE public.whatsapp_account_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_account_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.whatsapp_account_events TO service_role;

COMMIT;
