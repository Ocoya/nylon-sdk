<p align="center">
  <a href="https://www.nylon.dev"><img src="https://www.nylon.dev/icon.svg" alt="Nylon" width="88" /></a>
</p>

<h1 align="center">@nylon-dev/sdk</h1>

<p align="center">
  <b>One API for publishing to every social network.</b><br />
  The typed TypeScript client and CLI for <a href="https://www.nylon.dev">Nylon</a>. Address a post to connected profile ids; Nylon knows which network each belongs to, what that network accepts, and how to get the media there.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nylon-dev/sdk"><img src="https://img.shields.io/npm/v/@nylon-dev/sdk?style=flat-square&color=111114&label=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@nylon-dev/sdk"><img src="https://img.shields.io/npm/dm/@nylon-dev/sdk?style=flat-square&color=111114" alt="npm downloads" /></a>
  <a href="https://bundlephobia.com/package/@nylon-dev/sdk"><img src="https://img.shields.io/badge/dependencies-0-111114?style=flat-square" alt="zero dependencies" /></a>
  <a href="#types"><img src="https://img.shields.io/badge/types-included-111114?style=flat-square" alt="TypeScript types included" /></a>
  <a href="#licence"><img src="https://img.shields.io/badge/licence-MIT-111114?style=flat-square" alt="MIT" /></a>
</p>

<p align="center">
  <a href="https://www.app.nylon.dev/api">Get an API key</a> ·
  <a href="https://docs.nylon.dev/sdk">Docs</a> ·
  <a href="https://docs.nylon.dev/api-reference">API reference</a> ·
  <a href="https://www.nylon.dev">nylon.dev</a>
</p>

<p align="center">
  <sub>Working with an AI agent? Add the Nylon MCP server:</sub><br />
  <a href="https://cursor.com/en/install-mcp?name=nylon&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBueWxvbi1kZXYvbWNwIl0sImVudiI6eyJOWUxPTl9BUElfS0VZIjoieW91ci1hcGkta2V5In19"><img src="https://img.shields.io/badge/Add%20to-Cursor-111114?style=for-the-badge" alt="Add to Cursor" /></a>
  <a href="https://vscode.dev/redirect/mcp/install?name=nylon&inputs=%5B%7B%22type%22%3A%22promptString%22%2C%22id%22%3A%22nylon-key%22%2C%22description%22%3A%22Nylon%20API%20key%20(nylon_live_...)%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40nylon-dev%2Fmcp%22%5D%2C%22env%22%3A%7B%22NYLON_API_KEY%22%3A%22%24%7Binput%3Anylon-key%7D%22%7D%7D"><img src="https://img.shields.io/badge/Install%20in-VS%20Code-0078D4?style=for-the-badge" alt="Install in VS Code" /></a>
  <a href="https://www.npmjs.com/package/@nylon-dev/mcp"><img src="https://img.shields.io/badge/Add%20to-Claude-D97757?style=for-the-badge" alt="Add to Claude" /></a>
</p>

<br />

## ⚡ 30-second start

```bash
npm i @nylon-dev/sdk
```

```ts
import { Nylon } from '@nylon-dev/sdk'

const nylon = new Nylon({ apiKey: process.env.NYLON_API_KEY })

const { data: profiles } = await nylon.profiles.list()

const post = await nylon.posts.create({
  profile_ids: profiles.map(profile => profile.id),
  text: 'Shipping today.',
  media: [{ url: 'https://example.com/launch.jpg' }],
})

for (const target of post.targets) {
  console.log(target.network, target.status, target.url ?? target.error?.message)
}
```

> **Server-side only.** An API key can publish to every social account your
> organization has connected. Anything you ship to a browser or a mobile app
> can be read off it.

`apiKey` defaults to `process.env.NYLON_API_KEY`, so `new Nylon()` is enough
when that is set.

Node 18+, Bun, Deno, Cloudflare Workers and Vercel's edge runtime. No runtime
dependencies. Create a key on the [API page](https://www.app.nylon.dev/api) of
the Nylon app.

**From a terminal or CI**, the same package ships the `nylon` CLI:

```bash
export NYLON_API_KEY=nylon_live_...
npx -y @nylon-dev/sdk profiles
npx -y @nylon-dev/sdk post --profile <id>,<id> --text "Shipping today." --media https://example.com/launch.jpg
```

<br />

## 🖥️ The CLI

Every command prints the API's JSON on stdout. A failure prints `{ "error": { code, message, details } }` on stderr and exits 1, so it works in scripts, CI and an agent's shell. Install it globally with `npm i -g @nylon-dev/sdk` to type `nylon` instead of `npx -y @nylon-dev/sdk`.

| Command | Does |
|---|---|
| `nylon profiles [--network x,linkedin] [--q text]` | Connected profiles, with the ids posts address |
| `nylon networks [network]` | Limits, media rules and options per network |
| `nylon post --profile <ids> --text <text> [--media <url>]... [--at <iso>]` | Publishes now, or schedules with `--at` |
| `nylon post ... --dry-run` / `nylon validate ...` | Checks the post against every network, publishes nothing |
| `nylon posts [--status scheduled]` | Recent posts |
| `nylon get <postId>` | One post and each network's result |
| `nylon cancel <postId>` / `nylon retry <postId>` | Stop a scheduled post / republish only the failed networks |
| `nylon connect <network> [--redirect-url <url>]` | A link a person opens to connect an account |

`--body '<json>'` sends a whole post body, `--networks '<json>'` per-network overrides, and `--api-key` / `--api-url` override `NYLON_API_KEY` / `NYLON_API_URL`.

<br />

## 📤 Publishing is synchronous

`posts.create` resolves after every target has been attempted, and the result
carries post ids, permalinks and per-target errors rather than a job id to
poll. A carousel to Instagram plus a video to LinkedIn can genuinely take
minutes, which is why publishing calls get their own five-minute timeout.

A post is validated against every addressed network **before anything is
sent**, so an invalid post throws `NylonValidationError` with nothing published
anywhere. Fix and resend without worrying about duplicates.

### Partial failure

A post to four profiles is four independent attempts. Three succeeding while
one fails is a normal outcome, not an edge case:

```ts
if (post.status === 'partially_published') {
  // Retry only the failed targets. Re-sending the whole post through
  // `create` would publish it twice on the ones that already worked.
  await nylon.posts.retry(post.id)
}
```

### Retries cannot double-post

`posts.create` generates an `idempotency_key` for you, which is what makes it
safe for the SDK to retry a network blip: a replay returns the original post
untouched instead of publishing a second time.

Supply your own when the natural key lives in your system, so *your* retries
collapse too:

```ts
await nylon.posts.create({
  profile_ids: [profileId],
  text: 'Your order shipped.',
  idempotency_key: `order-${order.id}`,
})
```

## 🚨 Errors

Every failure is a typed subclass of `NylonError`, so you branch with
`instanceof` rather than on a string. The `code` is stable; the `message` is
written for humans and may change.

```ts
import { NylonValidationError, NylonPaymentRequiredError, NylonRateLimitError } from '@nylon-dev/sdk'

try {
  await nylon.posts.create({ profile_ids: [id], text })
}
catch (error) {
  if (error instanceof NylonValidationError) {
    // Nothing published. `details` names the rule and the network.
    return showToUser(error.details)
  }
  if (error instanceof NylonPaymentRequiredError) {
    // A billing problem, not a user problem — do not prompt them to reconnect.
    return alertBilling()
  }
  if (error instanceof NylonRateLimitError) {
    return retryAfter(error.retryAfter)
  }
  throw error
}
```

| Error | Code | What it means |
| --- | --- | --- |
| `NylonValidationError` | `invalid_request` | Refused before anything was sent |
| `NylonAuthenticationError` | `unauthorized` | Key missing, malformed or revoked |
| `NylonPaymentRequiredError` | `payment_required` | Profile beyond the free allowance |
| `NylonPermissionError` | `forbidden` | Understood and refused |
| `NylonNotFoundError` | `not_found` | No such post, profile or webhook |
| `NylonConflictError` | `conflict` | Conflicts with current state |
| `NylonRateLimitError` | `rate_limited` | Carries `retryAfter` in seconds |
| `NylonUnsupportedError` | `unsupported` | The network cannot do this |
| `NylonPublishError` | `publish_failed` | A network refused it after acceptance |
| `NylonServerError` | `internal_error` | Nylon's side. Safe to retry |
| `NylonConnectionError` | `connection_error` | Never reached the API |
| `NylonTimeoutError` | `timeout` | Exceeded the configured timeout |

Retries are automatic on `429`, `5xx`, timeouts and connection failures —
exponential backoff with full jitter, honouring `Retry-After` when the API
sends one. Only requests that are safe to replay are retried.

## 📄 Pagination

List methods return one page. `listAll` walks the collection, fetching each
page only as you consume it:

```ts
for await (const post of nylon.posts.listAll({ status: 'failed' })) {
  console.log(post.id)   // one page held in memory, not the whole account
}

const everything = await nylon.posts.listAll().all()   // or collect it
```

## 🔏 Webhooks

Publishing is synchronous, so you do not need a webhook for a call you awaited.
They are for outcomes nobody is holding a request open for: a scheduled post
that failed at 03:00, or a profile whose token expired between posts.

```ts
import express from 'express'
import { verifyWebhook, NylonSignatureVerificationError } from '@nylon-dev/sdk'

app.post('/nylon/webhooks', express.raw({ type: 'application/json' }), async (req, res) => {
  let event
  try {
    event = await verifyWebhook({
      payload: req.body,                          // the RAW body
      signature: req.get('Nylon-Signature'),
      secret: process.env.NYLON_WEBHOOK_SECRET,
    })
  }
  catch (error) {
    if (error instanceof NylonSignatureVerificationError) return res.sendStatus(400)
    throw error
  }

  res.sendStatus(200)          // acknowledge first
  await handle(event)          // then do the work
})
```

`verifyWebhook` signs the raw body, checks the timestamp against a 5-minute
tolerance, and compares in constant time. All three matter, and all three are
what hand-rolled verification usually gets wrong:

- **Sign the raw bytes.** A body that has been parsed and re-serialised is the
  same JSON and a different string, and will never match.
- **Check the timestamp**, or a captured delivery can be replayed forever.
- **Compare in constant time**, or you leak the signature a byte at a time.

Nylon retries a delivery seven times over about 32 hours until it gets a 2xx,
so **your handler must be idempotent** — key on `event.id`.

It is a pure function using WebCrypto, so it needs no API key and runs on every
supported runtime.

## 📚 Resources

| | |
| --- | --- |
| `nylon.posts` | `create` `validate` `list` `listAll` `get` `update` `cancel` `retry` |
| `nylon.profiles` | `list` `listAll` `get` `disconnect` `listBoards` |
| `nylon.connections` | `list` `create` |
| `nylon.networks` | `list` |
| `nylon.webhooks` | `list` `create` `get` `update` `delete` `rotateSecret` `test` `listDeliveries` `listAllDeliveries` `verify` |
| `nylon.media` | `list` `listAll` `createFromUrl` `upload` |

`nylon.media.createFromUrl` and `upload` copy files into Nylon's own storage.
That needs media hosting on your Nylon account; where it is off, they throw
`NylonUnsupportedError` (`unsupported`). Posts never need it: pass public URLs in `media`.

### Connecting accounts from your own product

Keep users out of the Nylon dashboard — generate a URL and open it in your app:

```ts
const { connect_url, flow } = await nylon.connections.create({
  network: 'linkedin',
  redirect_url: 'https://app.example.com/settings/social',
})
```

`flow` is `oauth_redirect` for networks that go straight to the provider, and
`nylon_ui` for the three that need something typed in first — Bluesky an app
password, Mastodon a server, DEV.to an API key.

### Network limits, as data

Caption lengths and media rules change when the platforms change them. Read
them at runtime rather than pasting them into your codebase:

```ts
const networks = await nylon.networks.list()
```

## ⚙️ Configuration

```ts
const nylon = new Nylon({
  apiKey: process.env.NYLON_API_KEY,
  baseUrl: 'https://api.nylon.dev',  // the default; NYLON_API_URL also sets it
  timeout: 60_000,          // per request
  publishTimeout: 300_000,  // publishing calls
  maxRetries: 2,            // three attempts
  headers: { 'X-App': 'my-service' },
  fetch: myInstrumentedFetch,
})
```

Per-call overrides, including your own `AbortSignal`:

```ts
await nylon.posts.list({}, { signal: controller.signal, timeout: 5_000 })
```

### Rate limits

120 requests a minute, 30 for publishing, per key. The budget from the most
recent response is on the client, read from the API's own headers:

```ts
nylon.rateLimit   // { limit, remaining, reset: Date } | undefined
```

<a id="types"></a>

## 🧩 Types

Generated from Nylon's OpenAPI specification, so they cannot drift from the
API. Every schema is exported:

```ts
import type { Post, Profile, Network, CreatePostRequest } from '@nylon-dev/sdk'
```

The raw generated `paths`, `components` and `operations` are exported too, for
reaching past the SDK.

## 🆘 Support

- Docs: [docs.nylon.dev/sdk](https://docs.nylon.dev/sdk)
- API reference: [docs.nylon.dev/api-reference](https://docs.nylon.dev/api-reference) (the OpenAPI spec is [`openapi.yaml`](openapi.yaml) in this repository)
- Email: [support@nylon.dev](mailto:support@nylon.dev)
- Website: [nylon.dev](https://www.nylon.dev)

<a id="licence"></a>

<br />

## Licence

MIT © [Nylon](https://www.nylon.dev)
