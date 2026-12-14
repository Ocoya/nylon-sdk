import { NylonConnectionError, NylonError, NylonRateLimitError, NylonTimeoutError, errorFromResponse } from './errors'
import type { RateLimit } from './types'

export type NylonOptions = {
  /**
   * Your Nylon API key. Begins with `nylon_live_`.
   *
   * Defaults to `process.env.NYLON_API_KEY` where an environment exists. Keep
   * it server-side: a key can publish to every social account your
   * organization has connected.
   */
  apiKey?: string
  /**
   * Override the API base URL. Defaults to `process.env.NYLON_API_URL`, then
   * `https://api.nylon.dev`. A trailing `/v1` is accepted and ignored, so
   * `https://www.app.nylon.dev/api/v1` works as well.
   */
  baseUrl?: string
  /**
   * How long a single request may take, in milliseconds. Default 60s.
   *
   * Publishing is synchronous and a carousel to Instagram plus a video to
   * LinkedIn genuinely can take minutes, so `posts.create` and `posts.retry`
   * use `publishTimeout` instead.
   */
  timeout?: number
  /** Timeout for calls that publish. Default 5 minutes. */
  publishTimeout?: number
  /** How many times to retry a failed request. Default 2 (three attempts). */
  maxRetries?: number
  /** Extra headers on every request. */
  headers?: Record<string, string>
  /** Supply your own fetch — for tests, proxies, or a runtime without a global. */
  fetch?: typeof globalThis.fetch
}

export type RequestOptions = {
  /** Abort this request from your own controller. Combined with the timeout. */
  signal?: AbortSignal
  /** Override the client's timeout for this call. */
  timeout?: number
  /** Per-call header overrides. */
  headers?: Record<string, string>
  /** Override the retry count for this call. */
  maxRetries?: number
}

type InternalRequest = RequestOptions & {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  path: string
  query?: Record<string, unknown>
  body?: unknown
  /**
   * Whether a retry of this exact request is safe.
   *
   * GET and DELETE are idempotent by definition. A POST is not, unless the
   * request carries something that makes the server collapse a replay — which
   * for posts is `idempotency_key`. See `resources/posts.ts`.
   */
  retryable?: boolean
}

const DEFAULT_BASE_URL = 'https://api.nylon.dev'
const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504])

const readEnv = (name: string): string | undefined => {
  // Guarded rather than assumed: this package runs in workers and browsers
  // where `process` does not exist, and a bare reference throws on import.
  try {
    return typeof process !== 'undefined' ? process.env?.[name] : undefined
  }
  catch {
    return undefined
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * How long to wait before attempt `n`.
 *
 * `Retry-After` wins whenever the server sent one — it knows when the window
 * resets and we do not. Otherwise exponential with full jitter, because a
 * fleet that all retried on the same schedule would rebuild the spike that
 * caused the 429.
 */
const backoffMs = (attempt: number, retryAfterSeconds?: number) => {
  if (retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)) {
    return Math.min(retryAfterSeconds * 1000, 60_000)
  }
  const ceiling = Math.min(500 * 2 ** attempt, 8_000)
  return Math.random() * ceiling
}

/**
 * Read the rate limit from response headers, or nothing if they are absent.
 *
 * The presence check is load-bearing: `Number(null)` is `0`, and `0` is finite,
 * so converting first reported a confident `remaining: 0` on any response
 * without the headers — a proxy error, a non-API host, a test stub. A caller
 * backing off on that would wait forever for a budget that was never spent.
 */
const parseRateLimit = (headers: Headers): RateLimit | undefined => {
  const raw = {
    limit: headers.get('RateLimit-Limit'),
    remaining: headers.get('RateLimit-Remaining'),
    reset: headers.get('RateLimit-Reset'),
  }
  if (raw.limit === null || raw.remaining === null) return undefined

  const limit = Number(raw.limit)
  const remaining = Number(raw.remaining)
  const reset = raw.reset === null ? Number.NaN : Number(raw.reset)
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return undefined

  return {
    limit,
    remaining,
    // The API sends seconds until the window resets (as the spec says), not a
    // timestamp. Reading it as a timestamp put every reset in January 1970.
    // A value that can only be a unix time is still accepted, for proxies that
    // rewrite the header the other way.
    reset: new Date(!Number.isFinite(reset)
      ? Date.now()
      : reset > 1_000_000_000 ? reset * 1000 : Date.now() + reset * 1000),
  }
}

/**
 * Lifts a flattened list envelope back under `meta`.
 *
 * The OpenAPI specification — the contract customers read — documents list
 * responses as `{ data, meta: { pagination, warning } }`, and the route
 * handlers build exactly that. The API's shared response assembler then
 * *spreads* it, so what goes over the wire is `{ data, pagination, warning }`.
 *
 * The API was corrected to nest it, so this is a no-op against a current
 * deployment. It stays because one SDK version may talk to an older one, and
 * a client that silently lost pagination against a stale deployment would be a
 * worse failure than a few lines of tolerance. Tests cover both shapes.
 */
const normalizeEnvelope = <T>(body: T): T => {
  if (!body || typeof body !== 'object') return body

  const envelope = body as { data?: unknown; meta?: Record<string, unknown>; pagination?: unknown; warning?: unknown }
  if (!('data' in envelope)) return body
  if (envelope.pagination === undefined && envelope.warning === undefined) return body

  return {
    ...envelope,
    meta: {
      ...(envelope.pagination !== undefined ? { pagination: envelope.pagination } : {}),
      ...(envelope.warning !== undefined ? { warning: envelope.warning } : {}),
      // A nested meta, if the API ever sends one, is the authority.
      ...(envelope.meta ?? {}),
    },
  } as T
}

/** Shared transport. The resource classes are thin wrappers over `request`. */
export class NylonClient {
  readonly baseUrl: string
  private readonly apiKey: string
  private readonly timeout: number
  readonly publishTimeout: number
  private readonly maxRetries: number
  private readonly headers: Record<string, string>
  private readonly fetchImpl: typeof globalThis.fetch

  /** The rate limit reported by the most recent response, if any. */
  rateLimit?: RateLimit

  constructor(options: NylonOptions = {}) {
    const apiKey = options.apiKey ?? readEnv('NYLON_API_KEY')

    if (!apiKey) {
      throw new NylonError(
        'No Nylon API key. Pass `new Nylon({ apiKey })`, or set NYLON_API_KEY in the environment. '
        + 'Create a key at https://www.app.nylon.dev/api.',
        { code: 'unauthorized' },
      )
    }

    const fetchImpl = options.fetch ?? globalThis.fetch

    if (typeof fetchImpl !== 'function') {
      throw new NylonError(
        'No global fetch. Use Node 18 or newer, or pass your own with `new Nylon({ fetch })`.',
        { code: 'connection_error' },
      )
    }

    this.apiKey = apiKey
    // Paths carry `/v1`, so a base that already ends in it would double it.
    this.baseUrl = (options.baseUrl ?? readEnv('NYLON_API_URL') ?? DEFAULT_BASE_URL)
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/v1$/, '')
    this.timeout = options.timeout ?? 60_000
    this.publishTimeout = options.publishTimeout ?? 300_000
    this.maxRetries = options.maxRetries ?? 2
    this.headers = options.headers ?? {}
    // Bound: an unbound `globalThis.fetch` throws "Illegal invocation" in the
    // browser and in undici once it is off the global object.
    this.fetchImpl = fetchImpl.bind(globalThis)
  }

  async request<T>(options: InternalRequest): Promise<T> {
    const url = new URL(`${this.baseUrl}${options.path}`)

    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value === undefined || value === null) continue
      // Repeated key rather than a comma list: that is what the API's array
      // parameters expect, and a profile name could contain a comma.
      if (Array.isArray(value)) value.forEach(item => url.searchParams.append(key, String(item)))
      else url.searchParams.set(key, String(value))
    }

    const maxRetries = options.maxRetries ?? this.maxRetries
    // GET and DELETE are idempotent by definition. A POST is only retryable
    // when the caller says so, which for `posts.create` means it carries an
    // `idempotency_key` — without one, a retry of a request that actually
    // succeeded would publish the post a second time.
    const retryable = options.retryable ?? (options.method === 'GET' || options.method === 'DELETE')

    for (let attempt = 0; ; attempt++) {
      const outcome = await this.attempt<T>(url, options)

      if (outcome.ok) return outcome.value

      const canRetry = retryable
        && attempt < maxRetries
        && this.isRetryable(outcome.error)

      if (!canRetry) throw outcome.error

      await sleep(backoffMs(attempt, outcome.error instanceof NylonRateLimitError ? outcome.error.retryAfter : undefined))
    }
  }

  /** One attempt, with every failure mode reduced to a typed error. */
  private async attempt<T>(url: URL, options: InternalRequest): Promise<{ ok: true; value: T } | { ok: false; error: NylonError }> {
    let response: Response

    try {
      response = await this.send(url, options)
    }
    catch (caught) {
      return { ok: false, error: this.transportError(caught) }
    }

    this.rateLimit = parseRateLimit(response.headers) ?? this.rateLimit

    if (response.ok) {
      try {
        return {
          ok: true,
          value: response.status === 204 ? (undefined as T) : normalizeEnvelope(await this.parse<T>(response)),
        }
      }
      catch (caught) {
        return { ok: false, error: this.transportError(caught) }
      }
    }

    return {
      ok: false,
      error: errorFromResponse({
        status: response.status,
        body: await this.parse<unknown>(response).catch(() => undefined),
        requestId: response.headers.get('x-request-id') ?? undefined,
        retryAfter: response.headers.has('Retry-After') ? Number(response.headers.get('Retry-After')) : undefined,
      }),
    }
  }

  /**
   * Whether another attempt could plausibly succeed.
   *
   * A timeout counts: a slow publish that we gave up on may well complete next
   * time, and the caller opted into retries. A 4xx that is not a rate limit
   * does not — it will fail identically, and retrying only delays the error.
   */
  private isRetryable(error: NylonError) {
    if (error instanceof NylonConnectionError || error instanceof NylonTimeoutError) return true
    return error.status !== undefined && RETRYABLE_STATUS.has(error.status)
  }

  private async send(url: URL, options: InternalRequest): Promise<Response> {
    const timeout = options.timeout ?? this.timeout
    const controller = new AbortController()
    const onAbort = () => controller.abort(options.signal?.reason)

    // Composed by hand rather than with AbortSignal.any, which is not in Node
    // 18 — the version this package claims to support.
    if (options.signal) {
      if (options.signal.aborted) onAbort()
      else options.signal.addEventListener('abort', onAbort, { once: true })
    }

    const timer = setTimeout(() => controller.abort(new NylonTimeoutError(
      `Nylon request timed out after ${timeout}ms.`,
      { code: 'timeout' },
    )), timeout)

    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
    const isBinary = options.body instanceof Uint8Array || options.body instanceof ArrayBuffer

    try {
      return await this.fetchImpl(url.toString(), {
        method: options.method,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'application/json',
          ...(options.body !== undefined && !isFormData && !isBinary
            ? { 'Content-Type': 'application/json' }
            : {}),
          ...this.headers,
          ...options.headers,
        },
        body: options.body === undefined
          ? undefined
          : isFormData || isBinary
            ? (options.body as BodyInit)
            : JSON.stringify(options.body),
      })
    }
    finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }
  }

  /**
   * A 502 from a proxy is HTML, not JSON, and a body that fails to parse must
   * still surface as a typed error rather than a SyntaxError from deep inside
   * the SDK.
   */
  private async parse<T>(response: Response): Promise<T> {
    const text = await response.text()
    if (!text) return undefined as T

    try {
      return JSON.parse(text) as T
    }
    catch {
      throw new NylonError(
        `Nylon returned a response that was not JSON (status ${response.status}).`,
        { code: 'internal_error', status: response.status },
      )
    }
  }

  private transportError(caught: unknown): NylonError {
    if (caught instanceof NylonError) return caught

    // An abort carries our timeout error as its reason when the timer fired,
    // and the caller's reason when they aborted.
    const reason = (caught as { name?: string })?.name === 'AbortError'
      ? (caught as { cause?: unknown }).cause
      : undefined
    if (reason instanceof NylonTimeoutError) return reason
    if ((caught as { name?: string })?.name === 'AbortError') {
      return new NylonTimeoutError('Nylon request was aborted.', { code: 'timeout', cause: caught })
    }

    return new NylonConnectionError(
      `Could not reach the Nylon API: ${(caught as Error)?.message ?? 'unknown error'}`,
      { code: 'connection_error', cause: caught },
    )
  }
}
