import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { build } from 'esbuild'

const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'browser' })
const worker = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default
const endpoint = 'https://staging.example.test/api/square/webhook'
const env = {
  SUPABASE_URL: 'https://database.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
  SQUARE_ENVIRONMENT: 'sandbox',
  SQUARE_ACCESS_TOKEN: 'synthetic-access-token',
  SQUARE_WEBHOOK_SIGNATURE_KEY: 'synthetic-signature-key',
}
const attempt = '11111111-1111-4111-8111-111111111111'
const note = 'hatarakibachi-member-fee:' + attempt
const paidAt = '2026-12-29T16:00:00Z'

async function deliver(t, {
  type = 'invoice.payment_made', status = 'PAID', linked = false, paymentNote,
  templates = [], checkout = null, otherSubscription = null, deliveries = [type], invoiceOrder = 'order',
  orderError = false, changed = false, duplicate = false, previousInvoice = false, refunded = 0, stale = false,
} = {}) {
  const billing = {
    id: 17, member_id: 42, billing_email: 'member@example.test', registration_attempt_token: attempt,
    square_checkout_order_id: checkout,
    square_subscription_id: linked ? 'sub' : otherSubscription, square_payment_link_id: linked ? null : 'link',
    subscription_status: linked ? 'ACTIVE' : 'PENDING', started_at: null, last_payment_at: null,
  }
  const writes = { projections: [], updates: [], events: [] }
  const completed = status === 'UNPAID' ? 0 : 1000
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { pathname, searchParams } = new URL(url)
    switch (pathname) {
      case '/rest/v1/member_fee_settings':
        return Response.json([{ square_environment: 'sandbox', square_location_id: 'location', square_plan_variation_id: 'plan' }])
      case '/rest/v1/rpc/claim_square_webhook_event':
        return Response.json(duplicate ? 'completed' : 'claimed')
      case '/v2/invoices/inv':
        assert.equal(duplicate, false)
        return Response.json({ invoice: {
          id: 'inv', version: 3, subscription_id: 'sub', order_id: invoiceOrder, status,
          primary_recipient: { email_address: billing.billing_email },
          payment_requests: [{
            due_date: '2026-12-29', computed_amount_money: { amount: 1000, currency: 'JPY' },
            total_completed_amount_money: { amount: completed, currency: 'JPY' },
          }],
        } })
      case '/v2/subscriptions/sub':
        return Response.json({ subscription: { phases: templates.map(order_template_id => ({ order_template_id })), id: 'sub', customer_id: 'customer', plan_variation_id: 'plan', status: 'ACTIVE' } })
      case '/v2/orders/order':
        if (orderError) return new Response(null, { status: 503 })
        return Response.json({ order: { tenders: [{ payment_id: 'pay' }] } })
      case '/v2/payments/pay':
        return Response.json({ payment: { id: 'pay', note: paymentNote, created_at: paidAt, refunded_money: { amount: refunded } } })
      case '/rest/v1/member_fee_payments':
        assert.equal(searchParams.get('square_invoice_id'), 'eq.inv')
        return Response.json(previousInvoice ? [{ member_id: 42, paid_at: paidAt, square_invoice_id: 'inv', square_invoice_version: 2 }] : [])
      case '/rest/v1/member_billing': {
        if (init.method === 'PATCH') {
          assert.equal(searchParams.get('id'), 'eq.17')
          assert.equal(searchParams.get('subscription_status'), 'eq.' + billing.subscription_status)
          assert.equal(searchParams.get('square_checkout_order_id'), checkout ? 'eq.' + checkout : 'is.null')
          if (changed) return Response.json([])
          writes.updates.push(JSON.parse(init.body))
          Object.assign(billing, JSON.parse(init.body))
          return Response.json([{ id: billing.id }])
        }
        if (searchParams.get('square_checkout_order_id') === 'eq.other') {
          return Response.json([{ ...billing, id: 18, member_id: 43, square_checkout_order_id: 'other' }])
        }
        const matches = ['square_checkout_order_id', 'square_subscription_id', 'member_id', 'registration_attempt_token']
          .some(key => billing[key] != null && searchParams.get(key) === 'eq.' + billing[key])
        return Response.json(matches ? [billing] : [])
      }
      case '/rest/v1/rpc/apply_member_fee_invoice_projection':
        writes.projections.push(JSON.parse(init.body))
        return Response.json(!stale)
      case '/rest/v1/square_webhook_events':
        writes.events.push(JSON.parse(init.body).status)
        return new Response(null, { status: 204 })
      default:
        assert.fail('Unexpected request: ' + pathname)
    }
  })
  for (const eventType of deliveries) {
    const object = eventType.startsWith('subscription.') ? { subscription: { id: 'sub' } } : { invoice: { id: 'inv' } }
    const body = JSON.stringify({ event_id: 'evt-' + eventType, type: eventType, data: { object } })
    const signature = createHmac('sha256', env.SQUARE_WEBHOOK_SIGNATURE_KEY).update(endpoint + body).digest('base64')
    const response = await worker.fetch(new Request(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-square-hmacsha256-signature': signature }, body,
    }), env)
    assert.equal(response.status, orderError || changed ? 500 : 200)
    if (duplicate) assert.equal((await response.json()).duplicate, true)
  }
  return writes
}

test('first invoice links the pending member by checkout note before a subscription event arrives', async t => {
  const writes = await deliver(t, { paymentNote: note })
  assert.deepEqual(writes.events, ['processed'])
  assert.deepEqual(writes.projections, [{
    p_member_id: 42, p_target_month: '2026-12-01', p_amount: 1000, p_currency: 'JPY',
    p_square_invoice_id: 'inv', p_square_invoice_version: 3, p_status: 'PAID', p_paid_at: paidAt,
  }])
  assert.equal(writes.updates.length, 1)
  assert.equal(writes.updates[0].square_subscription_id, 'sub')
  assert.equal(writes.updates[0].subscription_status, 'ACTIVE')
  assert.equal(writes.updates[0].last_payment_at, paidAt)
})

for (const paymentNote of [undefined, note.replace('11111111-', '22222222-')]) {
  test('matching email cannot link a first invoice with ' + (paymentNote ? 'another attempt' : 'no note'), async t => {
    const writes = await deliver(t, { paymentNote })
    assert.deepEqual(writes, { projections: [], updates: [], events: ['unmatched'] })
  })
}

test('completed invoice event is acknowledged without replaying writes', async t => {
  assert.deepEqual(await deliver(t, { duplicate: true }), { projections: [], updates: [], events: [] })
})

test('older invoice version cannot overwrite the latest billing status', async t => {
  const writes = await deliver(t, { linked: true, stale: true })
  assert.equal(writes.projections.length, 1)
  assert.deepEqual(writes.updates, [])
  assert.deepEqual(writes.events, ['processed'])
})

for (const [type, status, expected, amount, refunded] of [
  ['invoice.payment_made', 'PAID', 'PAID', 1000, 0],
  ['invoice.scheduled_charge_failed', 'UNPAID', 'FAILED', 1000, 0],
  ['invoice.refunded', 'PARTIALLY_REFUNDED', 'PARTIALLY_REFUNDED', 600, 400],
  ['invoice.refunded', 'REFUNDED', 'REFUNDED', 0, 1000],
]) {
  test('linked subscription projects ' + expected + ' without the original payment note', async t => {
    const writes = await deliver(t, { type, status, linked: true, previousInvoice: refunded > 0, refunded })
    assert.deepEqual(writes.events, ['processed'])
    assert.equal(writes.projections.length, 1)
    const [projection] = writes.projections
    assert.equal(projection.p_member_id, 42)
    assert.equal(projection.p_amount, amount)
    assert.equal(projection.p_status, expected)
    assert.equal(projection.p_paid_at, expected === 'FAILED' ? null : paidAt)
    assert.equal(writes.updates.length, 1)
    assert.equal(writes.updates[0].last_payment_status, expected)
  })
}

for (const deliveries of [
  ['subscription.created', 'invoice.payment_made'],
  ['invoice.payment_made', 'subscription.updated'],
]) {
  test('checkout order alone identifies member with ' + deliveries[0] + ' first', async t => {
    const writes = await deliver(t, { checkout: 'checkout', templates: ['unused', 'checkout', 'checkout'], deliveries })
    assert.deepEqual(writes.events, ['processed', 'processed'])
    assert.deepEqual(writes.updates.map(row => row.square_subscription_id), ['sub', 'sub'])
    assert.deepEqual(writes.projections.map(row => row.p_member_id), [42])
  })
}

for (const [reason, options] of [
  ['no invoice order or payment note', { invoiceOrder: null }],
  ['multiple matching phases', { templates: ['checkout', 'other'] }],
  ['conflicting subscription phases', { type: 'subscription.created', templates: ['checkout', 'other'] }],
  ['conflicting note', { templates: ['checkout'], paymentNote: note.replace('11111111-', '22222222-') }],
  ['different stored checkout', { templates: ['unrelated'], paymentNote: note }],
  ['already bound to another subscription', { templates: ['checkout'], otherSubscription: 'previous' }],
  ['linked subscription conflicts with another member', { linked: true, templates: ['other'] }],
]) {
  test('refuses invoice or subscription with ' + reason, async t => {
    const writes = await deliver(t, { checkout: 'checkout', ...options })
    assert.deepEqual(writes, { projections: [], updates: [], events: ['unmatched'] })
  })
}

test('historical refund updates only the previous invoice after re-registration', async t => {
  const writes = await deliver(t, {
    type: 'invoice.refunded', previousInvoice: true, status: 'REFUNDED', refunded: 1000,
    checkout: 'new-checkout', templates: ['previous-checkout'],
  })
  assert.equal(writes.projections[0].p_status, 'REFUNDED')
  assert.deepEqual(writes.updates, [])
})

test('a missing invoice order still allows a checkout match on charge failure', async t => {
  const writes = await deliver(t, {
    type: 'invoice.scheduled_charge_failed', status: 'UNPAID', invoiceOrder: null,
    checkout: 'checkout', templates: ['checkout'],
  })
  assert.equal(writes.projections[0].p_status, 'FAILED')
  assert.equal(writes.updates[0].square_subscription_id, 'sub')
})

test('upstream order failure is retryable even when the checkout matches', async t => {
  const writes = await deliver(t, { checkout: 'checkout', templates: ['checkout'], orderError: true })
  assert.deepEqual(writes, { projections: [], updates: [], events: ['error'] })
})

test('subscription snapshot race returns an error for retry', async t => {
  const writes = await deliver(t, {
    type: 'subscription.created', checkout: 'checkout', templates: ['checkout'], changed: true,
  })
  assert.deepEqual(writes, { projections: [], updates: [], events: ['error'] })
})
