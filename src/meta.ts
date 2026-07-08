/**
 * Cube.js extended-metadata fetching + types.
 *
 * Framework-free. The Cube.js client's own `meta()` method does not support the
 * `?extended` query parameter (which carries join information), so the extended
 * meta is fetched directly. This module owns the response shape + a cookie-
 * authed fetcher + the shared TanStack Query defaults, so every caller
 * (tenant/org/product) reads one annotated shape.
 */

// Mirrors the app's `PublishStatus` ('draft' | 'published'); inlined to keep
// this package framework-free.
export type PublishStatus = 'draft' | 'published'

export interface ExtendedCubeJoin {
  name: string
  sql: string
  relationship: string
}

export interface ExtendedCubeMember {
  name: string
  type: string
  title: string
  shortTitle: string
  aggType?: string
  primaryKey?: boolean
}

export interface ExtendedCube {
  name: string
  title: string
  description?: string
  type?: string
  public?: boolean
  measures: ExtendedCubeMember[]
  dimensions: ExtendedCubeMember[]
  segments: Array<{ name: string, title: string, shortTitle: string }>
  joins?: ExtendedCubeJoin[]
  connectedComponent?: number
  /** Custom metadata set in DynamicDataModel.js cube definitions */
  meta?: {
    id?: string
    organizationId?: string
    tenantId?: string
    publishStatus?: PublishStatus
    [key: string]: unknown
  }
}

export interface ExtendedMeta {
  cubes: ExtendedCube[]
}

/**
 * Shared TanStack Query defaults for Cube extended meta. Meta rarely changes, so
 * it's cached aggressively (15 min stale / 1 h gc) and not refetched on focus.
 * Callers spread these into their `useQuery` options.
 */
export const CUBE_META_QUERY_DEFAULTS = {
  staleTime: 15 * 60 * 1000,
  gcTime: 60 * 60 * 1000,
  refetchOnWindowFocus: false,
  retry: 2,
} as const

/**
 * Fetch extended Cube.js metadata (`?extended`) from a proxy URL using cookie
 * auth (`credentials: 'include'`). The URL already encodes the scope
 * (tenant/org/product) — this is a thin, shared fetcher + shape guard.
 */
export async function fetchExtendedMeta(url: string): Promise<ExtendedMeta> {
  const response = await fetch(url, { credentials: 'include' })
  if (!response.ok) {
    throw new Error(`Cube meta fetch failed: ${response.status}`)
  }
  return response.json() as Promise<ExtendedMeta>
}
