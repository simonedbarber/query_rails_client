import { describe, it, expect } from 'vitest'

import { createDeferredApiUrlTransport } from './transport'

describe('createDeferredApiUrlTransport — apiUrl', () => {
  it('resolves apiUrl from the supplied resolver on each access', () => {
    let url = 'https://a.example.com'
    const transport = createDeferredApiUrlTransport({
      authorization: () => 'Bearer x',
      resolveApiUrl: () => url,
    })

    expect(transport.apiUrl).toBe('https://a.example.com')

    url = 'https://b.example.com'
    expect(transport.apiUrl).toBe('https://b.example.com')
  })

  it('throws a clear error when apiUrl is read before it resolves', () => {
    const transport = createDeferredApiUrlTransport({
      authorization: () => 'Bearer x',
      resolveApiUrl: () => null,
    })

    expect(() => transport.apiUrl).toThrow(/not yet available/)
  })

  it('uses the placeholder only as a construction-time seed (never returned)', () => {
    const transport = createDeferredApiUrlTransport({
      authorization: () => undefined,
      resolveApiUrl: () => 'https://real.example.com',
    })

    expect(transport.apiUrl).not.toContain('deferred-apiurl')
    expect(transport.apiUrl).toBe('https://real.example.com')
  })
})

describe('createDeferredApiUrlTransport — authorization', () => {
  it('resolves authorization from the supplied resolver on each access', () => {
    let token = 'one'
    const transport = createDeferredApiUrlTransport({
      authorization: () => `Bearer ${token}`,
      resolveApiUrl: () => 'https://a.example.com',
    })

    expect(transport.authorization).toBe('Bearer one')

    token = 'two'
    expect(transport.authorization).toBe('Bearer two')
  })

  it('surfaces undefined authorization verbatim when no session is available', () => {
    const transport = createDeferredApiUrlTransport({
      authorization: () => undefined,
      resolveApiUrl: () => 'https://a.example.com',
    })

    expect(transport.authorization).toBeUndefined()
  })
})

describe('createDeferredApiUrlTransport — options', () => {
  it('forwards fetchTimeout to the underlying HttpTransport', () => {
    const transport = createDeferredApiUrlTransport({
      authorization: () => undefined,
      resolveApiUrl: () => 'https://a.example.com',
      fetchTimeout: 12_000,
    })

    expect(transport.fetchTimeout).toBe(12_000)
  })

  it('defaults fetchTimeout to undefined when not supplied', () => {
    const transport = createDeferredApiUrlTransport({
      authorization: () => undefined,
      resolveApiUrl: () => 'https://a.example.com',
    })

    expect(transport.fetchTimeout).toBeUndefined()
  })
})
