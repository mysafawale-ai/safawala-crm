const assert = require("node:assert/strict")
const fs = require("node:fs")
const vm = require("node:vm")
const ts = require("typescript")

function compile(path, imports = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, URL, process: { env: {} }, console: { error() {} },
    require(name) {
      assert.ok(Object.prototype.hasOwnProperty.call(imports, name), name)
      return imports[name]
    },
  })
  return exports
}
const helpers = compile("lib/pending-safa.ts")
const areas = compile("lib/notification-areas.ts")
const { normalizeIndianWhatsApp, pendingSafaRecipient, validatePendingSafaInput, pendingSafaTemplateParams } = helpers
for (const phone of ["9876543210", "+91 98765 43210", "919876543210", "09876543210", "0091-98765-43210"]) {
  assert.equal(normalizeIndianWhatsApp(phone), "+919876543210")
}
assert.equal(normalizeIndianWhatsApp("+1 9876543210"), null)
assert.equal(normalizeIndianWhatsApp("9876abc543210"), null)
assert.equal(pendingSafaRecipient({ whatsapp: "bad", phone: "9876543210" }), "+919876543210")
assert.equal(pendingSafaRecipient({ whatsapp: "9876543210", phone: "9123456789" }), "+919876543210")
assert.equal(validatePendingSafaInput({ count: -1, items: [] }), null)
assert.equal(validatePendingSafaInput({ count: 1.5, items: [] }), null)
assert.equal(JSON.stringify(validatePendingSafaInput({ count: 0, items: ["red"] })), '{"count":0,"items":[]}')
assert.equal(JSON.stringify(pendingSafaTemplateParams("Sample", "SW-1", { pending_safa_count: 5, pending_safa_items: ["Red safa", "Blue safa"] })), '["Sample","SW-1","5","Red safa, Blue safa"]')
const base = { id: "1", type: "booking_created", action_url: "/bookings/1?tab=detail", is_read: false, is_archived: false }
const grouped = areas.groupUnreadNotifications([
  ...Array.from({ length: 101 }, (_, i) => ({ ...base, id: String(i) })),
  { ...base, action_url: "/packages", type: "booking_created" },
  { ...base, action_url: null, type: "lead_created" },
  { ...base, action_url: null, type: "customer_updated" },
  { ...base, action_url: null, type: "inventory_low_stock" },
  { ...base, is_read: true }, { ...base, is_archived: true },
  { ...base, is_read: null }, { ...base, is_archived: null },
])
assert.equal(JSON.stringify(grouped), '{"/bookings":101,"/sets":1,"/leads":1,"/customers":1,"/inventory":1}')

const id = "00000000-0000-0000-0000-000000000001"
const requestId = "00000000-0000-0000-0000-000000000002"
let booking = { id, franchise_id: "f1", order_number: "SW-1", customer: { name: "Sample", whatsapp: "9876543210", phone: "9123456789" }, pending_safa_count: 5, pending_safa_items: ["Red"] }
let authorized = true
let providerResult = { success: true, messageId: "mock-id" }
let sends = []
let history = new Map()
function from(table) {
  let operation = "select"
  let changes
  let filters = {}
  const query = {
    select() { return query },
    eq(key, value) { filters[key] = value; return query },
    or() { return query },
    update(value) { operation = "update"; changes = value; return query },
    insert(value) { operation = "insert"; changes = value; return query },
    maybeSingle() { return Promise.resolve({ data: filters.franchise_id === booking.franchise_id ? booking : null }) },
    then(resolve) {
      if (table === "pending_safa_reminders" && operation === "insert") {
        if (history.has(changes.id)) return resolve({ error: { code: "23505" } })
        history.set(changes.id, changes)
      } else if (table === "pending_safa_reminders" && operation === "update") {
        history.set(filters.id, { ...history.get(filters.id), ...changes })
      } else if (table === "product_orders" && operation === "update") {
        booking = { ...booking, ...changes }
      } else throw Error("Unexpected query")
      return resolve({ error: null })
    },
  }
  return query
}
const route = compile("app/api/bookings/[id]/pending-safas/route.ts", {
  "next/server": { NextResponse: { json(data, init = {}) { return { data, status: init.status || 200 } } } },
  "@/lib/auth-middleware": { authenticateRequest: async () => authorized
    ? { authorized: true, user: { id: "staff", franchise_id: "f1" } }
    : { authorized: false, statusCode: 403 } },
  "@/lib/supabase/server": { createClient: () => ({ from }) },
  "@/lib/services/aisensy-service": { sendAiSensyTemplate: async (args) => { sends.push(args); return providerResult } },
  "@/lib/pending-safa": helpers,
})
const request = (requestId) => ({ nextUrl: new URL("https://crm.invalid/api/bookings/1/pending-safas?source=product_orders"), json: async () => ({ requestId }) })
;(async () => {
  authorized = false
  assert.equal((await route.POST(request(requestId), { params: { id } })).status, 403)
  authorized = true
  booking.pending_safa_count = 0
  assert.equal((await route.POST(request(requestId), { params: { id } })).status, 400)
  assert.equal(sends.length, 0)
  booking.pending_safa_count = 5
  assert.equal((await route.POST(request(requestId), { params: { id } })).status, 200)
  assert.equal(sends.length, 1)
  assert.equal(sends[0].campaignName, "pending_safa_reminder")
  assert.equal(sends[0].phone, "+919876543210")
  assert.equal(JSON.stringify(sends[0].templateParams), '["Sample","SW-1","5","Red"]')
  assert.equal(history.get(requestId).status, "submitted")
  assert.equal(history.get(requestId).provider_message_id, "mock-id")
  assert.ok(booking.pending_safa_last_reminder_at)
  assert.equal((await route.POST(request(requestId), { params: { id } })).status, 409)
  assert.equal(sends.length, 1)
  const failedId = "00000000-0000-0000-0000-000000000003"
  providerResult = { success: false, error: "Mock provider rejection" }
  assert.equal((await route.POST(request(failedId), { params: { id } })).status, 502)
  assert.equal(history.get(failedId).status, "failed")
  assert.equal(history.get(failedId).error_message, "Mock provider rejection")
  console.log("PASS: unread grouping, 99+ threshold, phone normalization, valid template parameters, authorization, zero-count prevention, deduplicated submissions, and failed-send history.")
})().catch((err) => { console.error(err); process.exitCode = 1 })
