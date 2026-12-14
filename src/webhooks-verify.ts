import { NylonError } from './errors'
import type { WebhookEventName } from './types'

/** The header Nylon signs every delivery with. */
export const SIGNATURE_HEADER = 'Nylon-Signature'

/** Default clock tolerance, matching what the API documents. */
export const DEFAULT_TOLERANCE_SECONDS = 300

export type WebhookEvent<T = unknown> = {
  id: string
  type: WebhookEventName
  created_at: string
  data: T
}

/** Thrown when a delivery cannot be trusted. Answer the request with a 400. */
export class NylonSignatureVerificationError extends NylonError {
  constructor(message: string) {
    super(message, { code: 'unauthorized' })
  }
}

const encoder = new TextEncoder()

/** Constant-time comparison. A `===` leaks the signature a byte at a time. */
const timingSafeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}

const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer))
  .map(byte => byte.toString(16).padStart(2, '0'))
  .join('')

const parseHeader = (header: string) => {
  const parts: Record<string, string> = {}
  for (const piece of header.split(',')) {
    const [key, value] = piece.split('=').map(part => part.trim())
    if (key && value) parts[key] = value
  }
  return parts
}

const sign = async (secret: string, payload: string) => {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)))
}

/**
 * Verify a webhook delivery and return its parsed event.
 *
 * ```ts
 * app.post('/nylon/webhooks', express.raw({ type: 'application/json' }), async (req, res) => {
 *   const event = await nylon.webhooks.verify({
 *     payload: req.body,                       // the RAW body, not req.body parsed
 *     signature: req.get('Nylon-Signature'),
 *     secret: process.env.NYLON_WEBHOOK_SECRET,
 *   })
 *   res.sendStatus(200)                        // acknowledge first, work after
 * })
 * ```
 *
 * Three things this gets right that hand-rolled verification usually does not,
 * and all three are why it is worth calling rather than reimplementing:
 *
 * - **It signs the raw body.** A body that has been parsed and re-serialised
 *   produces a different string and will never match, even though it is the
 *   same JSON. Pass the bytes your framework received.
 * - **It checks the timestamp.** Without a tolerance, a delivery captured
 *   today can be replayed against you indefinitely.
 * - **It compares in constant time.**
 *
 * Uses WebCrypto, so it runs unchanged on Node 18+, Bun, Deno, Cloudflare
 * Workers and Vercel's edge runtime.
 *
 * @throws {NylonSignatureVerificationError} when the delivery cannot be trusted.
 */
export const verifyWebhook = async <T = unknown>({
  payload,
  signature,
  secret,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
}: {
  /** The raw request body, exactly as received. */
  payload: string | Uint8Array | ArrayBuffer
  /** The `Nylon-Signature` header. */
  signature: string | null | undefined
  /** The endpoint's signing secret, beginning `whsec_`. */
  secret: string
  /** How much clock skew to allow, in seconds. Default 300. */
  toleranceSeconds?: number
}): Promise<WebhookEvent<T>> => {
  if (!signature) {
    throw new NylonSignatureVerificationError(`No ${SIGNATURE_HEADER} header on the request.`)
  }
  if (!secret) {
    throw new NylonSignatureVerificationError('No signing secret supplied.')
  }

  const body = typeof payload === 'string'
    ? payload
    : new TextDecoder().decode(payload instanceof Uint8Array ? payload : new Uint8Array(payload))

  const parts = parseHeader(signature)
  const timestamp = Number(parts.t)

  if (!Number.isFinite(timestamp) || !parts.v1) {
    throw new NylonSignatureVerificationError(
      `Malformed ${SIGNATURE_HEADER} header. Expected "t=<unix seconds>,v1=<hex>".`,
    )
  }

  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) {
    throw new NylonSignatureVerificationError(
      `Timestamp outside the ${toleranceSeconds}s tolerance. `
      + 'The delivery is too old to trust, or this machine\'s clock is wrong.',
    )
  }

  const expected = await sign(secret, `${timestamp}.${body}`)

  if (!timingSafeEqual(parts.v1, expected)) {
    throw new NylonSignatureVerificationError(
      'Signature does not match. Check you are signing the raw request body, '
      + 'and that this secret is the endpoint\'s current one — rotating has no overlap window.',
    )
  }

  try {
    return JSON.parse(body) as WebhookEvent<T>
  }
  catch {
    throw new NylonSignatureVerificationError('Signature verified but the body was not valid JSON.')
  }
}
