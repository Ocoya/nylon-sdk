import type { NylonClient, RequestOptions } from '../client'
import type { Network } from '../types'

/**
 * What one network accepts, as data.
 *
 * Worth reading at runtime rather than hard-coding: these limits change when
 * the platforms change them, and a copy pasted into your codebase is wrong
 * from the next release onwards.
 */
export type NetworkCapabilities = {
  network: Network
  label: string
  [capability: string]: unknown
}

export class Networks {
  constructor(private readonly client: NylonClient) {}

  /** Every network, with its limits and capabilities. */
  async list(options?: RequestOptions): Promise<NetworkCapabilities[]> {
    const response = await this.client.request<{ data: NetworkCapabilities[] }>({
      method: 'GET',
      path: '/v1/networks',
      ...options,
    })

    return response.data
  }
}
