import type { Page } from './types'

/**
 * A lazy cursor over every page of a list endpoint.
 *
 * Awaiting it gives you the first page, which keeps `await nylon.posts.list()`
 * and `await nylon.posts.listAll()` shaped the same. Iterating it walks the
 * whole collection, fetching each page only when the previous one has been
 * consumed — so a `for await` over a large account holds one page in memory
 * rather than all of them, and a `break` stops the requests.
 */
export interface PagePromise<T> extends Promise<T[]>, AsyncIterable<T> {
  /** Collect everything into one array. Fine for hundreds; think twice at a million. */
  all(): Promise<T[]>
}

const DEFAULT_LIMIT = 100

export const autoPaginate = <T, P extends { limit?: number; offset?: number }>(
  fetchPage: (params: P, signal?: AbortSignal) => Promise<Page<T>>,
  params: P,
): PagePromise<T> => {
  const limit = params.limit ?? DEFAULT_LIMIT

  async function* iterate(): AsyncGenerator<T> {
    let offset = params.offset ?? 0

    for (;;) {
      const page = await fetchPage({ ...params, limit, offset })
      const items = page.data ?? []

      for (const item of items) yield item

      const pagination = page.meta?.pagination

      // `has_more` is the authority when the API sends it. The length check is
      // the backstop: a short page means the collection ran out, and without
      // it a missing `meta` would loop forever re-fetching the last offset.
      if (pagination ? !pagination.has_more : items.length < limit) return
      if (!items.length) return

      offset += items.length
    }
  }

  const all = async () => {
    const collected: T[] = []
    for await (const item of iterate()) collected.push(item)
    return collected
  }

  // A thenable that is also async-iterable. `then` resolves the first page
  // only, so awaiting does not silently pull the whole collection.
  const first = () => fetchPage({ ...params, limit }).then(page => page.data ?? [])

  return {
    then: (onFulfilled, onRejected) => first().then(onFulfilled, onRejected),
    catch: onRejected => first().catch(onRejected),
    finally: onFinally => first().finally(onFinally),
    [Symbol.asyncIterator]: iterate,
    [Symbol.toStringTag]: 'PagePromise',
    all,
  } as PagePromise<T>
}
