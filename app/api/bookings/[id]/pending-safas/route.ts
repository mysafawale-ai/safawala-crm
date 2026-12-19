import { NextRequest, NextResponse } from "next/server"
import { authenticateRequest } from "@/lib/auth-middleware"
import { createClient } from "@/lib/supabase/server"
import { sendAiSensyTemplate } from "@/lib/services/aisensy-service"
import {
  PENDING_SAFA_CAMPAIGN, pendingSafaFields, pendingSafaRecipient,
  pendingSafaSource, pendingSafaTemplateParams, validatePendingSafaInput,
} from "@/lib/pending-safa"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

type Context = { params: { id: string } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fields = "pending_safa_count,pending_safa_items,pending_safa_status,pending_safa_last_reminder_at,pending_safa_next_reminder_at"

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status })
}

async function bookingContext(request: NextRequest, id: string, write: boolean) {
  const auth = await authenticateRequest(request, { minRole: write ? "staff" : "readonly", requirePermission: "bookings" })
  if (!auth.authorized || !auth.user) return { response: failure(auth.error?.message || "Unauthorized", auth.statusCode || 401) }
  const source = pendingSafaSource(request.nextUrl.searchParams.get("source"))
  if (!source || !UUID.test(id)) return { response: failure("Invalid booking reference.", 400) }

  const supabase = createClient()
  let query = supabase.from(source.table)
    .select(`id,franchise_id,customer_id,${source.number},${fields},customer:customers(name,whatsapp,phone)`)
    .eq("id", id)
  if (!auth.user.is_super_admin) {
    if (!auth.user.franchise_id) return { response: failure("Forbidden", 403) }
    query = query.eq("franchise_id", auth.user.franchise_id)
  }
  const { data, error } = await query.maybeSingle()
  if (error) {
    console.error("[pending-safa] booking lookup failed", error.code)
    return { response: failure("Could not read pending Safas. Check database setup.", 503) }
  }
  if (!data || !data.franchise_id) return { response: failure("Booking not found.", 404) }
  return { supabase, booking: data, source, user: auth.user }
}

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const ctx = await bookingContext(request, params.id, false)
    if (ctx.response) return ctx.response
    const { supabase, booking, source } = ctx
    const { data, error } = await supabase.from("pending_safa_reminders")
      .select("id,pending_safa_count,pending_safa_items,status,created_at,completed_at,provider_message_id,error_message")
      .eq("booking_id", booking.id).eq("booking_source", source.table).eq("franchise_id", booking.franchise_id)
      .order("created_at", { ascending: false }).limit(20)
    if (error) return failure("Could not load pending Safa history.", 503)
    return NextResponse.json({ ...pendingSafaFields(booking), history: data || [] })
  } catch {
    return failure("Could not load pending Safas.", 500)
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const ctx = await bookingContext(request, params.id, true)
    if (ctx.response) return ctx.response
    const input = validatePendingSafaInput(await request.json().catch(() => null))
    if (!input) return failure("Enter a non-negative whole number and up to 1,000 characters of item details.", 400)
    const { supabase, booking, source } = ctx
    const { data, error } = await supabase.from(source.table).update({
      pending_safa_count: input.count,
      pending_safa_items: input.items,
      pending_safa_status: input.count > 0 ? "pending" : "clear",
    }).eq("id", booking.id).eq("franchise_id", booking.franchise_id).select(fields).single()
    if (error || !data) return failure("Could not save pending Safas.", 500)
    return NextResponse.json(pendingSafaFields(data))
  } catch {
    return failure("Could not save pending Safas.", 500)
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const ctx = await bookingContext(request, params.id, true)
    if (ctx.response) return ctx.response
    const { supabase, booking, source, user } = ctx
    const body = await request.json().catch(() => null)
    if (!body || typeof body.requestId !== "string" || !UUID.test(body.requestId)) {
      return failure("Invalid send request.", 400)
    }

    const snapshot = pendingSafaFields(booking)
    if (snapshot.pending_safa_count <= 0) return failure("No pending Safas to remind the customer about.", 400)
    const customer = Array.isArray(booking.customer) ? booking.customer[0] : booking.customer
    const recipient = customer && pendingSafaRecipient(customer)
    if (!recipient) return failure("The customer has no valid Indian WhatsApp or phone number.", 400)
    const bookingNumber = String(booking[source.number as keyof typeof booking] || "")
    if (!bookingNumber) return failure("The booking reference is missing.", 400)
    const customerName = customer.name || "Customer"

    // Reserve a history row before contacting AiSensy. Replaying the same request
    // must never send a second message, including after a timeout.
    const { error: historyError } = await supabase.from("pending_safa_reminders").insert({
      id: body.requestId, booking_id: booking.id, booking_source: source.table,
      franchise_id: booking.franchise_id, sent_by: user.id, booking_number: bookingNumber,
      customer_name: customerName, recipient, pending_safa_count: snapshot.pending_safa_count,
      pending_safa_items: snapshot.pending_safa_items, campaign_name: PENDING_SAFA_CAMPAIGN, status: "submitting",
    })
    if (historyError?.code === "23505") return failure("This send request was already recorded. Check the history before trying again.", 409)
    if (historyError) return failure("Could not record the reminder. No message was submitted.", 503)

    const result = await sendAiSensyTemplate({
      phone: recipient, customerName, campaignName: PENDING_SAFA_CAMPAIGN,
      templateParams: pendingSafaTemplateParams(customerName, bookingNumber, snapshot),
    })
    const finishedAt = new Date().toISOString()
    const providerError = typeof result.error === "string" ? result.error : "AiSensy request failed"
    const apiKey = process.env.AISENSY_API_KEY
    const safeError = (apiKey ? providerError.split(apiKey).join("[redacted]") : providerError).slice(0, 1000)
    const { error: updateError } = await supabase.from("pending_safa_reminders").update({
      status: result.success ? "submitted" : "failed",
      provider_message_id: result.messageId || null,
      error_message: result.success ? null : safeError,
      completed_at: finishedAt,
    }).eq("id", body.requestId).eq("booking_id", booking.id).eq("franchise_id", booking.franchise_id)
    if (updateError) return failure("Reminder outcome could not be recorded. Check AiSensy and history before trying again.", 502)
    if (!result.success) return failure(safeError, 502)

    // This timestamp records a provider submission, not a delivery acknowledgement.
    const { error: timestampError } = await supabase.from(source.table)
      .update({ pending_safa_last_reminder_at: finishedAt })
      .eq("id", booking.id).eq("franchise_id", booking.franchise_id)
      .or(`pending_safa_last_reminder_at.is.null,pending_safa_last_reminder_at.lt.${finishedAt}`)
    return NextResponse.json({
      success: true, message: timestampError ? "Reminder submitted to AiSensy. History saved, but the booking timestamp could not be updated." : "Pending Safa reminder submitted to AiSensy.",
      messageId: result.messageId, submittedAt: finishedAt,
    })
  } catch {
    return failure("Reminder could not be confirmed. Check the send history before retrying.", 500)
  }
}
