import type { FunctionContext } from "../../_types"
import {
  MEMBER_FEE_AMOUNT,
  MEMBER_FEE_CURRENCY,
  isValidEmail,
  jsonResponse,
  loadMemberFeeSettings,
  normalizeEmail,
  readJson,
  squareRequest,
  supabaseRequest,
  type MemberFeeEnv,
  type MemberFeeSettings,
} from "../../_memberFee"
import {
  RequestBodyTooLargeError,
  readRequestJsonWithLimit,
} from "../../_requestBody"

type BillingRow = {
  id: number
  member_id: number
  billing_email: string | null
  registration_attempt_token: string | null
  square_subscription_id: string | null
  square_payment_link_id: string | null
  subscription_status: string
  member: {
    id: number
    name: string
    deleted_at: string | null
  } | null
}

type PaymentLinkResponse = {
  payment_link?: {
    id?: string
    url?: string
    order_id?: string
  }
}

type RegistrationAttemptClaim = {
  result?: "claimed" | "pending" | "registered" | "invalid_email" | "not_found"
  attempt_token?: string | null
  billing_email?: string | null
  payment_link_id?: string | null
  subscription_status?: string | null
}

type RegistrationRequest = {
  action?: unknown
  token?: unknown
  email?: unknown
}

const REREGISTERABLE_STATUSES = new Set(["CANCELED", "COMPLETED"])
const PAYMENT_NOTE_PREFIX = "hatarakibachi-member-fee:"
const CHECKOUT_API_VERSION = "2026-11-18"
const MAX_REGISTRATION_REQUEST_BYTES = 8192
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

async function getBillingByToken(env: MemberFeeEnv, token: string) {
  const response = await supabaseRequest(
    env,
    "/rest/v1/rpc/get_member_fee_registration",
    {
      method: "POST",
      body: JSON.stringify({ p_token: token }),
    },
  )
  return readJson<BillingRow | null>(response, "member billing lookup")
}

function validateAvailableBilling(row: BillingRow | null) {
  if (!row || !row.member || row.member.deleted_at) {
    return jsonResponse({ error: "この登録リンクは利用できません。" }, 404)
  }
  return null
}

function isRegistered(row: BillingRow) {
  return Boolean(row.square_subscription_id) && !REREGISTERABLE_STATUSES.has(row.subscription_status)
}

async function retrievePaymentLink(env: MemberFeeEnv, paymentLinkId: string) {
  const response = await squareRequest(
    env,
    `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLinkId)}`,
  )
  const body = await readJson<PaymentLinkResponse>(response, "Square payment link retrieval")
  return body.payment_link
}

async function savePaymentLink(
  env: MemberFeeEnv,
  billingId: number,
  attemptToken: string,
  link: PaymentLinkResponse["payment_link"],
  existingId?: string,
) {
  if (!link?.id || !link.url || (existingId && link.id !== existingId)) {
    throw new Error("Square payment link response is incomplete or inconsistent")
  }
  const orderId = link.order_id?.trim()
  const params = new URLSearchParams({
    select: "id",
    id: `eq.${billingId}`,
    registration_attempt_token: `eq.${attemptToken}`,
    subscription_status: "eq.PENDING",
    square_subscription_id: "is.null",
    square_payment_link_id: existingId ? `eq.${existingId}` : "is.null",
  })
  if (orderId) {
    if (!/^[a-zA-Z0-9_-]+$/.test(orderId)) throw new Error("Unexpected Square checkout order ID")
    params.set("or", `(square_checkout_order_id.is.null,square_checkout_order_id.eq.${orderId})`)
  }
  const response = await supabaseRequest(env, `/rest/v1/member_billing?${params}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      square_payment_link_id: link.id,
      square_checkout_order_id: orderId || undefined,
      updated_at: new Date().toISOString(),
    }),
  })
  const rows = await readJson<Array<{ id: number }>>(response, "member billing payment link update")
  if (rows.length !== 1) throw new Error("Registration changed during payment link update")
  return link.url
}

async function claimRegistrationAttempt(env: MemberFeeEnv, billingId: number, email: string | null) {
  const response = await supabaseRequest(
    env,
    "/rest/v1/rpc/claim_member_fee_registration_attempt",
    {
      method: "POST",
      body: JSON.stringify({
        p_billing_id: billingId,
        p_email: email,
      }),
    },
  )
  return readJson<RegistrationAttemptClaim>(response, "member fee registration attempt claim")
}

export const onRequestPost = async ({ request, env }: FunctionContext<MemberFeeEnv>) => {
  try {
    let body: RegistrationRequest | null = null
    try {
      body = await readRequestJsonWithLimit<RegistrationRequest>(
        request,
        MAX_REGISTRATION_REQUEST_BYTES,
      )
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        return jsonResponse({ error: "送信内容が大きすぎます。" }, 413)
      }
      return jsonResponse({ error: "送信内容を確認してください。" }, 400)
    }

    const action = body?.action === "lookup" || body?.action === "start" ? body.action : ""
    const token = typeof body?.token === "string" ? body.token.trim() : ""
    const email = normalizeEmail(body?.email)

    if (!action) return jsonResponse({ error: "登録操作を確認してください。" }, 400)
    if (!UUID_PATTERN.test(token)) return jsonResponse({ error: "登録トークンを確認してください。" }, 400)
    if (email && !isValidEmail(email)) return jsonResponse({ error: "メールアドレスを確認してください。" }, 400)

    const row = await getBillingByToken(env, token)
    const invalid = validateAvailableBilling(row)
    if (invalid) return invalid

    if (action === "lookup") {
      return jsonResponse({
        memberName: row!.member!.name,
        status: row!.subscription_status,
        registered: isRegistered(row!),
        pending: row!.subscription_status === "PENDING" && Boolean(row!.registration_attempt_token),
      })
    }

    if (!env.SQUARE_ACCESS_TOKEN) {
      return jsonResponse({ error: "団員費の決済設定が完了していません。" }, 503)
    }

    let settings: MemberFeeSettings
    try {
      settings = await loadMemberFeeSettings(env)
    } catch {
      return jsonResponse({ error: "団員費の決済設定を確認できません。時間をおいて再度お試しください。" }, 503)
    }
    const claim = await claimRegistrationAttempt(env, row!.id, email)

    if (claim.result === "not_found") {
      return jsonResponse({ error: "この登録リンクは利用できません。" }, 404)
    }
    if (claim.result === "invalid_email") {
      return jsonResponse({ error: "メールアドレスを確認してください。" }, 400)
    }
    if (claim.result === "registered") {
      const message = claim.subscription_status === "DEACTIVATED"
        ? "この定期決済はSquare側で無効化されています。劇団運営へ再開をご相談ください。"
        : "この団員はすでに団員費の定期決済へ登録されています。"
      return jsonResponse({ error: message }, 409)
    }
    if (claim.result !== "claimed" && claim.result !== "pending") {
      throw new Error(`Unexpected registration claim result: ${String(claim.result)}`)
    }

    const attemptToken = claim.attempt_token?.trim() ?? ""
    const claimedEmail = normalizeEmail(claim.billing_email)
    if (!attemptToken || !isValidEmail(claimedEmail)) {
      throw new Error("Registration attempt claim is incomplete")
    }

    if (claim.payment_link_id) {
      const link = await retrievePaymentLink(env, claim.payment_link_id)
      const existingUrl = await savePaymentLink(env, row!.id, attemptToken, link, claim.payment_link_id)
      return jsonResponse({ url: existingUrl, existing: true })
    }

    const origin = new URL(request.url).origin
    const squareResponse = await squareRequest(env, "/v2/online-checkout/payment-links", {
      method: "POST",
      headers: { "square-version": CHECKOUT_API_VERSION },
      body: JSON.stringify({
        idempotency_key: `member-fee-${attemptToken}`,
        description: "劇団はたらきばち 団員費",
        payment_note: `${PAYMENT_NOTE_PREFIX}${attemptToken}`,
        quick_pay: {
          name: "劇団はたらきばち 団員費",
          price_money: {
            amount: MEMBER_FEE_AMOUNT,
            currency: MEMBER_FEE_CURRENCY,
          },
          location_id: settings.square_location_id,
        },
        checkout_options: {
          enable_coupon: false,
          phone_collection: "REQUIRED",
          subscription_plan_id: settings.square_plan_variation_id,
          redirect_url: `${origin}/member-fee/complete`,
        },
        pre_populated_data: {
          buyer_email: claimedEmail,
        },
      }),
    })
    const squareBody = await readJson<PaymentLinkResponse>(squareResponse, "Square payment link creation")
    const paymentLinkUrl = await savePaymentLink(env, row!.id, attemptToken, squareBody.payment_link)
    return jsonResponse({ url: paymentLinkUrl })
  } catch (error) {
    console.error("member fee registration failed", error)
    return jsonResponse({ error: "登録処理を完了できませんでした。管理者へお問い合わせください。" }, 500)
  }
}
