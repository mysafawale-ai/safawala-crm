-- The unified Bookings page uses these existing booking sources. No invoice
-- columns, booking amounts, inventory records, or automatic reminders are changed.
BEGIN;

DO $$
DECLARE
  booking_table text;
BEGIN
  FOREACH booking_table IN ARRAY ARRAY['bookings', 'product_orders', 'package_bookings', 'direct_sales_orders']
  LOOP
    IF to_regclass(format('public.%I', booking_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I
      ADD COLUMN IF NOT EXISTS pending_safa_count integer DEFAULT 0 CHECK (pending_safa_count >= 0),
      ADD COLUMN IF NOT EXISTS pending_safa_items jsonb DEFAULT ''[]''::jsonb CHECK (jsonb_typeof(pending_safa_items) = ''array''),
      ADD COLUMN IF NOT EXISTS pending_safa_status text DEFAULT ''clear'',
      ADD COLUMN IF NOT EXISTS pending_safa_last_reminder_at timestamptz,
      ADD COLUMN IF NOT EXISTS pending_safa_next_reminder_at timestamptz', booking_table);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (franchise_id, pending_safa_count) WHERE pending_safa_count > 0',
      booking_table || '_pending_safa_idx', booking_table);
  END LOOP;
END $$;

-- Keep a snapshot of each manual send attempt, even if booking details change.
-- Booking IDs are UUIDs across the source tables; booking_source identifies the parent.
CREATE TABLE IF NOT EXISTS public.pending_safa_reminders (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL,
  booking_source text NOT NULL CHECK (booking_source IN ('bookings', 'product_orders', 'package_bookings', 'direct_sales_orders')),
  franchise_id uuid NOT NULL REFERENCES public.franchises(id),
  sent_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  booking_number text NOT NULL,
  customer_name text NOT NULL,
  recipient text NOT NULL,
  pending_safa_count integer NOT NULL CHECK (pending_safa_count > 0),
  pending_safa_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pending_safa_items) = 'array'),
  campaign_name text NOT NULL DEFAULT 'pending_safa_reminder',
  status text NOT NULL DEFAULT 'submitting' CHECK (status IN ('submitting', 'submitted', 'failed')),
  provider_message_id text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS pending_safa_reminders_booking_idx
  ON public.pending_safa_reminders (booking_source, booking_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pending_safa_reminders_franchise_idx
  ON public.pending_safa_reminders (franchise_id, created_at DESC);

ALTER TABLE public.pending_safa_reminders ENABLE ROW LEVEL SECURITY;
-- History writes are performed by the server after role/permission and franchise checks.
REVOKE ALL ON public.pending_safa_reminders FROM anon, authenticated;
GRANT SELECT ON public.pending_safa_reminders TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pending_safa_reminders TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'pending_safa_reminders' AND policyname = 'pending_safa_reminders_bookings_read'
  ) THEN
    CREATE POLICY pending_safa_reminders_bookings_read ON public.pending_safa_reminders
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.users u
          WHERE (u.id = auth.uid() OR lower(u.email) = lower(auth.jwt()->>'email'))
            AND u.is_active = true
            AND (u.role::text = 'super_admin' OR (
              u.franchise_id = pending_safa_reminders.franchise_id
              AND (u.role::text = 'franchise_admin' OR u.permissions->>'bookings' = 'true')
            ))
        )
      );
  END IF;
END $$;

COMMIT;
