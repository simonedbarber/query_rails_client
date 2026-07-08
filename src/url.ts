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

/** Access scope the BI backend serves Cube.js from. */
export type CubeScope = 'tenant' | 'org'

/**
 * Build the scope-aware Cube proxy base URL (no trailing `/cubesql`).
 *
 * - `org` scope with a resolved org id → `/api/organizations/<orgId>/proxies/cube`
 * - otherwise (tenant scope, or org id unresolved mid-hydration) →
 *   `/api/tenants/<tenantId>/proxies/cube`
 *
 * Raw-`fetch` SQL callers append `/cubesql`; the Cube.js client points at this
 * base directly via the deferred transport.
 */
export function buildCubeProxyUrl(
  apiBase: string,
  scope: CubeScope,
  ids: { tenantId: string, orgId?: string | null },
): string {
  if (scope === 'org' && ids.orgId) {
    return `${apiBase}/api/organizations/${ids.orgId}/proxies/cube`
  }
  return `${apiBase}/api/tenants/${ids.tenantId}/proxies/cube`
}
