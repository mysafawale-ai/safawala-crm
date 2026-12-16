import { NextRequest, NextResponse } from "next/server"
import { supabaseServer as supabase } from "@/lib/supabase-server-simple"
import { sendMessage, sendTemplateMessage } from "@/lib/services/wati-service"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get("authorization")
  if (secret && auth !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { data: bookings, error } = await supabase.from("bookings")
    .select("id, booking_number, pending_safa_count, pending_safa_items, pending_safa_last_reminder_at, customer:customers(name, phone, whatsapp)")
    .eq("pending_safa_status", "pending")
    .lte("pending_safa_next_reminder_at", new Date().toISOString())
    .gt("pending_safa_count", 0)
    .limit(100)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  let sent = 0
  for (const booking of bookings || []) {
    const phone = booking.customer?.whatsapp || booking.customer?.phone
    if (!phone) continue
    const items = Array.isArray(booking.pending_safa_items) ? booking.pending_safa_items : []
    const details = items.length ? `\\n\\nMissing items:\\n${items.map((item: any) => `• ${typeof item === "string" ? item : `${item.name || "Safa"} — ${item.quantity || 1}`}`).join("\\n")}` : ""
    const message = `Hello ${booking.customer?.name || "Customer"},\\n\\nThis is a reminder from Safawala regarding booking #${booking.booking_number}. ${booking.pending_safa_count} Safa(s) are still pending from the return.${details}\\n\\nPlease return them at your earliest convenience. Thank you! 🙏`
    const templateResult = await sendTemplateMessage({
      phone,
      templateName: "pending_safa_reminder",
      parameters: [booking.customer?.name || "Customer", booking.booking_number, String(booking.pending_safa_count), items.map((item: any) => typeof item === "string" ? item : item.name || "Safa").join(", ")]
    })
    const result = templateResult.success ? templateResult : await sendMessage({ phone, message })
    const now = new Date()
    const next = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000)
    await supabase.from("pending_safa_reminders").insert({ booking_id: booking.id, customer_phone: phone, pending_count: booking.pending_safa_count, pending_items: booking.pending_safa_items || [], message, status: result.success ? "sent" : "failed", provider_message_id: result.messageId || null, error: result.error || null })
    if (result.success) {
      sent++
      await supabase.from("bookings").update({ pending_safa_last_reminder_at: now.toISOString(), pending_safa_next_reminder_at: next.toISOString(), updated_at: now.toISOString() }).eq("id", booking.id)
    }
  }
  return NextResponse.json({ success: true, processed: bookings?.length || 0, sent })
}
