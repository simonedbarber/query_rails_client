import { describe, it, expect } from 'vitest'
import type { CubeApi } from '@cubejs-client/core'

import { createCubeClient } from './client'

// CubeApi.transport is protected at the type level but present at runtime. This
// is the exact transport instance cubejs reads `apiUrl`/`authorization` from on
// every request (HttpTransport builds `${apiUrl}/${method}` per call), so
// asserting on it is a faithful proxy for the request-time wiring — without
// depending on cross-fetch hoisting or firing a real network request.
type DeferredTransport = {
  apiUrl: string
  authorization: string | undefined
  fetchTimeout: number | undefined
}

function transportOf(client: CubeApi): DeferredTransport {
  return (client as unknown as { transport: DeferredTransport }).transport
}

describe('createCubeClient — surface', () => {
  it('returns a CubeApi exposing the standard query methods', () => {
    const client = createCubeClient({
      resolveApiUrl: () => 'https://cube.proxy/api/tenants/t1/proxies/cube',
      getToken: () => 'tok',
    })

    expect(typeof client.load).toBe('function')
    expect(typeof client.meta).toBe('function')
    expect(typeof client.sql).toBe('function')
  })
})

describe('createCubeClient — request-time URL wiring', () => {
  it('attaches a deferred transport that resolves apiUrl at access time', () => {
    const client = createCubeClient({
      resolveApiUrl: () => 'https://cube.proxy/api/tenants/t1/proxies/cube',
      getToken: () => 'tok',
    })

    expect(transportOf(client).apiUrl).toBe('https://cube.proxy/api/tenants/t1/proxies/cube')
  })

  it('never surfaces the construction-time placeholder URL', () => {
    const client = createCubeClient({
      resolveApiUrl: () => 'https://real.example.com',
      getToken: () => 'tok',
    })

    expect(transportOf(client).apiUrl).not.toContain('deferred')
    expect(transportOf(client).apiUrl).toBe('https://real.example.com')
  })

  it('re-resolves apiUrl on each access so scope can change between requests', () => {
    let url = 'https://cube.proxy/api/tenants/t1/proxies/cube'
    const client = createCubeClient({ resolveApiUrl: () => url, getToken: () => 'tok' })
    const transport = transportOf(client)

    expect(transport.apiUrl).toBe('https://cube.proxy/api/tenants/t1/proxies/cube')

    url = 'https://cube.proxy/api/organizations/o9/proxies/cube'
    expect(transport.apiUrl).toBe('https://cube.proxy/api/organizations/o9/proxies/cube')
  })

  it('throws a clear error when apiUrl is accessed before it resolves', () => {
    const client = createCubeClient({ resolveApiUrl: () => null, getToken: () => 'tok' })

    expect(() => transportOf(client).apiUrl).toThrow(/not yet available/)
  })
})

describe('createCubeClient — request-time token wiring', () => {
  it('wires getToken into the transport authorization as a Bearer header', () => {
    const client = createCubeClient({
      resolveApiUrl: () => 'https://cube.proxy/api/tenants/t1/proxies/cube',
      getToken: () => 'abc123',
    })

    expect(transportOf(client).authorization).toBe('Bearer abc123')
  })

  it('re-resolves the token on each access so session hydration is picked up', () => {
    let token: string | undefined
    const client = createCubeClient({
      resolveApiUrl: () => 'https://cube.proxy/api/tenants/t1/proxies/cube',
      getToken: () => token,
    })
    const transport = transportOf(client)

    expect(transport.authorization).toBeUndefined()

    token = 'first'
    expect(transport.authorization).toBe('Bearer first')

    token = 'second'
    expect(transport.authorization).toBe('Bearer second')
  })
})

describe('createCubeClient — options', () => {
  it('forwards fetchTimeout to the underlying transport (default 60s)', () => {
    const explicit = createCubeClient({
      resolveApiUrl: () => 'https://a.example.com',
      getToken: () => 'tok',
      fetchTimeout: 12_000,
    })
    expect(transportOf(explicit).fetchTimeout).toBe(12_000)
  })
})
