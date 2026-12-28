import type { FunctionContext } from "../../_types"
import {
  firstDayOfMonth,
  jsonResponse,
  loadMemberFeeSettings,
  type MemberFeeSettings,
  readJson,
  squareRequest,
  supabaseRequest,
  type MemberFeeEnv,
} from "../../_memberFee"
import {
  RequestBodyTooLargeError,
  readRequestTextWithLimit,
} from "../../_requestBody"

type Money = {
  amount?: number
  currency?: string
}

type SquareSubscription = {
  phases?: Array<{ order_template_id?: string }>
  id?: string
  customer_id?: string
  plan_variation_id?: string
  start_date?: string
  status?: string
}

type SquareInvoicePaymentRequest = {
  due_date?: string
  computed_amount_money?: Money
  total_completed_amount_money?: Money
}

type SquareInvoice = {
  id?: string
  version?: number
  subscription_id?: string
  order_id?: string
  status?: string
  sale_or_service_date?: string
  updated_at?: string
  primary_recipient?: {
    customer_id?: string
    email_address?: string
  }
  payment_requests?: SquareInvoicePaymentRequest[]
}

type SquarePayment = {
  id?: string
  customer_id?: string
  note?: string
  amount_money?: Money
  refunded_money?: Money
  created_at?: string
}

type SquareWebhookEvent = {
  event_id?: string
  type?: string
  created_at?: string
  data?: {
    object?: {
      subscription?: SquareSubscription
      invoice?: SquareInvoice
    }
  }
}

type BillingRow = {
  id: number
  member_id: number
  billing_email: string | null
  registration_attempt_token: string | null
  square_customer_id: string | null
  square_subscription_id: string | null
  square_payment_link_id: string | null
  square_checkout_order_id: string | null
  subscription_status: string
  started_at: string | null
  last_payment_at: string | null
}

type PaymentRow = {
  member_id: number
  target_month: string
  amount: number
  status: string
  paid_at: string | null
  square_invoice_id: string
  square_invoice_version: number
}

type SquareSubscriptionResponse = {
  subscription?: SquareSubscription
}

type SquareInvoiceResponse = {
  invoice?: SquareInvoice
}

type SquareOrderResponse = {
  order?: {
    tenders?: Array<{
      id?: string
      payment_id?: string
    }>
  }
}

type SquarePaymentResponse = {
  payment?: SquarePayment
}

type ClaimResult = "claimed" | "busy" | "completed"

const PAYMENT_NOTE_PREFIX = "hatarakibachi-member-fee:"
const REREGISTERABLE_STATUSES = new Set(["CANCELED", "COMPLETED"])
const MAX_WEBHOOK_REQUEST_BYTES = 262144
const SUPPORTED_EVENTS = new Set([
  "subscription.created",
  "subscription.updated",
  "invoice.payment_made",
  "invoice.scheduled_charge_failed",
  "invoice.refunded",
])

async function verifySquareSignature(
  signature: string,
  rawBody: string,
  notificationUrl: string,
  signatureKey: string,
) {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(signatureKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    )
    const signatureBytes = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0))
    const payload = new TextEncoder().encode(`${notificationUrl}${rawBody}`)
    return crypto.subtle.verify("HMAC", key, signatureBytes, payload)
  } catch {
    return false
  }
}

async function claimEvent(env: MemberFeeEnv, event: SquareWebhookEvent) {
  const response = await supabaseRequest(
    env,
    "/rest/v1/rpc/claim_square_webhook_event",
    {
      method: "POST",
      body: JSON.stringify({
        p_event_id: event.event_id,
        p_event_type: event.type,
      }),
    },
  )
  return readJson<ClaimResult>(response, "Square webhook event claim")
}

async function markEvent(
  env: MemberFeeEnv,
  eventId: string,
  status: "processed" | "ignored" | "unmatched" | "error",
  detail?: string,
) {
  const params = new URLSearchParams({ event_id: `eq.${eventId}` })
  const response = await supabaseRequest(
    env,
    `/rest/v1/square_webhook_events?${params.toString()}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status,
        detail: detail?.slice(0, 2000) ?? null,
        processed_at: new Date().toISOString(),
      }),
    },
  )
  if (!response.ok) await readJson(response, "Square webhook event update")
}

async function selectBilling(env: MemberFeeEnv, filterName: string, value: string) {
  const params = new URLSearchParams({
    select: "id,member_id,billing_email,registration_attempt_token,square_customer_id,square_subscription_id,square_payment_link_id,square_checkout_order_id,subscription_status,started_at,last_payment_at",
    [filterName]: `eq.${value}`,
    limit: "1",
  })
  const response = await supabaseRequest(env, `/rest/v1/member_billing?${params.toString()}`)
  const rows = await readJson<BillingRow[]>(response, "member billing lookup")
  return rows[0] ?? null
}

function addNullableSnapshotFilter(params: URLSearchParams, column: string, value: string | null) {
  params.set(column, value === null ? "is.null" : `eq.${value}`)
}

async function updateBillingIfUnchanged(
  env: MemberFeeEnv,
  billing: BillingRow,
  payload: Record<string, unknown>,
) {
  const params = new URLSearchParams({
    id: `eq.${billing.id}`,
    subscription_status: `eq.${billing.subscription_status}`,
  })
  addNullableSnapshotFilter(params, "registration_attempt_token", billing.registration_attempt_token)
  addNullableSnapshotFilter(params, "square_subscription_id", billing.square_subscription_id)
  addNullableSnapshotFilter(params, "square_payment_link_id", billing.square_payment_link_id)
  addNullableSnapshotFilter(params, "square_checkout_order_id", billing.square_checkout_order_id)
  addNullableSnapshotFilter(params, "last_payment_at", billing.last_payment_at)

  const response = await supabaseRequest(
    env,
    `/rest/v1/member_billing?${params.toString()}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ...payload, updated_at: new Date().toISOString() }),
    },
  )

  const rows = await readJson<Array<{ id: number }>>(response, "conditional member billing update")
  return rows.length > 0
}

async function retrieveSubscription(env: MemberFeeEnv, subscriptionId: string) {
  const response = await squareRequest(env, `/v2/subscriptions/${encodeURIComponent(subscriptionId)}`)
  const body = await readJson<SquareSubscriptionResponse>(response, "Square subscription retrieval")
  return body.subscription ?? null
}

async function retrieveInvoice(env: MemberFeeEnv, invoiceId: string) {
  const response = await squareRequest(env, `/v2/invoices/${encodeURIComponent(invoiceId)}`)
  const body = await readJson<SquareInvoiceResponse>(response, "Square invoice retrieval")
  return body.invoice ?? null
}

async function retrieveOrderPayments(env: MemberFeeEnv, orderId?: string) {
  if (!orderId) return []

  const orderResponse = await squareRequest(env, `/v2/orders/${encodeURIComponent(orderId)}`)
  const orderBody = await readJson<SquareOrderResponse>(orderResponse, "Square order retrieval")
  if (!orderBody.order) throw new Error("Square order is missing")
  const paymentIds = Array.from(new Set(
    (orderBody.order.tenders ?? [])
      .map((tender) => tender.payment_id || tender.id)
      .filter((id): id is string => Boolean(id)),
  ))

  const payments = await Promise.all(paymentIds.map(async (paymentId) => {
    const paymentResponse = await squareRequest(env, `/v2/payments/${encodeURIComponent(paymentId)}`)
    const paymentBody = await readJson<SquarePaymentResponse>(paymentResponse, "Square payment retrieval")
    if (!paymentBody.payment) throw new Error("Square payment is missing")
    return paymentBody.payment
  }))

  return payments
}

function attemptTokenFromPaymentNote(note?: string) {
  if (!note?.startsWith(PAYMENT_NOTE_PREFIX)) return null
  const token = note.slice(PAYMENT_NOTE_PREFIX.length).trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)
    ? token
    : null
}

// Only an unbound, current attempt may acquire a new subscription.
async function resolveSubscriptionBilling(
  env: MemberFeeEnv,
  subscription: SquareSubscription,
  payments: SquarePayment[] = [],
) {
  if (!subscription.id) throw new Error("Missing subscription ID")
  const linked = await selectBilling(env, "square_subscription_id", subscription.id)
  let billing = linked
  const orderIds = new Set((subscription.phases ?? [])
    .map(phase => phase.order_template_id)
    .filter((id): id is string => Boolean(id)))
  for (const orderId of orderIds) {
    const candidate = await selectBilling(env, "square_checkout_order_id", orderId)
    if (!candidate) continue
    if (billing && billing.id !== candidate.id) return { conflict: true }
    billing = candidate
  }

  const attempts = new Set(payments
    .map(payment => attemptTokenFromPaymentNote(payment.note)?.toLowerCase())
    .filter((token): token is string => Boolean(token)))
  if (attempts.size > 1) return { conflict: true }
  for (const attempt of attempts) {
    if (billing && billing.registration_attempt_token !== attempt) return { conflict: true }
    billing ??= await selectBilling(env, "registration_attempt_token", attempt)
  }
  if (billing?.square_checkout_order_id && orderIds.size && !orderIds.has(billing.square_checkout_order_id)) {
    return { conflict: true }
  }
  if (linked) return { billing: linked }
  if (billing && !billing.square_subscription_id && billing.subscription_status === "PENDING"
    && billing.registration_attempt_token && billing.square_payment_link_id
    && !REREGISTERABLE_STATUSES.has(subscription.status || "")) {
    return { billing }
  }
  return { billing: null }
}

async function getPaymentByInvoiceId(env: MemberFeeEnv, invoiceId: string) {
  const params = new URLSearchParams({
    select: "member_id,target_month,amount,status,paid_at,square_invoice_id,square_invoice_version",
    square_invoice_id: `eq.${invoiceId}`,
    limit: "1",
  })
  const response = await supabaseRequest(env, `/rest/v1/member_fee_payments?${params.toString()}`)
  const rows = await readJson<PaymentRow[]>(response, "member fee payment invoice lookup")
  return rows[0] ?? null
}

async function applyInvoiceProjection(
  env: MemberFeeEnv,
  payload: {
    member_id: number
    target_month: string
    amount: number
    currency: string
    square_invoice_id: string
    square_invoice_version: number
    status: string
    paid_at: string | null
  },
) {
  const response = await supabaseRequest(
    env,
    "/rest/v1/rpc/apply_member_fee_invoice_projection",
    {
      method: "POST",
      body: JSON.stringify({
        p_member_id: payload.member_id,
        p_target_month: payload.target_month,
        p_amount: payload.amount,
        p_currency: payload.currency,
        p_square_invoice_id: payload.square_invoice_id,
        p_square_invoice_version: payload.square_invoice_version,
        p_status: payload.status,
        p_paid_at: payload.paid_at,
      }),
    },
  )
  return readJson<boolean>(response, "member fee invoice projection")
}

async function unlinkIfDifferentPlan(env: MemberFeeEnv, subscriptionId: string) {
  const billing = await selectBilling(env, "square_subscription_id", subscriptionId)
  if (!billing) return

  const updated = await updateBillingIfUnchanged(env, billing, {
    registration_attempt_token: null,
    square_subscription_id: null,
    square_payment_link_id: null,
    subscription_status: "NOT_REGISTERED",
  })
  if (!updated) {
    throw new Error("Member billing changed during subscription plan unlink; retry with current state")
  }
}

async function processSubscriptionEvent(env: MemberFeeEnv, event: SquareWebhookEvent, settings: MemberFeeSettings) {
  const webhookSubscription = event.data?.object?.subscription
  if (!webhookSubscription?.id) {
    throw new Error("Subscription webhook does not contain a subscription ID")
  }

  const subscription = await retrieveSubscription(env, webhookSubscription.id)
  if (subscription?.id !== webhookSubscription.id || !subscription.customer_id) {
    throw new Error("Current Square subscription does not contain required identifiers")
  }
  if (subscription.plan_variation_id !== settings.square_plan_variation_id) {
    await unlinkIfDifferentPlan(env, subscription.id)
    return { status: "ignored" as const, detail: "Subscription currently uses another plan variation" }
  }

  const { billing, conflict } = await resolveSubscriptionBilling(env, subscription)
  if (conflict) return { status: "unmatched" as const, detail: "Conflicting subscription checkout identifiers" }

  if (REREGISTERABLE_STATUSES.has(subscription.status || "")) {
    if (!billing) {
      return { status: "ignored" as const, detail: "Historical terminal subscription event" }
    }
    const updated = await updateBillingIfUnchanged(env, billing, {
      subscription_status: subscription.status,
      square_payment_link_id: null,
    })
    if (!updated) {
      throw new Error("Member billing changed during terminal subscription sync; retry with current state")
    }
    return { status: "processed" as const }
  }

  if (!billing) {
    return { status: "ignored" as const, detail: "Subscription is awaiting immutable checkout linkage" }
  }

  const updated = await updateBillingIfUnchanged(env, billing, {
    square_customer_id: subscription.customer_id,
    square_subscription_id: subscription.id,
    square_payment_link_id: null,
    subscription_status: subscription.status || "UNKNOWN",
    started_at: billing.started_at || subscription.start_date || event.created_at || null,
  })
  if (!updated) {
    throw new Error("Member billing changed during subscription sync; retry with current state")
  }
  return { status: "processed" as const }
}

function paymentRequestForInvoice(invoice: SquareInvoice) {
  return invoice.payment_requests?.[0] ?? null
}

function latestPaymentTimestamp(payments: SquarePayment[]) {
  return payments
    .map((payment) => payment.created_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null
}

function latestTimestamp(...values: Array<string | null | undefined>) {
  return values
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null
}

function totalRefundedAmount(payments: SquarePayment[]) {
  return payments.reduce((total, payment) => total + (payment.refunded_money?.amount ?? 0), 0)
}

async function processInvoiceEvent(env: MemberFeeEnv, event: SquareWebhookEvent, settings: MemberFeeSettings) {
  const webhookInvoice = event.data?.object?.invoice
  if (!webhookInvoice?.id) {
    return { status: "ignored" as const, detail: "Invoice ID is missing" }
  }

  const invoice = await retrieveInvoice(env, webhookInvoice.id)
  if (!invoice?.id || !invoice.subscription_id || !Number.isInteger(invoice.version) || (invoice.version ?? -1) < 0) {
    return { status: "ignored" as const, detail: "Invoice is missing required subscription/version data" }
  }

  const existingInvoicePayment = await getPaymentByInvoiceId(env, invoice.id)
  const subscription = await retrieveSubscription(env, invoice.subscription_id)
  if (subscription?.id !== invoice.subscription_id) throw new Error("Current Square subscription could not be verified")

  const isMemberFeePlan = subscription.plan_variation_id === settings.square_plan_variation_id
  if (!isMemberFeePlan && !existingInvoicePayment) {
    await unlinkIfDifferentPlan(env, invoice.subscription_id)
    return { status: "ignored" as const, detail: "Invoice belongs to another subscription plan" }
  }

  const payments = await retrieveOrderPayments(env, invoice.order_id)
  const match = isMemberFeePlan ? await resolveSubscriptionBilling(env, subscription, payments) : null
  if (match?.conflict || (match?.billing && existingInvoicePayment && match.billing.member_id !== existingInvoicePayment.member_id)) {
    return { status: "unmatched" as const, detail: "Conflicting invoice checkout identifiers" }
  }

  // Historical invoices can still be refunded without changing the current contract.
  const billing = match?.billing ?? (existingInvoicePayment
    ? await selectBilling(env, "member_id", String(existingInvoicePayment.member_id))
    : null)
  if (!billing) {
    return { status: "unmatched" as const, detail: `Invoice ${invoice.id} could not be linked to a member` }
  }

  const paymentRequest = paymentRequestForInvoice(invoice)
  const dueDate = paymentRequest?.due_date || invoice.sale_or_service_date || event.created_at?.slice(0, 10)
  const targetMonth = firstDayOfMonth(dueDate)
  const computedAmount = paymentRequest?.computed_amount_money?.amount ?? 0
  const completedAmount = paymentRequest?.total_completed_amount_money?.amount ?? 0
  const currency = paymentRequest?.computed_amount_money?.currency
    || paymentRequest?.total_completed_amount_money?.currency
    || "JPY"

  let paymentStatus: "PAID" | "PARTIAL" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED" | null = null
  let amount = completedAmount || computedAmount
  let paidAt = existingInvoicePayment?.paid_at ?? null

  if (invoice.status === "REFUNDED" || invoice.status === "PARTIALLY_REFUNDED") {
    const refundedAmount = totalRefundedAmount(payments)
    amount = Math.max(0, completedAmount - refundedAmount)
    paymentStatus = invoice.status === "REFUNDED" || amount === 0 ? "REFUNDED" : "PARTIALLY_REFUNDED"
  } else if (invoice.status === "PAID" || (computedAmount > 0 && completedAmount >= computedAmount)) {
    paymentStatus = "PAID"
    amount = completedAmount || computedAmount
    const observedPaidAt = latestPaymentTimestamp(payments) || invoice.updated_at || event.created_at || new Date().toISOString()
    paidAt = latestTimestamp(existingInvoicePayment?.paid_at, observedPaidAt) || observedPaidAt
  } else if (invoice.status === "PARTIALLY_PAID" || completedAmount > 0) {
    paymentStatus = "PARTIAL"
    amount = completedAmount
    const observedPaidAt = latestPaymentTimestamp(payments) || invoice.updated_at || event.created_at || new Date().toISOString()
    paidAt = latestTimestamp(existingInvoicePayment?.paid_at, observedPaidAt) || observedPaidAt
  } else if (event.type === "invoice.scheduled_charge_failed") {
    paymentStatus = "FAILED"
    amount = computedAmount
    paidAt = null
  }

  if (!paymentStatus) {
    return { status: "processed" as const, detail: `No ledger change required for invoice status ${invoice.status || "UNKNOWN"}` }
  }

  const projectionApplied = await applyInvoiceProjection(env, {
    member_id: billing.member_id,
    target_month: targetMonth,
    amount,
    currency,
    square_invoice_id: invoice.id,
    square_invoice_version: invoice.version!,
    status: paymentStatus,
    paid_at: paidAt,
  })

  if (!projectionApplied) {
    return {
      status: "processed" as const,
      detail: `Ignored stale Square invoice version ${invoice.version}`,
    }
  }

  if (match?.billing) {
    const billingUpdate: Record<string, unknown> = {
      last_payment_status: paymentStatus,
      square_customer_id: subscription.customer_id || invoice.primary_recipient?.customer_id || null,
      square_subscription_id: subscription.id || invoice.subscription_id,
      square_payment_link_id: null,
      subscription_status: subscription.status || billing.subscription_status,
      started_at: billing.started_at || subscription.start_date || event.created_at || null,
    }
    const confirmedBillingEmail = invoice.primary_recipient?.email_address?.trim().toLowerCase()
    if (confirmedBillingEmail) {
      billingUpdate.billing_email = confirmedBillingEmail
    }
    if (paymentStatus === "PAID" || paymentStatus === "PARTIAL") {
      billingUpdate.last_payment_at = latestTimestamp(billing.last_payment_at, paidAt)
    }

    const updated = await updateBillingIfUnchanged(env, billing, billingUpdate)
    if (!updated) {
      throw new Error("Member billing changed during invoice processing; retry with current state")
    }
  }

  return { status: "processed" as const }
}

export const onRequestPost = async ({ request, env }: FunctionContext<MemberFeeEnv>) => {
  if (!env.SQUARE_WEBHOOK_SIGNATURE_KEY || !env.SQUARE_ACCESS_TOKEN) {
    return jsonResponse({ error: "Webhook configuration is incomplete" }, 503)
  }

  let rawBody = ""
  try {
    rawBody = await readRequestTextWithLimit(request, MAX_WEBHOOK_REQUEST_BYTES)
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonResponse({ error: "Webhook payload is too large" }, 413)
    }
    throw error
  }

  const signature = request.headers.get("x-square-hmacsha256-signature") ?? ""
  const notificationUrl = env.SQUARE_WEBHOOK_NOTIFICATION_URL || request.url
  const validSignature = await verifySquareSignature(
    signature,
    rawBody,
    notificationUrl,
    env.SQUARE_WEBHOOK_SIGNATURE_KEY,
  )
  if (!validSignature) {
    return jsonResponse({ error: "Invalid webhook signature" }, 403)
  }

  let event: SquareWebhookEvent
  try {
    event = JSON.parse(rawBody) as SquareWebhookEvent
  } catch {
    return jsonResponse({ error: "Invalid webhook payload" }, 400)
  }

  if (!event.event_id || !event.type) {
    return jsonResponse({ error: "Webhook event identifiers are missing" }, 400)
  }

  let settings: MemberFeeSettings
  try {
    settings = await loadMemberFeeSettings(env)
  } catch {
    return jsonResponse({ error: "Member fee settings are unavailable" }, 503)
  }
  try {
    const claimResult = await claimEvent(env, event)
    if (claimResult === "busy") {
      return jsonResponse({ error: "Webhook event is already being processed" }, 503)
    }
    if (claimResult === "completed") {
      return jsonResponse({ ok: true, duplicate: true })
    }
    if (claimResult !== "claimed") {
      throw new Error(`Unknown webhook claim result: ${String(claimResult)}`)
    }

    if (!SUPPORTED_EVENTS.has(event.type)) {
      await markEvent(env, event.event_id, "ignored", `Unsupported event type: ${event.type}`)
      return jsonResponse({ ok: true, ignored: true })
    }

    const result = event.type.startsWith("subscription.")
      ? await processSubscriptionEvent(env, event, settings)
      : await processInvoiceEvent(env, event, settings)

    await markEvent(env, event.event_id, result.status, result.detail)
    return jsonResponse({ ok: true })
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown webhook processing error"
    console.error("Square webhook processing failed", error)
    try {
      await markEvent(env, event.event_id, "error", detail)
    } catch (markError) {
      console.error("Square webhook error status update failed", markError)
    }
    return jsonResponse({ error: "Webhook processing failed" }, 500)
  }
}
