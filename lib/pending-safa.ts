export const PENDING_SAFA_CAMPAIGN = "pending_safa_reminder"

const bookingSources = {
  bookings: { table: "bookings", number: "booking_number" },
  product_orders: { table: "product_orders", number: "order_number" },
  package_bookings: { table: "package_bookings", number: "package_number" },
  direct_sales: { table: "direct_sales_orders", number: "sale_number" },
  direct_sales_orders: { table: "direct_sales_orders", number: "sale_number" },
} as const

export function pendingSafaSource(source: string | null) {
  const key = source || "bookings"
  return Object.prototype.hasOwnProperty.call(bookingSources, key)
    ? bookingSources[key as keyof typeof bookingSources]
    : undefined
}

export function normalizeIndianWhatsApp(phone: unknown): string | null {
  if (typeof phone !== "string") return null
  const trimmed = phone.trim()
  if (!/^[+\d\s().-]+$/.test(trimmed)) return null
  let digits = trimmed.replace(/\D/g, "")
  if (digits.length === 14 && digits.startsWith("0091")) digits = digits.slice(4)
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2)
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1)
  else if (trimmed.startsWith("+") || digits.startsWith("00")) return null
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null
}

export function pendingSafaRecipient(customer: { whatsapp?: string | null; phone?: string | null }) {
  return normalizeIndianWhatsApp(customer.whatsapp) || normalizeIndianWhatsApp(customer.phone)
}

export type PendingSafaFields = {
  pending_safa_count: number
  pending_safa_items: string[]
  pending_safa_status: string
  pending_safa_last_reminder_at: string | null
  pending_safa_next_reminder_at: string | null
}

export function pendingSafaFields(row: Partial<PendingSafaFields>): PendingSafaFields {
  return {
    pending_safa_count: row.pending_safa_count ?? 0,
    pending_safa_items: Array.isArray(row.pending_safa_items) ? row.pending_safa_items.filter((item) => typeof item === "string") : [],
    pending_safa_status: row.pending_safa_status ?? "clear",
    pending_safa_last_reminder_at: row.pending_safa_last_reminder_at ?? null,
    pending_safa_next_reminder_at: row.pending_safa_next_reminder_at ?? null,
  }
}

export function validatePendingSafaInput(body: unknown) {
  if (!body || typeof body !== "object") return null
  const { count, items } = body as { count?: unknown; items?: unknown }
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 2147483647 ||
      !Array.isArray(items) || items.length > 100 || !items.every((item) => typeof item === "string" && item.length <= 500)) {
    return null
  }
  const details = items.map((item: string) => item.trim()).filter(Boolean)
  // A single WhatsApp template parameter must remain within a reasonable text size.
  if (details.join(", ").length > 1000) return null
  return { count, items: count === 0 ? [] : details }
}

export function pendingSafaTemplateParams(name: string, number: string, fields: PendingSafaFields) {
  return [name || "Customer", number, String(fields.pending_safa_count), fields.pending_safa_items.join(", ").replace(/\s+/g, " ") || "No item details provided"]
}
