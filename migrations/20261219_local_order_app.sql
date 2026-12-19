BEGIN;

ALTER TABLE public.orders
  ADD COLUMN local_notification_data JSONB;

CREATE TABLE public.local_order_receipts (
  order_id BIGINT PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  entered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE public.local_order_devices (
  device_token TEXT PRIMARY KEY CHECK (length(device_token) BETWEEN 20 AND 4096),
  admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.local_order_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.local_order_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.local_order_receipts, public.local_order_devices
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.local_order_receipts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.local_order_devices TO service_role;

COMMIT;
