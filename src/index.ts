/**
 * @query_rails/client
 *
 * The embedded-BI client for the QueryRails platform. Framework-free TypeScript
 * that owns the data-access layer shared by the web app (and, eventually,
 * embedded consumers): scope-aware Cube proxy URL resolution, a deferred-
 * resolution Cube.js client factory, and extended-meta fetching.
 *
 * Today this covers the Cube data-access surface:
 *  - `buildCubeProxyUrl` / `normalizeApiUrl` — scope-aware proxy + API-origin resolution
 *  - `createCubeClient` (+ `createDeferredApiUrlTransport`) — request-time URL/token client
 *  - `fetchExtendedMeta` / `CUBE_META_QUERY_DEFAULTS` — extended meta fetch + query defaults
 *  - `ExtendedCube` / `ExtendedMeta` — the annotated meta response shape
 *
 * Framework bindings (Nuxt/Vue composables like `useCubeApi`, `useCubeMeta`,
 * the `useCubeClient` facade) live in the consuming app and wrap these
 * primitives with reactive id + session sources. Optional UI components will be
 * added in a later phase.
 *
 * @module @query_rails/client
 */

export {
  normalizeApiUrl,
  buildCubeProxyUrl,
  DEFAULT_API_BASE_URL,
  type CubeScope,
} from './url'

export { createCubeClient, type CreateCubeClientOptions } from './client'

export {
  createDeferredApiUrlTransport,
  type DeferredApiUrlTransportOptions,
} from './transport'

export {
  fetchExtendedMeta,
  CUBE_META_QUERY_DEFAULTS,
  type ExtendedMeta,
  type ExtendedCube,
  type ExtendedCubeMember,
  type ExtendedCubeJoin,
  type PublishStatus,
} from './meta'
