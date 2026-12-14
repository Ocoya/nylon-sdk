import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  Nylon,
  NylonAuthenticationError,
  NylonPaymentRequiredError,
  NylonRateLimitError,
  NylonValidationError,
  NylonSignatureVerificationError,
  verifyWebhook,
} from '../dist/index.js'

const KEY = 'nylon_live_test'

/** A fetch stand-in that records calls and replays a queue of responses. */
const stubFetch = (responses) => {
  const calls = []
  const queue = [...responses]

  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined })
    const next = queue.shift() ?? { status: 200, body: { data: {} } }
    if (next instanceof Error) throw next

    return new Response(
      next.body === undefined ? '' : JSON.stringify(next.body),
      { status: next.status, headers: next.headers ?? { 'Content-Type': 'application/json' } },
    )
  }

  return { fetchImpl, calls }
}

const client = (responses, options = {}) => {
  const { fetchImpl, calls } = stubFetch(responses)
  return { nylon: new Nylon({ apiKey: KEY, fetch: fetchImpl, ...options }), calls }
}

test('sends the key as a bearer token', async () => {
  const { nylon, calls } = client([{ status: 200, body: { data: [] } }])
  await nylon.profiles.list()
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`)
})

test('throws without an API key', () => {
  const previous = process.env.NYLON_API_KEY
  delete process.env.NYLON_API_KEY
  assert.throws(() => new Nylon(), /No Nylon API key/)
  if (previous !== undefined) process.env.NYLON_API_KEY = previous
})

test('maps error codes to typed errors', async () => {
  const cases = [
    [401, 'unauthorized', NylonAuthenticationError],
    [402, 'payment_required', NylonPaymentRequiredError],
    [400, 'invalid_request', NylonValidationError],
  ]

  for (const [status, code, Expected] of cases) {
    const { nylon } = client([{ status, body: { error: { code, message: 'nope' } } }])
    await assert.rejects(() => nylon.profiles.list(), (error) => {
      assert.ok(error instanceof Expected, `${code} should be ${Expected.name}, got ${error.constructor.name}`)
      assert.equal(error.code, code)
      assert.equal(error.status, status)
      return true
    })
  }
})

test('does not retry a 4xx that cannot succeed', async () => {
  const { nylon, calls } = client([
    { status: 404, body: { error: { code: 'not_found', message: 'gone' } } },
  ])
  await assert.rejects(() => nylon.profiles.list())
  assert.equal(calls.length, 1, 'a 404 should be attempted exactly once')
})

test('retries a 429 and honours Retry-After', async () => {
  const { nylon, calls } = client([
    { status: 429, body: { error: { code: 'rate_limited', message: 'slow down' } }, headers: { 'Retry-After': '0', 'Content-Type': 'application/json' } },
    { status: 200, body: { data: [{ id: 'p1' }] } },
  ])

  const page = await nylon.profiles.list()
  assert.equal(calls.length, 2)
  assert.equal(page.data[0].id, 'p1')
})

test('gives up after maxRetries and throws the last error', async () => {
  const { nylon, calls } = client(
    Array.from({ length: 5 }, () => ({ status: 500, body: { error: { code: 'internal_error', message: 'boom' } } })),
    { maxRetries: 2 },
  )

  await assert.rejects(() => nylon.profiles.list(), /boom/)
  assert.equal(calls.length, 3, 'one attempt plus two retries')
})

test('exposes the rate limit from response headers, reading RateLimit-Reset as seconds until reset', async () => {
  const before = Date.now()
  const { nylon } = client([{
    status: 200,
    body: { data: [] },
    headers: {
      'Content-Type': 'application/json',
      'RateLimit-Limit': '120',
      'RateLimit-Remaining': '119',
      'RateLimit-Reset': '33',
    },
  }])

  await nylon.profiles.list()
  assert.equal(nylon.rateLimit.limit, 120)
  assert.equal(nylon.rateLimit.remaining, 119)
  const reset = nylon.rateLimit.reset.getTime()
  assert.ok(reset >= before + 33_000 && reset <= Date.now() + 33_000, `reset ${new Date(reset).toISOString()} is ~33s from now`)
})

test('still accepts a RateLimit-Reset that is a unix timestamp', async () => {
  const reset = Math.floor(Date.now() / 1000) + 30
  const { nylon } = client([{
    status: 200,
    body: { data: [] },
    headers: {
      'Content-Type': 'application/json',
      'RateLimit-Limit': '120',
      'RateLimit-Remaining': '119',
      'RateLimit-Reset': String(reset),
    },
  }])

  await nylon.profiles.list()
  assert.equal(nylon.rateLimit.reset.getTime(), reset * 1000)
})

test('generates an idempotency key so a publish retry cannot double-post', async () => {
  const { nylon, calls } = client([
    { status: 500, body: { error: { code: 'internal_error', message: 'boom' } } },
    { status: 200, body: { data: { id: 'post_1' } } },
  ])

  const post = await nylon.posts.create({ profile_ids: ['p1'], text: 'hello' })

  assert.equal(post.id, 'post_1')
  assert.equal(calls.length, 2)
  assert.ok(calls[0].body.idempotency_key, 'the first attempt carries a key')
  assert.equal(
    calls[0].body.idempotency_key,
    calls[1].body.idempotency_key,
    'the retry must reuse the same key, or the post publishes twice',
  )
})

test('keeps a caller-supplied idempotency key', async () => {
  const { nylon, calls } = client([{ status: 200, body: { data: { id: 'post_1' } } }])
  await nylon.posts.create({ profile_ids: ['p1'], text: 'hi', idempotency_key: 'order-42' })
  assert.equal(calls[0].body.idempotency_key, 'order-42')
})

test('paginates lazily and stops on has_more', async () => {
  const { nylon, calls } = client([
    { status: 200, body: { data: [{ id: 'a' }, { id: 'b' }], meta: { pagination: { limit: 2, offset: 0, total: 3, has_more: true } } } },
    { status: 200, body: { data: [{ id: 'c' }], meta: { pagination: { limit: 2, offset: 2, total: 3, has_more: false } } } },
  ])

  const seen = []
  for await (const post of nylon.posts.listAll({ limit: 2 })) seen.push(post.id)

  assert.deepEqual(seen, ['a', 'b', 'c'])
  assert.equal(calls.length, 2)
})

test('pagination stops when iteration breaks early', async () => {
  const { nylon, calls } = client([
    { status: 200, body: { data: [{ id: 'a' }, { id: 'b' }], meta: { pagination: { limit: 2, offset: 0, total: 99, has_more: true } } } },
    { status: 200, body: { data: [{ id: 'c' }], meta: { pagination: { limit: 2, offset: 2, total: 99, has_more: true } } } },
  ])

  for await (const post of nylon.posts.listAll({ limit: 2 })) {
    if (post.id === 'a') break
  }

  assert.equal(calls.length, 1, 'breaking out should not fetch another page')
})

test('awaiting a PagePromise fetches only the first page', async () => {
  const { nylon, calls } = client([
    { status: 200, body: { data: [{ id: 'a' }], meta: { pagination: { limit: 100, offset: 0, total: 500, has_more: true } } } },
  ])

  const first = await nylon.posts.listAll()
  assert.equal(first.length, 1)
  assert.equal(calls.length, 1)
})

test('joins the network filter into one comma-separated parameter', async () => {
  const { nylon, calls } = client([{ status: 200, body: { data: [] } }])
  await nylon.profiles.list({ network: ['facebook', 'instagram'] })
  assert.match(calls[0].url, /network=facebook%2Cinstagram/)
})

// --- webhook signature verification ------------------------------------

const SECRET = 'whsec_test_secret'
const signed = (body, timestamp = Math.floor(Date.now() / 1000)) => ({
  body,
  header: `t=${timestamp},v1=${createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex')}`,
})

test('verifies a genuine delivery and returns the event', async () => {
  const payload = JSON.stringify({ id: 'evt_1', type: 'post.published', created_at: '2026-09-14T00:00:00Z', data: { id: 'post_1' } })
  const { header } = signed(payload)

  const event = await verifyWebhook({ payload, signature: header, secret: SECRET })
  assert.equal(event.id, 'evt_1')
  assert.equal(event.type, 'post.published')
})

test('accepts the raw body as bytes', async () => {
  const payload = JSON.stringify({ id: 'evt_2', type: 'post.failed', created_at: '2026-09-14T00:00:00Z', data: {} })
  const { header } = signed(payload)

  const event = await verifyWebhook({ payload: new TextEncoder().encode(payload), signature: header, secret: SECRET })
  assert.equal(event.id, 'evt_2')
})

test('rejects a tampered body', async () => {
  const payload = JSON.stringify({ id: 'evt_3', data: {} })
  const { header } = signed(payload)

  await assert.rejects(
    () => verifyWebhook({ payload: payload.replace('evt_3', 'evt_4'), signature: header, secret: SECRET }),
    NylonSignatureVerificationError,
  )
})

test('rejects the wrong secret', async () => {
  const payload = '{"id":"evt_5"}'
  const { header } = signed(payload)

  await assert.rejects(
    () => verifyWebhook({ payload, signature: header, secret: 'whsec_a_different_secret' }),
    NylonSignatureVerificationError,
  )
})

test('rejects a replay outside the tolerance', async () => {
  const payload = '{"id":"evt_6"}'
  const old = Math.floor(Date.now() / 1000) - 600
  const { header } = signed(payload, old)

  await assert.rejects(
    () => verifyWebhook({ payload, signature: header, secret: SECRET }),
    /tolerance/,
  )
})

test('accepts an old delivery when the tolerance allows it', async () => {
  const payload = '{"id":"evt_7"}'
  const old = Math.floor(Date.now() / 1000) - 600
  const { header } = signed(payload, old)

  const event = await verifyWebhook({ payload, signature: header, secret: SECRET, toleranceSeconds: 3600 })
  assert.equal(event.id, 'evt_7')
})

test('rejects a missing or malformed header', async () => {
  await assert.rejects(() => verifyWebhook({ payload: '{}', signature: null, secret: SECRET }), /No Nylon-Signature/)
  await assert.rejects(() => verifyWebhook({ payload: '{}', signature: 'garbage', secret: SECRET }), /Malformed/)
})

test('accepts a flattened list envelope and exposes it as meta', async () => {
  // What the API actually sends today: pagination spread next to `data`.
  const { nylon } = client([{
    status: 200,
    body: { data: [{ id: 'p1' }], pagination: { limit: 2, offset: 0, total: 11, has_more: true } },
  }])

  const page = await nylon.profiles.list()
  assert.equal(page.meta.pagination.total, 11)
  assert.equal(page.meta.pagination.has_more, true)
})

test('accepts the documented nested envelope unchanged', async () => {
  const { nylon } = client([{
    status: 200,
    body: { data: [{ id: 'p1' }], meta: { pagination: { limit: 2, offset: 0, total: 11, has_more: false } } },
  }])

  const page = await nylon.profiles.list()
  assert.equal(page.meta.pagination.total, 11)
})

test('surfaces a flattened warning under meta too', async () => {
  const { nylon } = client([{
    status: 200,
    body: { data: [], warning: { code: 'profiles_suspended', message: '2 profiles are paused.' } },
  }])

  const page = await nylon.profiles.list()
  assert.equal(page.meta.warning.code, 'profiles_suspended')
})

test('paginates correctly against a flattened envelope', async () => {
  const { nylon, calls } = client([
    { status: 200, body: { data: [{ id: 'a' }, { id: 'b' }], pagination: { limit: 2, offset: 0, total: 3, has_more: true } } },
    { status: 200, body: { data: [{ id: 'c' }], pagination: { limit: 2, offset: 2, total: 3, has_more: false } } },
  ])

  const seen = []
  for await (const profile of nylon.profiles.listAll({ limit: 2 })) seen.push(profile.id)

  assert.deepEqual(seen, ['a', 'b', 'c'])
  assert.equal(calls.length, 2)
})
