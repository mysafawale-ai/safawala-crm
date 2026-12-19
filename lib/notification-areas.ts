export type NotificationAreaRecord = {
  id: string
  type: string
  action_url?: string | null
  entity_type?: string | null
  is_read: boolean
  is_archived: boolean
}

const areas: Record<string, string> = {
  dashboard: "/dashboard", bookings: "/bookings", booking: "/bookings",
  quotes: "/quotes", quote: "/quotes", customers: "/customers", customer: "/customers",
  leads: "/leads", lead: "/leads", inventory: "/inventory", stock: "/inventory",
  product: "/inventory", products: "/inventory",
  packages: "/sets", package: "/sets", sets: "/sets", collections: "/sets", collection: "/sets",
  vendors: "/vendors", vendor: "/vendors", tasks: "/tasks", task: "/tasks",
  tickets: "/tasks", ticket: "/tasks", "work-orders": "/tasks", work_order: "/tasks",
  hr: "/hr", travels: "/travels", travel: "/travels",
  "create-invoice": "/create-invoice", challans: "/challans", challan: "/challans",
  vouchers: "/vouchers", voucher: "/vouchers", laundry: "/laundry", expenses: "/expenses",
  expense: "/expenses", deliveries: "/deliveries", delivery: "/deliveries", returns: "/deliveries",
  return: "/deliveries", modifications: "/modifications", modification: "/modifications",
  "product-archive": "/product-archive", payroll: "/payroll", attendance: "/attendance",
  reports: "/reports", report: "/reports", franchises: "/franchises", franchise: "/franchises",
  staff: "/staff", integrations: "/integrations", settings: "/settings",
  payments: "/bookings", payment: "/bookings", direct_sale: "/bookings", invoice: "/bookings",
}

export function notificationArea(notification: NotificationAreaRecord): string | undefined {
  if (notification.action_url) {
    try {
      const path = new URL(notification.action_url, "https://crm.invalid").pathname.toLowerCase()
      const area = areas[path.split("/")[1]]
      if (area) return area
    } catch {
      // Older records can contain an invalid action URL; use their entity/type.
    }
  }
  for (const value of [notification.entity_type, notification.type]) {
    const key = value?.toLowerCase()
    if (!key) continue
    if (areas[key]) return areas[key]
    const prefix = Object.keys(areas).sort((a, b) => b.length - a.length)
      .find((area) => key.startsWith(`${area}_`))
    if (prefix) return areas[prefix]
  }
  return undefined
}

export function groupUnreadNotifications(notifications: NotificationAreaRecord[]) {
  const counts: Record<string, number> = {}
  for (const notification of notifications) {
    if (notification.is_read !== false || notification.is_archived !== false) continue
    const area = notificationArea(notification)
    if (area) counts[area] = (counts[area] ?? 0) + 1
  }
  return counts
}
