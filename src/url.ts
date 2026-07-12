/**
 * Cube.js proxy URL helpers.
 *
 * Framework-free. The single source of truth for resolving the scope-aware
 * Cube proxy base URL (tenant vs org) and normalising the NestJS API origin.
 */

/** Default origin used when no API URL is configured (local dev). */
export const DEFAULT_API_BASE_URL = 'http://localhost:3001'

/**
 * Normalise a configured API URL: strip a trailing slash and fall back to the
 * local-dev origin when absent. Centralised so every Cube caller resolves the
 * same base.
 */
export function normalizeApiUrl(url?: string | null): string {
  return (url?.replace(/\/$/, '')) ?? DEFAULT_API_BASE_URL
}

// NOTE: the legacy tenant/org proxy builder (`buildCubeProxyUrl`) is GONE. Cube no
// longer compiles per tenant/org — compile-scope isolation (Workstream G) removed
// the `/api/tenants/:t/proxies/cube` and `/api/organizations/:o/proxies/cube`
// endpoints. Cube now compiles PER data source (`source_{id}`) and PER product
// (`product_{id}`); the base URL is a function of BOTH the route context
// (tenant vs org) and the concrete compile scope. `buildScopedCubeBase` below is
// the sole replacement (mirrors the web app's `useCubeScopeUrls`).

/** Cube compile scope discriminator, mirrored from the API's chart DTO. */
export type CubeScopeType = 'data_source' | 'product'

/**
 * A concrete, executable compile scope. `all` (browse-only) is handled by the
 * picker/explorer — it never reaches URL resolution because execution always
 * resolves a concrete member scope first.
 */
export interface CubeScopeDescriptor {
  type: CubeScopeType
  id: string
}

/** Route context that decides whether a `product` scope uses the org or tenant proxy. */
export type CubeRouteScope = 'tenant' | 'org'

export interface CubeScopeIds {
  tenantId: string
  orgId?: string | null
}

/**
 * Build the scope-aware Cube proxy base URL (no trailing `/cubesql`).
 *
 * `data_source` always resolves to the tenant source proxy (data-source modeling
 * is a tenant concept). `product` resolves to the org product proxy when we're in
 * an org route context WITH a resolved org id, otherwise the tenant product proxy
 * (tenant consumer / producer preview, or org id briefly unresolved mid-hydration).
 *
 *  - `data_source`:                `…/api/tenants/:tenantId/data-sources/:id/proxies/cube`
 *  - `product` (tenant route):     `…/api/tenants/:tenantId/products/:id/proxies/cube`
 *  - `product` (org route + orgId):`…/api/organizations/:orgId/products/:id/cube` (no `/proxies`)
 *
 * Raw-`fetch` SQL callers append `/cubesql`; the Cube.js client points at this
 * base directly via the deferred transport.
 */
export function buildScopedCubeBase(
  apiBase: string,
  routeScope: CubeRouteScope,
  ids: CubeScopeIds,
  scope: CubeScopeDescriptor,
): string {
  if (scope.type === 'data_source') {
    return `${apiBase}/api/tenants/${ids.tenantId}/data-sources/${scope.id}/proxies/cube`
  }
  // product
  if (routeScope === 'org' && ids.orgId) {
    return `${apiBase}/api/organizations/${ids.orgId}/products/${scope.id}/cube`
  }
  return `${apiBase}/api/tenants/${ids.tenantId}/products/${scope.id}/proxies/cube`
}
