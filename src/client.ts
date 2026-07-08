/**
 * Cube.js client factory.
 *
 * Framework-free. Builds a real `@cubejs-client/core` client whose request URL
 * and Bearer token are resolved at **request time** (via the deferred
 * transport), so a client can be constructed before the tenant/org id or the
 * auth session have resolved. No watches, no lifecycle hooks.
 *
 * Nuxt/Vue composables wrap this with their reactive id + session sources.
 */

import cube from '@cubejs-client/core'
import type { CubeApi } from '@cubejs-client/core'
import { createDeferredApiUrlTransport } from './transport'

export interface CreateCubeClientOptions {
  /**
   * Resolves the current Cube.js proxy base URL (no trailing slash) at request
   * time. Return null when the id isn't known yet — the transport throws a
   * clear error only if a request actually fires before it resolves.
   */
  resolveApiUrl: () => string | null
  /**
   * Returns the current bearer token, or undefined/empty when no session yet.
   * Called on every request.
   */
  getToken: () => string | undefined
  /** Per-request fetch timeout in ms (default 60s). */
  fetchTimeout?: number
}

/**
 * Create a Cube.js client bound to the supplied URL + token resolvers.
 *
 * Both the transport's authorization and the client's apiToken are wired to
 * `getToken`, so requests carry the freshest bearer token once the session
 * hydrates. The `apiUrl` passed to `cube()` is a placeholder — the deferred
 * transport shadows it per request via {@link resolveApiUrl}.
 */
export function createCubeClient(options: CreateCubeClientOptions): CubeApi {
  const fetchTimeout = options.fetchTimeout ?? 60_000

  const transport = createDeferredApiUrlTransport({
    authorization: () => {
      const token = options.getToken()
      return token ? `Bearer ${token}` : undefined
    },
    resolveApiUrl: options.resolveApiUrl,
    fetchTimeout,
  })

  return cube(async () => {
    const token = options.getToken()
    return token ? `Bearer ${token}` : ''
  }, {
    // Placeholder only — the deferred transport resolves the real URL per request.
    apiUrl: 'http://deferred-api-url.invalid',
    transport,
  }) as CubeApi
}
