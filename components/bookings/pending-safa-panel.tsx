"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, MessageCircle, Save } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"

type Props = { bookingId: string; initialCount?: number; initialItems?: any[] }

export function PendingSafaPanel({ bookingId, initialCount = 0, initialItems = [] }: Props) {
  const { toast } = useToast()
  const [count, setCount] = useState(initialCount)
  const [items, setItems] = useState(initialItems.map((item: any) => typeof item === "string" ? item : item.name || "").join("\n"))
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [nextReminderAt, setNextReminderAt] = useState<string | null>(null)

  useEffect(() => {
    fetch(`/api/bookings/${bookingId}/pending-safas`).then((res) => res.ok ? res.json() : null).then((json) => {
      if (!json?.pending) return
      setCount(Number(json.pending.pending_safa_count || 0))
      setItems((json.pending.pending_safa_items || []).map((item: any) => typeof item === "string" ? item : item.name || "").join("\n"))
      setNextReminderAt(json.pending.pending_safa_next_reminder_at || null)
    }).catch(() => {})
  }, [bookingId])

  const save = async () => {
    setSaving(true)
    try {
      const itemLines = items.split("\n").map((value) => value.trim()).filter(Boolean)
      const res = await fetch(`/api/bookings/${bookingId}/pending-safas`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pending_safa_count: count, pending_safa_items: itemLines }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Could not save")
      setNextReminderAt(json.pending.pending_safa_next_reminder_at)
      toast({ title: count ? "Pending safas saved" : "Pending safas cleared", description: count ? "Reminders can now be sent every 2 days." : "Automatic reminders are stopped." })
    } catch (error: any) { toast({ title: "Error", description: error.message, variant: "destructive" }) } finally { setSaving(false) }
  }

  const send = async () => {
    setSending(true)
    try {
      const res = await fetch(`/api/bookings/${bookingId}/pending-safas`, { method: "POST" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Message failed")
      setNextReminderAt(json.nextReminderAt)
      toast({ title: "Pending safa message sent", description: "The next reminder is scheduled in 2 days." })
    } catch (error: any) { toast({ title: "Error", description: error.message, variant: "destructive" }) } finally { setSending(false) }
  }

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" /><p className="font-medium">Pending Safas</p>{count > 0 && <Badge variant="destructive">{count}</Badge>}</div>
        {nextReminderAt && count > 0 && <span className="text-xs text-muted-foreground">Next reminder: {new Date(nextReminderAt).toLocaleDateString()}</span>}
      </div>
      <div className="grid gap-3 md:grid-cols-[120px_1fr]">
        <Input type="number" min={0} value={count} onChange={(e) => setCount(Math.max(0, Number(e.target.value || 0)))} placeholder="Quantity" />
        <Textarea value={items} onChange={(e) => setItems(e.target.value)} placeholder="Missing item details, one per line (optional)" rows={2} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={save} disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? "Saving…" : "Save Pending Safas"}</Button>
        <Button onClick={send} disabled={sending || count < 1}><MessageCircle className="mr-2 h-4 w-4" />{sending ? "Sending…" : "Send Pending Message"}</Button>
        {count === 0 && <span className="flex items-center text-xs text-green-700"><CheckCircle2 className="mr-1 h-4 w-4" />Reminders stopped</span>}
      </div>
    </div>
  )
}
