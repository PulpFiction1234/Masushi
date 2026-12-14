-- Apply before deploying the admin order alerts. Existing orders are unchanged.
BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS admin_order_details jsonb,
  ADD COLUMN IF NOT EXISTS admin_seen_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_orders_admin_pending
  ON public.orders (created_at DESC)
  WHERE admin_order_details IS NOT NULL AND admin_seen_at IS NULL;

CREATE OR REPLACE FUNCTION public.guard_order_admin_alert_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     OR auth.role() IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' AND NEW.admin_seen_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot acknowledge an order as a client'
        USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (
      NEW.admin_seen_at IS DISTINCT FROM OLD.admin_seen_at OR
      NEW.admin_order_details IS DISTINCT FROM OLD.admin_order_details
    ) THEN
      RAISE EXCEPTION 'Cannot change administrator order alerts as a client'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_order_admin_alert_fields() FROM PUBLIC;
DROP TRIGGER IF EXISTS zz_guard_order_admin_alert_fields ON public.orders;
CREATE TRIGGER zz_guard_order_admin_alert_fields
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_admin_alert_fields();

COMMIT;
