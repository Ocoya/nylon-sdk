import { NylonClient, type NylonOptions } from './client'
import { Connections } from './resources/connections'
import { MediaResource } from './resources/media'
import { Networks } from './resources/networks'
import { Posts } from './resources/posts'
import { Profiles } from './resources/profiles'
import { Webhooks } from './resources/webhooks'
import type { RateLimit } from './types'

/**
 * The Nylon API client.
 *
 * ```ts
 * import { Nylon } from '@nylon-dev/sdk'
 *
 * const nylon = new Nylon({ apiKey: process.env.NYLON_API_KEY })
 *
 * const post = await nylon.posts.create({
 *   profile_ids: ['cly7p2q4k0001x8b3f2n9d0aa'],
 *   text: 'Shipping today.',
 * })
 * ```
 *
 * Keep the key server-side. It can publish to every social account your
 * organization has connected, so anything shipped to a browser or a mobile app
 * can be read off it.
 */
export class Nylon {
  /** Create, schedule, inspect, edit, retry and validate posts. */
  readonly posts: Posts
  /** The social profiles connected to this account. */
  readonly profiles: Profiles
  /** Start a connection, and see which networks are available. */
  readonly connections: Connections
  /** What each network accepts, as data rather than as documentation. */
  readonly networks: Networks
  /** Endpoints Nylon calls, their delivery history, and signature verification. */
  readonly webhooks: Webhooks
  /** Getting a file to a URL a network can fetch. */
  readonly media: MediaResource

  private readonly client: NylonClient

  constructor(options: NylonOptions = {}) {
    this.client = new NylonClient(options)
    this.posts = new Posts(this.client)
    this.profiles = new Profiles(this.client)
    this.connections = new Connections(this.client)
    this.networks = new Networks(this.client)
    this.webhooks = new Webhooks(this.client)
    this.media = new MediaResource(this.client)
  }

  /**
   * Your rate limit budget as of the most recent response, or `undefined`
   * before the first request.
   *
   * Read from the API's own headers, so it reflects the server's view rather
   * than a count the SDK keeps. Useful for backing off before you are refused
   * rather than after.
   */
  get rateLimit(): RateLimit | undefined {
    return this.client.rateLimit
  }

  /** The API origin this client is pointed at. */
  get baseUrl(): string {
    return this.client.baseUrl
  }
}
