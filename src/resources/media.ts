import type { NylonClient, RequestOptions } from '../client'
import { autoPaginate, type PagePromise } from '../pagination'
import type { Media, Page } from '../types'

export class MediaResource {
  constructor(private readonly client: NylonClient) {}

  /** Files Nylon is hosting for this account, newest first. */
  async list(params: { limit?: number; offset?: number } = {}, options?: RequestOptions): Promise<Page<Media>> {
    return this.client.request<Page<Media>>({
      method: 'GET',
      path: '/v1/media',
      query: params,
      ...options,
    })
  }

  listAll(params: { limit?: number; offset?: number } = {}, options?: RequestOptions): PagePromise<Media> {
    return autoPaginate<Media, { limit?: number; offset?: number }>(
      (page, signal) => this.list(page, { ...options, signal }),
      params,
    )
  }

  /**
   * Copy a URL into Nylon's storage and get back one Nylon hosts.
   *
   * Worth doing whenever the original is signed, expiring or slow. A post
   * scheduled for next week is fetched *next week*, by which time a signed S3
   * URL has usually expired — hosting it now turns that into Nylon's problem
   * rather than a failed publish.
   *
   * The file starts `temporary` and is deleted after seven days unless a post
   * using it publishes, at which point it is kept.
   */
  async createFromUrl(url: string, options?: RequestOptions): Promise<Media> {
    const response = await this.client.request<{ data: Media }>({
      method: 'POST',
      path: '/v1/media',
      body: { url },
      ...options,
    })

    return response.data
  }

  /**
   * Upload bytes directly. Up to 4 MB.
   *
   * The cap is the serverless request body limit, not a policy — anything
   * larger has to go straight to storage, which `@vercel/blob`'s client upload
   * drives against `POST /v1/media/uploads`.
   */
  async upload(
    file: Uint8Array | ArrayBuffer | Blob,
    params: { contentType: string },
    options?: RequestOptions,
  ): Promise<Media> {
    const body = file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : file

    const response = await this.client.request<{ data: Media }>({
      method: 'POST',
      path: '/v1/media',
      body,
      headers: { 'Content-Type': params.contentType, ...options?.headers },
      ...options,
    })

    return response.data
  }
}
