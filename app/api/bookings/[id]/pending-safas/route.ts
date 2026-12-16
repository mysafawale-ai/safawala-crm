import { NextRequest, NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-middleware"
import { supabaseServer as supabase } from "@/lib/supabase-server-simple"
import { sendMessage, sendTemplateMessage } from "@/lib/services/wati-service"

export const dynamic = "force-dynamic"

function messageFor(booking: any) {
  const items = Array.isArray(booking.pending_safa_items) ? booking.pending_safa_items : []
  const itemText = items.length
    ? `\\n\\nMissing items:\\n${items.map((item: any) => `• ${typeof item === "string" ? item : `${item.name || "Safa"} — ${item.quantity || 1}`}`).join("\\n")}`
    : ""
  return `Hello ${booking.customer?.name || "Customer"},\\n\\nThis is a gentle reminder from Safawala regarding booking #${booking.booking_number}. We have received ${Math.max(0, Number(booking.pending_safa_count || 0))} Safas fewer than were issued.${itemText}\\n\\nPlease return the pending Safas at your earliest convenience. Thank you! 🙏`
}

async function auth(request: NextRequest) {
  const result = await requireAuth(request, "staff")
  return result.success ? null : NextResponse.json(result.response, { status: 401 })
}

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const denied = await auth(request)
  if (denied) return denied
  const { data, error } = await supabase.from("bookings")
    .select("id, booking_number, pending_safa_count, pending_safa_items, pending_safa_status, pending_safa_last_reminder_at, pending_safa_next_reminder_at")
    .eq("id", params.id).single()
  if (error) return NextResponse.json({ error: error.message }, { status: 404 })
  return NextResponse.json({ pending: data })
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const denied = await auth(request)
  if (denied) return denied
  const body = await request.json()
  const count = Math.max(0, Number(body.pending_safa_count || 0))
  const status = count === 0 ? "resolved" : "pending"
  const { data, error } = await supabase.from("bookings").update({
    pending_safa_count: count,
    pending_safa_items: Array.isArray(body.pending_safa_items) ? body.pending_safa_items : [],
    pending_safa_status: status,
    pending_safa_next_reminder_at: count > 0 ? (body.pending_safa_next_reminder_at || new Date().toISOString()) : null,
    updated_at: new Date().toISOString(),
  }).eq("id", params.id).select("pending_safa_count, pending_safa_items, pending_safa_status, pending_safa_next_reminder_at").single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true, pending: data })
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const denied = await auth(request)
  if (denied) return denied
  const { data: booking, error } = await supabase.from("bookings")
    .select("id, booking_number, pending_safa_count, pending_safa_items, customer:customers(name, phone, whatsapp)")
    .eq("id", params.id).single()
  if (error || !booking) return NextResponse.json({ error: "Booking not found" }, { status: 404 })
  if (Number(booking.pending_safa_count || 0) < 1) return NextResponse.json({ error: "No pending safas on this booking" }, { status: 400 })
  const phone = booking.customer?.whatsapp || booking.customer?.phone
  if (!phone) return NextResponse.json({ error: "Customer has no phone number" }, { status: 400 })
  const message = messageFor(booking)
  const items = Array.isArray(booking.pending_safa_items) ? booking.pending_safa_items : []
  const templateResult = await sendTemplateMessage({
    phone,
    templateName: "pending_safa_reminder",
    parameters: [booking.customer?.name || "Customer", booking.booking_number, String(booking.pending_safa_count), items.map((item: any) => typeof item === "string" ? item : item.name || "Safa").join(", ")]
  })
  const result = templateResult.success ? templateResult : await sendMessage({ phone, message })
  const now = new Date()
  const next = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000)
  await supabase.from("pending_safa_reminders").insert({
    booking_id: booking.id, customer_phone: phone, pending_count: booking.pending_safa_count,
    pending_items: booking.pending_safa_items || [], message, status: result.success ? "sent" : "failed",
    provider_message_id: result.messageId || null, error: result.error || null,
  })
  if (!result.success) return NextResponse.json({ error: result.error || "Message failed" }, { status: 502 })
  await supabase.from("bookings").update({
    pending_safa_status: "pending", pending_safa_last_reminder_at: now.toISOString(),
    pending_safa_next_reminder_at: next.toISOString(), updated_at: now.toISOString(),
  }).eq("id", booking.id)
  return NextResponse.json({ success: true, nextReminderAt: next.toISOString() })
}
