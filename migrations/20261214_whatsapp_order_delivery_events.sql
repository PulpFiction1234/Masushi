-- Additive diagnostics only. This does not change existing orders or messages.
BEGIN;

CREATE TABLE public.whatsapp_order_delivery_events (
  event_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  wa_id TEXT,
  status TEXT NOT NULL,
  provider_timestamp BIGINT,
  http_status INTEGER,
  error_codes INTEGER[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_order_delivery_events_order_idx
  ON public.whatsapp_order_delivery_events (order_id, created_at DESC);

ALTER TABLE public.whatsapp_order_delivery_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_order_delivery_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.whatsapp_order_delivery_events TO service_role;

COMMIT;
