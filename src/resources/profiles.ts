import type { NylonClient, RequestOptions } from '../client'
import { autoPaginate, type PagePromise } from '../pagination'
import type { Board, Network, Page, Profile } from '../types'

export type ListProfilesParams = {
  limit?: number
  offset?: number
  /** Networks to include. */
  network?: Network | Network[]
  /** Case-insensitive match against the profile name or handle. */
  q?: string
}

export class Profiles {
  constructor(private readonly client: NylonClient) {}

  /**
   * One page of connected profiles.
   *
   * Profiles carry two independent signals. `status` is about the
   * authorization: `needs_attention` means the user has to reconnect.
   * `suspended` is about your billing, and is yours to fix, not theirs —
   * do not prompt a user to reconnect an account that is merely unpaid.
   */
  async list(params: ListProfilesParams = {}, options?: RequestOptions): Promise<Page<Profile>> {
    return this.client.request<Page<Profile>>({
      method: 'GET',
      path: '/v1/profiles',
      query: {
        ...params,
        // The API takes this as a comma-separated list rather than a repeated
        // key, so it is joined here instead of going through the array branch
        // in the transport.
        network: Array.isArray(params.network) ? params.network.join(',') : params.network,
      },
      ...options,
    })
  }

  /** Every connected profile, fetched a page at a time as you consume it. */
  listAll(params: ListProfilesParams = {}, options?: RequestOptions): PagePromise<Profile> {
    return autoPaginate<Profile, ListProfilesParams>(
      (page, signal) => this.list(page, { ...options, signal }),
      params,
    )
  }

  async get(profileId: string, options?: RequestOptions): Promise<Profile> {
    const response = await this.client.request<{ data: Profile }>({
      method: 'GET',
      path: `/v1/profiles/${encodeURIComponent(profileId)}`,
      ...options,
    })

    return response.data
  }

  /**
   * Disconnect a profile and destroy the credential Nylon holds for it.
   *
   * Irreversible — there is no stored token left to reattach to, so getting
   * the account back means running the connection flow again. It also stops
   * the profile being billed, immediately.
   */
  async disconnect(profileId: string, options?: RequestOptions): Promise<void> {
    await this.client.request<void>({
      method: 'DELETE',
      path: `/v1/profiles/${encodeURIComponent(profileId)}`,
      ...options,
    })
  }

  /** The boards on a Pinterest profile. A pin has to name one. */
  async listBoards(profileId: string, options?: RequestOptions): Promise<Board[]> {
    const response = await this.client.request<{ data: Board[] }>({
      method: 'GET',
      path: `/v1/profiles/${encodeURIComponent(profileId)}/boards`,
      ...options,
    })

    return response.data
  }
}
