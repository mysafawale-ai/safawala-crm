-- Track missing rental safas and recurring customer reminders.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS pending_safa_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_safa_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS pending_safa_status text NOT NULL DEFAULT 'clear'
    CHECK (pending_safa_status IN ('clear', 'pending', 'resolved')),
  ADD COLUMN IF NOT EXISTS pending_safa_last_reminder_at timestamptz,
  ADD COLUMN IF NOT EXISTS pending_safa_next_reminder_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_bookings_pending_safa_reminders
  ON public.bookings (pending_safa_status, pending_safa_next_reminder_at)
  WHERE pending_safa_status = 'pending';

CREATE TABLE IF NOT EXISTS public.pending_safa_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  customer_phone text NOT NULL,
  pending_count integer NOT NULL,
  pending_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
  provider_message_id text,
  error text,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pending_safa_reminders_booking
  ON public.pending_safa_reminders (booking_id, sent_at DESC);
