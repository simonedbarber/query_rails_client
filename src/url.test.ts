import { describe, it, expect } from 'vitest'

import { buildScopedCubeBase, normalizeApiUrl, DEFAULT_API_BASE_URL } from './url.js'

const API = 'https://api.example.com'

describe('buildScopedCubeBase — matches the web useCubeScopeUrls scheme', () => {
  it('data_source → tenant source proxy', () => {
    expect(buildScopedCubeBase(API, 'tenant', { tenantId: 't1' }, { type: 'data_source', id: 'ds1' }))
      .toBe(`${API}/api/tenants/t1/data-sources/ds1/proxies/cube`)
  })

  it('data_source ignores org route (data-source modeling is a tenant concept)', () => {
    expect(buildScopedCubeBase(API, 'org', { tenantId: 't1', orgId: 'o1' }, { type: 'data_source', id: 'ds1' }))
      .toBe(`${API}/api/tenants/t1/data-sources/ds1/proxies/cube`)
  })

  it('product on a tenant route → tenant product proxy', () => {
    expect(buildScopedCubeBase(API, 'tenant', { tenantId: 't1' }, { type: 'product', id: 'p1' }))
      .toBe(`${API}/api/tenants/t1/products/p1/proxies/cube`)
  })

  it('product on an org route WITH orgId → org product proxy (no /proxies)', () => {
    expect(buildScopedCubeBase(API, 'org', { tenantId: 't1', orgId: 'o1' }, { type: 'product', id: 'p1' }))
      .toBe(`${API}/api/organizations/o1/products/p1/cube`)
  })

  it('product on an org route with UNRESOLVED orgId → tenant product proxy fallback', () => {
    expect(buildScopedCubeBase(API, 'org', { tenantId: 't1', orgId: null }, { type: 'product', id: 'p1' }))
      .toBe(`${API}/api/tenants/t1/products/p1/proxies/cube`)
  })
})

describe('normalizeApiUrl', () => {
  it('strips a trailing slash', () => {
    expect(normalizeApiUrl('https://api.example.com/')).toBe('https://api.example.com')
  })
  it('falls back to the local-dev origin when absent', () => {
    expect(normalizeApiUrl()).toBe(DEFAULT_API_BASE_URL)
    expect(normalizeApiUrl(null)).toBe(DEFAULT_API_BASE_URL)
  })
})
