import { describe, it, expect } from 'vitest'

import {
  normalizeApiUrl,
  buildCubeProxyUrl,
  DEFAULT_API_BASE_URL,
} from './url'

describe('normalizeApiUrl', () => {
  it('strips a single trailing slash', () => {
    expect(normalizeApiUrl('https://api.example.com/')).toBe('https://api.example.com')
  })

  it('leaves a url without a trailing slash unchanged', () => {
    expect(normalizeApiUrl('https://api.example.com')).toBe('https://api.example.com')
  })

  it('falls back to the local-dev default when undefined', () => {
    expect(normalizeApiUrl(undefined)).toBe(DEFAULT_API_BASE_URL)
  })

  it('falls back to the local-dev default when null', () => {
    expect(normalizeApiUrl(null)).toBe(DEFAULT_API_BASE_URL)
  })

  it('exposes the local-dev default as the NestJS API origin', () => {
    expect(DEFAULT_API_BASE_URL).toBe('http://localhost:3001')
  })
})

describe('buildCubeProxyUrl', () => {
  const base = 'https://api.example.com'

  it('routes to the organization proxy when scope is org and orgId is present', () => {
    expect(buildCubeProxyUrl(base, 'org', { tenantId: 't1', orgId: 'o9' }))
      .toBe(`${base}/api/organizations/o9/proxies/cube`)
  })

  it('falls back to the tenant proxy when scope is org but orgId is missing', () => {
    expect(buildCubeProxyUrl(base, 'org', { tenantId: 't1' }))
      .toBe(`${base}/api/tenants/t1/proxies/cube`)
  })

  it('falls back to the tenant proxy when orgId is explicitly null', () => {
    expect(buildCubeProxyUrl(base, 'org', { tenantId: 't1', orgId: null }))
      .toBe(`${base}/api/tenants/t1/proxies/cube`)
  })

  it('routes to the tenant proxy when scope is tenant (ignores an orgId even if supplied)', () => {
    expect(buildCubeProxyUrl(base, 'tenant', { tenantId: 't1', orgId: 'o9' }))
      .toBe(`${base}/api/tenants/t1/proxies/cube`)
  })

  it('does not append a trailing slash (raw-SQL callers append /cubesql)', () => {
    expect(buildCubeProxyUrl(base, 'tenant', { tenantId: 't1' })).not.toMatch(/\/$/)
  })
})
