"use client"

import { useEffect, useRef, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { pendingSafaFields, type PendingSafaFields } from "@/lib/pending-safa"

type Reminder = {
  id: string
  pending_safa_count: number
  status: "submitted" | "failed" | "submitting"
  created_at: string
  error_message?: string | null
}

const formatDate = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })

export function PendingSafaPanel({ bookingId, source, onSaved }: {
  bookingId: string
  source?: string
  onSaved?: (count: number) => void
}) {
  const { toast } = useToast()
  const endpoint = `/api/bookings/${encodeURIComponent(bookingId)}/pending-safas?source=${encodeURIComponent(source || "bookings")}`
  const [saved, setSaved] = useState<PendingSafaFields | null>(null)
  const [count, setCount] = useState("0")
  const [details, setDetails] = useState("")
  const [history, setHistory] = useState<Reminder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState<"save" | "send" | null>(null)
  const inFlight = useRef(false)
  const validCount = count.trim() !== "" && Number.isInteger(Number(count)) && Number(count) >= 0 && Number(count) <= 2147483647
  const items = details.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const dirty = !!saved && (Number(count) !== saved.pending_safa_count || JSON.stringify(items) !== JSON.stringify(saved.pending_safa_items))

  async function request(method: "GET" | "PATCH" | "POST", body?: unknown) {
    const response = await fetch(endpoint, {
      method, cache: "no-store", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Pending Safa request failed.")
    return result
  }

  useEffect(() => {
    let active = true
    setLoading(true)
    request("GET").then((result) => {
      if (!active) return
      const fields = pendingSafaFields(result)
      setSaved(fields)
      setCount(String(fields.pending_safa_count))
      setDetails(fields.pending_safa_items.join("\n"))
      setHistory(result.history || [])
      setError("")
    }).catch((err: Error) => {
      if (active) setError(err.message)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [endpoint])

  async function save() {
    if (inFlight.current || !validCount) return
    inFlight.current = true
    setBusy("save")
    try {
      const result = pendingSafaFields(await request("PATCH", { count: Number(count), items }))
      setSaved(result)
      setCount(String(result.pending_safa_count))
      setDetails(result.pending_safa_items.join("\n"))
      onSaved?.(result.pending_safa_count)
      toast({ title: "Pending Safas saved", description: `${result.pending_safa_count} Safas pending.` })
    } catch (err) {
      toast({ title: "Save failed", description: err instanceof Error ? err.message : "Unable to save pending Safas.", variant: "destructive" })
    } finally {
      setBusy(null)
      inFlight.current = false
    }
  }

  async function send() {
    if (inFlight.current || dirty || !saved || saved.pending_safa_count <= 0) return
    inFlight.current = true
    setBusy("send")
    try {
      const result = await request("POST", { requestId: crypto.randomUUID() })
      toast({ title: "Reminder submitted", description: result.message })
    } catch (err) {
      toast({ title: "Reminder could not be confirmed", description: err instanceof Error ? err.message : "Check send history before retrying.", variant: "destructive" })
    } finally {
      try {
        const result = await request("GET")
        const fields = pendingSafaFields(result)
        setSaved(fields)
        setCount(String(fields.pending_safa_count))
        setDetails(fields.pending_safa_items.join("\n"))
        setHistory(result.history || [])
        onSaved?.(fields.pending_safa_count)
      } catch {
        toast({ title: "History unavailable", description: "Reopen this booking and check the send history before retrying.", variant: "destructive" })
      }
      setBusy(null)
      inFlight.current = false
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle className="text-base">Pending Safas</CardTitle>
        {saved && <Badge variant={saved.pending_safa_count > 0 ? "destructive" : "secondary"}>{saved.pending_safa_count} pending</Badge>}
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? <p className="text-sm text-muted-foreground">Loading pending Safas…</p> : error ? (
          <p role="alert" className="text-sm text-red-600">{error}</p>
        ) : saved && (
          <>
            <div className="grid gap-4 sm:grid-cols-[minmax(120px,1fr)_2fr]">
              <label className="space-y-2 text-sm font-medium">
                Number of missing Safas
                <Input className="mt-2" type="number" min={0} step={1} value={count} onChange={(event) => setCount(event.target.value)} disabled={!!busy} />
              </label>
              <label className="space-y-2 text-sm font-medium">
                Missing item details (optional)
                <Textarea className="mt-2" value={details} maxLength={1000} rows={3} placeholder="Enter one item per line" onChange={(event) => setDetails(event.target.value)} disabled={!!busy} />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" type="button" disabled={!validCount || !dirty || !!busy} onClick={save}>
                {busy === "save" ? "Saving…" : "Save pending Safas"}
              </Button>
              <Button type="button" disabled={!validCount || dirty || saved.pending_safa_count === 0 || !!busy} onClick={send}>
                {busy === "send" ? "Submitting…" : "Send Pending Message"}
              </Button>
            </div>
            {dirty && <p className="text-xs text-muted-foreground">Save changes before sending a reminder.</p>}
            {saved.pending_safa_last_reminder_at && <p className="text-sm text-muted-foreground">Last submitted {formatDate(saved.pending_safa_last_reminder_at)}</p>}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Reminder history</h3>
              {history.length === 0 && <p className="text-sm text-muted-foreground">No reminders recorded.</p>}
              {history.map((entry) => (
                <div key={entry.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{formatDate(entry.created_at)} · {entry.pending_safa_count} pending</span>
                    <Badge variant={entry.status === "failed" ? "destructive" : "secondary"}>
                      {entry.status === "submitted" ? "Submitted to AiSensy" : entry.status === "failed" ? "Failed / unconfirmed" : "Outcome unconfirmed"}
                    </Badge>
                  </div>
                  {entry.error_message && <p className="mt-1 break-words text-red-600">{entry.error_message}</p>}
                </div>
              ))}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
