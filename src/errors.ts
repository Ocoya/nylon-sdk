import type { ErrorCode, ErrorDetail } from './types'

/**
 * Every failure the SDK raises.
 *
 * The API returns one envelope — `{ error: { code, message, details? } }` —
 * with `code` documented as the stable thing to branch on and `message`
 * written for humans and free to change. That distinction is the whole design
 * here: `code` is a typed union, and each code gets a subclass so a caller can
 * branch with `instanceof` instead of comparing strings.
 */
export class NylonError extends Error {
  /** The stable identifier to branch on. */
  readonly code: ErrorCode | 'connection_error' | 'timeout'
  /** HTTP status, when the failure came back from the API at all. */
  readonly status?: number
  /** Per-field or per-network breakdown, when the failure has one. */
  readonly details?: ErrorDetail[]
  /** The API's request id, when one was returned. Quote it to support. */
  readonly requestId?: string

  constructor(message: string, options: {
    code: ErrorCode | 'connection_error' | 'timeout'
    status?: number
    details?: ErrorDetail[]
    requestId?: string
    cause?: unknown
  }) {
    super(message, { cause: options.cause })
    this.name = new.target.name
    this.code = options.code
    this.status = options.status
    this.details = options.details
    this.requestId = options.requestId
  }
}

/** The key is missing, malformed, or has been revoked. */
export class NylonAuthenticationError extends NylonError {}

/**
 * A connected profile is beyond the free allowance and billing is not active.
 *
 * Deliberately its own class. It looks like an account problem and is not one:
 * nothing is wrong with the user's social account, so prompting them to
 * reconnect sends them round a loop that cannot help. Fix it in billing.
 */
export class NylonPaymentRequiredError extends NylonError {}

/** The request was understood and refused. */
export class NylonPermissionError extends NylonError {}

/** No such post, profile or webhook. */
export class NylonNotFoundError extends NylonError {}

/**
 * The request was rejected before anything was sent.
 *
 * For a post this is the good failure: Nylon validates against every addressed
 * network first, so nothing published anywhere and `details` names the rule and
 * the network. Fix and resend without worrying about duplicates.
 */
export class NylonValidationError extends NylonError {}

/** The request conflicts with the current state, e.g. testing a disabled endpoint. */
export class NylonConflictError extends NylonError {}

/** The network cannot do what was asked of it. */
export class NylonUnsupportedError extends NylonError {}

/** Too many requests. `retryAfter` is seconds, from the API's own header. */
export class NylonRateLimitError extends NylonError {
  readonly retryAfter?: number

  constructor(message: string, options: ConstructorParameters<typeof NylonError>[1] & { retryAfter?: number }) {
    super(message, options)
    this.retryAfter = options.retryAfter
  }
}

/**
 * A network refused the post after Nylon had already accepted it.
 *
 * Distinct from a validation error because the post may have published
 * *somewhere*. Read the per-target results before retrying anything.
 */
export class NylonPublishError extends NylonError {}

/** Something broke on Nylon's side. Safe to retry. */
export class NylonServerError extends NylonError {}

/** The request never reached the API — DNS, TLS, a dropped socket. */
export class NylonConnectionError extends NylonError {}

/** The request exceeded the configured timeout. */
export class NylonTimeoutError extends NylonError {}

const BY_CODE: Record<string, typeof NylonError> = {
  invalid_request: NylonValidationError,
  unauthorized: NylonAuthenticationError,
  payment_required: NylonPaymentRequiredError,
  forbidden: NylonPermissionError,
  not_found: NylonNotFoundError,
  conflict: NylonConflictError,
  rate_limited: NylonRateLimitError,
  unsupported: NylonUnsupportedError,
  publish_failed: NylonPublishError,
  internal_error: NylonServerError,
}

/**
 * Builds the right subclass from a response.
 *
 * Falls back on status, then on a bare NylonError: a proxy or a gateway can
 * answer where the API would have, and a 502 of HTML should still arrive as a
 * typed error rather than a JSON parse failure.
 */
export const errorFromResponse = ({ status, body, requestId, retryAfter }: {
  status: number
  body: unknown
  requestId?: string
  retryAfter?: number
}): NylonError => {
  const envelope = (body as { error?: { code?: string; message?: string; details?: ErrorDetail[] } })?.error
  const code = envelope?.code
    ?? (status === 401 ? 'unauthorized'
      : status === 402 ? 'payment_required'
        : status === 403 ? 'forbidden'
          : status === 404 ? 'not_found'
            : status === 409 ? 'conflict'
              : status === 429 ? 'rate_limited'
                : status >= 500 ? 'internal_error'
                  : 'invalid_request')

  const message = envelope?.message || `Nylon API request failed with status ${status}.`
  const Constructor = BY_CODE[code] ?? NylonError

  return new Constructor(message, {
    code: code as ErrorCode,
    status,
    details: envelope?.details,
    requestId,
    ...(Constructor === NylonRateLimitError ? { retryAfter } : {}),
  } as ConstructorParameters<typeof NylonError>[1])
}
