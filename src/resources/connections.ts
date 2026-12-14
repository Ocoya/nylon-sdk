import type { NylonClient, RequestOptions } from '../client'
import type { Network } from '../types'

export type Connection = {
  network: Network
  label: string
  available: boolean
  reason?: string | null
}

export type ConnectionStart = {
  network: Network
  /**
   * Open this in the customer's browser.
   *
   * It carries no credential of its own — it is opened by a signed-in Nylon
   * user, and that session is what authorizes the connection.
   */
  connect_url: string
  /**
   * `oauth_redirect` goes straight to the provider. `nylon_ui` lands in Nylon
   * first, because the network needs something typed in rather than a redirect
   * — Bluesky an app password, Mastodon a server, DEV.to an API key.
   */
  flow: 'oauth_redirect' | 'nylon_ui'
}

export class Connections {
  constructor(private readonly client: NylonClient) {}

  /** Which networks this account can connect, and why any cannot. */
  async list(options?: RequestOptions): Promise<Connection[]> {
    const response = await this.client.request<{ data: Connection[] }>({
      method: 'GET',
      path: '/v1/connections',
      ...options,
    })

    return response.data
  }

  /**
   * Get the URL to send a customer to so they can connect an account.
   *
   * This is how you keep users out of the Nylon dashboard: open `connect_url`
   * in your own product and set `redirect_url` to bring them back. Running it
   * against an account that already exists reconnects it rather than
   * duplicating it.
   */
  async create(
    params: { network: Network | string; redirect_url?: string | null },
    options?: RequestOptions,
  ): Promise<ConnectionStart> {
    const response = await this.client.request<{ data: ConnectionStart }>({
      method: 'POST',
      path: '/v1/connections',
      body: params,
      // Returns a URL and changes nothing, so a replay is harmless.
      retryable: true,
      ...options,
    })

    return response.data
  }
}
