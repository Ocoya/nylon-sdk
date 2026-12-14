/**
 * The README's examples, run against a stub.
 *
 * Documentation that does not compile is worse than none — a reader trusts it
 * and loses an hour. These mirror the snippets in README.md; if one changes,
 * change it here too and watch it pass.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  Nylon,
  NylonPaymentRequiredError,
  NylonRateLimitError,
  NylonValidationError,
  NylonSignatureVerificationError,
  verifyWebhook,
} from '../dist/index.js'

const respond = (queue) => async () => {
  const next = queue.shift() ?? { status: 200, body: { data: [] } }
  return new Response(JSON.stringify(next.body), {
    status: next.status,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('README: quickstart', async () => {
  const nylon = new Nylon({
    apiKey: 'nylon_live_test',
    fetch: respond([
      { status: 200, body: { data: [{ id: 'p1', network: 'instagram' }] } },
      { status: 200, body: { data: { id: 'post_1', status: 'published', targets: [
        { id: 't1', network: 'instagram', status: 'published', url: 'https://instagram.com/p/x' },
      ] } } },
    ]),
  })

  const { data: profiles } = await nylon.profiles.list()

  const post = await nylon.posts.create({
    profile_ids: profiles.map(profile => profile.id),
    text: 'Shipping today.',
    media: [{ url: 'https://example.com/launch.jpg' }],
  })

  const lines = post.targets.map(t => `${t.network} ${t.status} ${t.url ?? t.error?.message}`)
  assert.deepEqual(lines, ['instagram published https://instagram.com/p/x'])
})

test('README: apiKey falls back to the environment', () => {
  process.env.NYLON_API_KEY = 'nylon_live_from_env'
  assert.doesNotThrow(() => new Nylon({ fetch: respond([]) }))
  delete process.env.NYLON_API_KEY
})

test('README: partial failure retries only failed targets', async () => {
  const calls = []
  const nylon = new Nylon({
    apiKey: 'k',
    fetch: async (url, init) => {
      calls.push(url)
      return new Response(JSON.stringify({ data: { id: 'post_1', status: 'published' } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })
    },
  })

  const post = { id: 'post_1', status: 'partially_published' }
  if (post.status === 'partially_published') await nylon.posts.retry(post.id)

  assert.match(calls[0], /\/v1\/posts\/post_1\/retry$/)
})

test('README: error branching', async () => {
  const cases = [
    [{ status: 400, body: { error: { code: 'invalid_request', message: 'too long', details: [{ message: 'x' }] } } }, NylonValidationError],
    [{ status: 402, body: { error: { code: 'payment_required', message: 'unpaid' } } }, NylonPaymentRequiredError],
  ]

  for (const [response, Expected] of cases) {
    const nylon = new Nylon({ apiKey: 'k', fetch: respond([response]), maxRetries: 0 })
    await assert.rejects(
      () => nylon.posts.create({ profile_ids: ['p1'], text: 'hi' }),
      (error) => {
        assert.ok(error instanceof Expected)
        if (error instanceof NylonValidationError) assert.ok(Array.isArray(error.details))
        if (error instanceof NylonRateLimitError) assert.ok(error.retryAfter !== undefined)
        return true
      },
    )
  }
})

test('README: listAll iterates, and .all() collects', async () => {
  const page = (ids, has_more) => ({
    status: 200,
    body: { data: ids.map(id => ({ id })), meta: { pagination: { limit: 2, offset: 0, total: 3, has_more } } },
  })

  const iterating = new Nylon({ apiKey: 'k', fetch: respond([page(['a', 'b'], true), page(['c'], false)]) })
  const seen = []
  for await (const post of iterating.posts.listAll({ status: 'failed', limit: 2 })) seen.push(post.id)
  assert.deepEqual(seen, ['a', 'b', 'c'])

  const collecting = new Nylon({ apiKey: 'k', fetch: respond([page(['a', 'b'], true), page(['c'], false)]) })
  const everything = await collecting.posts.listAll({ limit: 2 }).all()
  assert.equal(everything.length, 3)
})

test('README: webhook receiver', async () => {
  const secret = 'whsec_readme'
  const body = JSON.stringify({ id: 'evt_1', type: 'post.failed', created_at: '2026-09-14T00:00:00Z', data: {} })
  const t = Math.floor(Date.now() / 1000)
  const signature = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`

  // The express handler's shape, without express.
  const handler = async (rawBody, header) => {
    try {
      return { status: 200, event: await verifyWebhook({ payload: rawBody, signature: header, secret }) }
    }
    catch (error) {
      if (error instanceof NylonSignatureVerificationError) return { status: 400 }
      throw error
    }
  }

  const ok = await handler(Buffer.from(body), signature)
  assert.equal(ok.status, 200)
  assert.equal(ok.event.id, 'evt_1')

  const bad = await handler(Buffer.from(body.replace('evt_1', 'evt_2')), signature)
  assert.equal(bad.status, 400)
})

test('README: connections.create returns a URL and a flow', async () => {
  const nylon = new Nylon({
    apiKey: 'k',
    fetch: respond([{ status: 200, body: { data: { network: 'linkedin', connect_url: 'https://app.nylon.dev/x', flow: 'oauth_redirect' } } }]),
  })

  const { connect_url, flow } = await nylon.connections.create({
    network: 'linkedin',
    redirect_url: 'https://app.example.com/settings/social',
  })

  assert.match(connect_url, /^https:\/\//)
  assert.equal(flow, 'oauth_redirect')
})

test('README: configuration and per-call overrides', async () => {
  const nylon = new Nylon({
    apiKey: 'nylon_live_test',
    timeout: 60_000,
    publishTimeout: 300_000,
    maxRetries: 2,
    headers: { 'X-App': 'my-service' },
    fetch: respond([{ status: 200, body: { data: [] } }]),
  })

  const controller = new AbortController()
  await nylon.posts.list({}, { signal: controller.signal, timeout: 5_000 })
  assert.equal(nylon.rateLimit, undefined)   // no headers on the stub response
})
