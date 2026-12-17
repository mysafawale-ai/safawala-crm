type AiSensyResult = { success: boolean; messageId?: string; error?: string }

function normalizePhone(phone: string) {
  const value = phone.trim().replace(/[^\\d+]/g, "")
  if (value.startsWith("+")) return value
  return value.startsWith("91") ? `+${value}` : `+91${value}`
}

export async function sendAiSensyTemplate(params: {
  phone: string
  customerName: string
  campaignName?: string
  templateParams: string[]
  mediaUrl?: string
}): Promise<AiSensyResult> {
  const apiKey = process.env.AISENSY_API_KEY
  const campaignName = params.campaignName || process.env.AISENSY_CAMPAIGN_NAME || "pending_safa_reminder"
  if (!apiKey) return { success: false, error: "AISENSY_API_KEY is not configured" }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20000)
    const response = await fetch("https://backend.aisensy.com/campaign/t1/api/v2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        apiKey,
        campaignName,
        destination: normalizePhone(params.phone),
        userName: params.customerName || "Customer",
        source: "Safawala CRM",
        templateParams: params.templateParams,
        media: params.mediaUrl ? { url: params.mediaUrl, filename: "invoice.pdf" } : {},
        tags: ["pending-safa"],
        attributes: {},
      }),
    })
    clearTimeout(timeout)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) return { success: false, error: data.message || data.error || `AiSensy returned HTTP ${response.status}` }
    return { success: true, messageId: data.messageId || data.id || data.data?.messageId }
  } catch (error: any) {
    return { success: false, error: error?.name === "AbortError" ? "AiSensy request timed out" : error?.message || "AiSensy request failed" }
  }
}
