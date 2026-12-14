import type { NylonClient, RequestOptions } from '../client'
import { autoPaginate, type PagePromise } from '../pagination'
import type { Page, Webhook, WebhookDelivery, WebhookEventName, WebhookWithSecret } from '../types'
import { verifyWebhook } from '../webhooks-verify'

export type CreateWebhookRequest = {
  url: string
  description?: string | null
  /**
   * Which events to receive. Omit, or send an empty array, to receive
   * everything — including event types Nylon adds later. A named subset stays
   * exactly that subset forever.
   */
  events?: WebhookEventName[]
}

export type UpdateWebhookRequest = Partial<CreateWebhookRequest> & {
  /** Set back to `active` to re-enable an endpoint Nylon disabled. */
  status?: 'active' | 'disabled'
}

export type ListDeliveriesParams = {
  limit?: number
  offset?: number
  status?: 'delivered' | 'pending' | 'failed'
  event?: WebhookEventName
}

export class Webhooks {
  constructor(private readonly client: NylonClient) {}

  /**
   * Verify a delivery and return its parsed event.
   *
   * Exposed here so the whole webhook story is in one place, but it is a pure
   * function — it makes no request and needs no API key, so you can call
   * `verifyWebhook` directly from a receiver that has no client.
   */
  verify = verifyWebhook

  async list(options?: RequestOptions): Promise<Webhook[]> {
    const response = await this.client.request<{ data: Webhook[] }>({
      method: 'GET',
      path: '/v1/webhooks',
      ...options,
    })

    return response.data
  }

  /**
   * Register an endpoint.
   *
   * The signing secret is returned **once**, on the `secret` field of the
   * result. Store it before you drop the response — there is no way to read it
   * back, only to rotate it.
   */
  async create(body: CreateWebhookRequest, options?: RequestOptions): Promise<WebhookWithSecret> {
    const response = await this.client.request<{ data: WebhookWithSecret }>({
      method: 'POST',
      path: '/v1/webhooks',
      body,
      ...options,
    })

    return response.data
  }

  async get(webhookId: string, options?: RequestOptions): Promise<Webhook> {
    const response = await this.client.request<{ data: Webhook }>({
      method: 'GET',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}`,
      ...options,
    })

    return response.data
  }

  async update(webhookId: string, body: UpdateWebhookRequest, options?: RequestOptions): Promise<Webhook> {
    const response = await this.client.request<{ data: Webhook }>({
      method: 'PATCH',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}`,
      body,
      ...options,
    })

    return response.data
  }

  /** Delete the endpoint and its entire delivery history. Cannot be undone. */
  async delete(webhookId: string, options?: RequestOptions): Promise<void> {
    await this.client.request<void>({
      method: 'DELETE',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}`,
      ...options,
    })
  }

  /**
   * Issue a new signing secret, returned once on the result.
   *
   * There is no overlap window: the previous secret stops working the moment
   * this resolves, so deploy the new one before the next delivery arrives.
   */
  async rotateSecret(webhookId: string, options?: RequestOptions): Promise<WebhookWithSecret> {
    const response = await this.client.request<{ data: WebhookWithSecret }>({
      method: 'POST',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}/secret`,
      ...options,
    })

    return response.data
  }

  /**
   * Send a real, signed test event and report what came back.
   *
   * The fastest way to prove a receiver works: it exercises the same signing
   * and delivery path as a live event, so a passing test means your signature
   * check is right. A disabled endpoint refuses it — re-enable first.
   */
  async test(webhookId: string, options?: RequestOptions): Promise<WebhookDelivery> {
    const response = await this.client.request<{ data: WebhookDelivery }>({
      method: 'POST',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}/test`,
      ...options,
    })

    return response.data
  }

  /** One page of deliveries to an endpoint, newest first. */
  async listDeliveries(
    webhookId: string,
    params: ListDeliveriesParams = {},
    options?: RequestOptions,
  ): Promise<Page<WebhookDelivery>> {
    return this.client.request<Page<WebhookDelivery>>({
      method: 'GET',
      path: `/v1/webhooks/${encodeURIComponent(webhookId)}/deliveries`,
      query: params,
      ...options,
    })
  }

  /** Every delivery to an endpoint, fetched a page at a time. */
  listAllDeliveries(
    webhookId: string,
    params: ListDeliveriesParams = {},
    options?: RequestOptions,
  ): PagePromise<WebhookDelivery> {
    return autoPaginate<WebhookDelivery, ListDeliveriesParams>(
      (page, signal) => this.listDeliveries(webhookId, page, { ...options, signal }),
      params,
    )
  }
}
