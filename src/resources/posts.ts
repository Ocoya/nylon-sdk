import type { NylonClient, RequestOptions } from '../client'
import { autoPaginate, type PagePromise } from '../pagination'
import type { CreatePostRequest, Network, Page, Post, PostStatus } from '../types'

export type ListPostsParams = {
  limit?: number
  offset?: number
  status?: PostStatus
  network?: Network
  profile_id?: string
  created_after?: string
  created_before?: string
}

export type UpdatePostRequest = Partial<Pick<CreatePostRequest, 'text' | 'media' | 'link' | 'title' | 'thread'>> & {
  scheduled_at?: string | null
  profile_ids?: string[]
}

export type ValidateResult = {
  valid: boolean
  errors?: { network: Network; profile_id?: string; code: string; message: string }[]
  warnings?: { code: string; message: string }[]
}

/**
 * A random idempotency key.
 *
 * `crypto.randomUUID` is present in Node 18+, Deno, Bun, workers and browsers.
 * The fallback is only for an exotic runtime without WebCrypto; it is not
 * cryptographically strong, but an idempotency key does not need to be — it
 * needs to be unique, and it is scoped to one organization.
 */
const idempotencyKey = () => {
  const webCrypto = globalThis.crypto
  if (webCrypto?.randomUUID) return webCrypto.randomUUID()
  return `nylon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export class Posts {
  constructor(private readonly client: NylonClient) {}

  /**
   * Publish or schedule a post.
   *
   * Publishing is synchronous: the promise resolves after every target has
   * been attempted, and the result carries post ids, permalinks and per-target
   * errors rather than a job id to poll.
   *
   * A post is validated against every addressed network before anything is
   * sent, so an invalid post throws `NylonValidationError` with nothing
   * published anywhere.
   *
   * ### Retries and double-publishing
   *
   * An `idempotency_key` is generated for you if you do not supply one, which
   * is what makes this call safe to retry: a replay returns the original post
   * untouched instead of publishing twice. Supply your own when the natural
   * key lives in your system — an order id, a campaign id — so that *your*
   * retries collapse too, not just the SDK's.
   */
  async create(body: CreatePostRequest, options?: RequestOptions): Promise<Post> {
    const payload = {
      ...body,
      idempotency_key: body.idempotency_key ?? idempotencyKey(),
    }

    const response = await this.client.request<{ data: Post }>({
      method: 'POST',
      path: '/v1/posts',
      body: payload,
      // Safe precisely because of the key above. Without one this would have
      // to be false: a network blip after the post published, followed by a
      // retry, is how the same thing goes out twice.
      retryable: true,
      timeout: options?.timeout ?? this.client.publishTimeout,
      ...options,
    })

    return response.data
  }

  /**
   * Check a post without publishing it.
   *
   * The same validation `create` runs, with nothing sent. Worth putting in
   * your own test suite: it catches a caption that is too long for one of the
   * networks you address before a customer does.
   */
  async validate(body: CreatePostRequest, options?: RequestOptions): Promise<ValidateResult> {
    const response = await this.client.request<{ data: ValidateResult }>({
      method: 'POST',
      path: '/v1/validate',
      body,
      // No side effect, so a retry costs nothing.
      retryable: true,
      ...options,
    })

    return response.data
  }

  /** One page of posts, newest first. Filters combine with AND. */
  async list(params: ListPostsParams = {}, options?: RequestOptions): Promise<Page<Post>> {
    return this.client.request<Page<Post>>({
      method: 'GET',
      path: '/v1/posts',
      query: params,
      ...options,
    })
  }

  /**
   * Every post matching the filters, as an async iterable.
   *
   * Pages are fetched as you consume them, so `for await` over a hundred
   * thousand posts holds one page in memory rather than all of them.
   */
  listAll(params: ListPostsParams = {}, options?: RequestOptions): PagePromise<Post> {
    return autoPaginate<Post, ListPostsParams>(
      (page, signal) => this.list(page, { ...options, signal }),
      params,
    )
  }

  async get(postId: string, options?: RequestOptions): Promise<Post> {
    const response = await this.client.request<{ data: Post }>({
      method: 'GET',
      path: `/v1/posts/${encodeURIComponent(postId)}`,
      ...options,
    })

    return response.data
  }

  /** Edit a scheduled post. A post that has already published cannot be edited. */
  async update(postId: string, body: UpdatePostRequest, options?: RequestOptions): Promise<Post> {
    const response = await this.client.request<{ data: Post }>({
      method: 'PATCH',
      path: `/v1/posts/${encodeURIComponent(postId)}`,
      body,
      ...options,
    })

    return response.data
  }

  /** Cancel a scheduled post. */
  async cancel(postId: string, options?: RequestOptions): Promise<void> {
    await this.client.request<void>({
      method: 'DELETE',
      path: `/v1/posts/${encodeURIComponent(postId)}`,
      ...options,
    })
  }

  /**
   * Retry the targets of a post that failed.
   *
   * Only the failed ones. This is the right way to handle a
   * `partially_published` post — re-sending the whole post through `create`
   * would publish it a second time on the targets that already succeeded.
   */
  async retry(
    postId: string,
    params: { target_ids?: string[] } = {},
    options?: RequestOptions,
  ): Promise<Post> {
    const response = await this.client.request<{ data: Post }>({
      method: 'POST',
      path: `/v1/posts/${encodeURIComponent(postId)}/retry`,
      body: params,
      // Safe to replay: a target that has already published is excluded
      // server-side whatever the request asks for, so a duplicate retry cannot
      // double-post. An exhausted retry is refused with a conflict, not a
      // second publish.
      retryable: true,
      timeout: options?.timeout ?? this.client.publishTimeout,
      ...options,
    })

    return response.data
  }
}
