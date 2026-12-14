import type { components } from './generated/openapi'

/**
 * The public types, aliased out of the generated schema.
 *
 * Nothing here is hand-written structure — every alias points into
 * `components['schemas']`, so regenerating from `openapi.yaml` propagates a
 * field change into the SDK's surface and breaks the build rather than letting
 * the two drift apart quietly.
 *
 * The aliases exist because `components['schemas']['Post']` is not a name
 * anyone wants in an editor tooltip or a doc example.
 */
type Schemas = components['schemas']

/** A network Nylon publishes to. */
export type Network = Schemas['Network']

/** The stable identifier on every API failure. Branch on this, never on the message. */
export type ErrorCode = NonNullable<Schemas['Error']['code']>
export type ErrorDetail = Schemas['ErrorDetail']

export type Pagination = Schemas['Pagination']
export type Warning = Schemas['Warning']

// Posts
export type Post = Schemas['Post']
export type PostTarget = Schemas['PostTarget']
export type PostStatus = NonNullable<Post['status']>
export type PostType = NonNullable<Post['post_type']>
export type CreatePostRequest = Schemas['CreatePostRequest']
export type MediaInput = Schemas['MediaInput']
export type LinkInput = Schemas['LinkInput']

// Profiles
export type Profile = Schemas['Profile']
export type Board = Schemas['Board']

// Webhooks
export type Webhook = Schemas['Webhook']
export type WebhookWithSecret = Schemas['WebhookWithSecret']
export type WebhookEventName = Schemas['WebhookEvent']
export type WebhookDelivery = Schemas['WebhookDelivery']

// Media
export type Media = Schemas['Media']

/** A page of results, plus the pagination metadata the API returns alongside it. */
export type Page<T> = {
  data: T[]
  meta?: { pagination?: Pagination }
}

/** What the API reports about your current rate limit budget, from response headers. */
export type RateLimit = {
  /** Requests allowed in the current window. */
  limit: number
  /** Requests left in it. */
  remaining: number
  /** When the window resets, as a Date. */
  reset: Date
}
