/**
 * Deferred API URL Transport for Cube.js
 *
 * Wraps cube.js's `HttpTransport` so the `apiUrl` is resolved from a
 * caller-supplied function at **request time**, not at construction time.
 *
 * This lets a client be built before the tenant/org ID is known (e.g. before the
 * auth session has hydrated). The transport throws a clear error if the URL is
 * still unresolvable when a request fires.
 *
 * No watches, no lifecycle hooks — the cube.js client's own request flow calls
 * `this.apiUrl` (a getter) each time, and the getter delegates to the caller's
 * `resolveApiUrl`.
 */

import { HttpTransport } from '@cubejs-client/core'

export interface DeferredApiUrlTransportOptions {
  /**
   * Returns the current Bearer authorization header value, or undefined if
   * none is available yet. Called on every request.
   */
  authorization: () => string | undefined
  /**
   * Resolves the current Cube.js API base URL (no trailing slash). Called on
   * every request. Return null if the URL is not yet resolvable — the
   * transport will throw a clear error in that case.
   */
  resolveApiUrl: () => string | null
  /**
   * Forwarded to the base HttpTransport.
   */
  fetchTimeout?: number
}

/**
 * Transport that defers `apiUrl` resolution to request time.
 *
 * Usage:
 * ```ts
 * const transport = createDeferredApiUrlTransport({
 *   authorization: () => `Bearer ${token.value}`,
 *   resolveApiUrl: () => `${base}/api/tenants/${tenantId.value}/proxies/cube`,
 * })
 * const client = cube(() => '', { transport, apiUrl: 'placeholder' })
 * ```
 */
export function createDeferredApiUrlTransport(options: DeferredApiUrlTransportOptions): HttpTransport {
  // Base HttpTransport requires an apiUrl string at construction — we pass a
  // placeholder, then shadow it with a getter that calls resolveApiUrl on each
  // access. HttpTransport's request/requestStream read `this.apiUrl` per call,
  // so the getter runs for every HTTP request.
  const transport = new HttpTransport({
    authorization: '',
    apiUrl: 'http://deferred-apiurl.invalid',
    headers: {},
    fetchTimeout: options.fetchTimeout,
  })

  Object.defineProperty(transport, 'apiUrl', {
    configurable: true,
    enumerable: true,
    get() {
      const url = options.resolveApiUrl()
      if (!url) {
        throw new Error('[cubeTransport] apiUrl not yet available — Cube.js request fired before tenant/org id resolved')
      }
      return url
    },
  })

  Object.defineProperty(transport, 'authorization', {
    configurable: true,
    enumerable: true,
    get() {
      return options.authorization()
    },
  })

  return transport
}
