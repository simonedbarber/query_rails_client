import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import {
  fetchExtendedMeta,
  CUBE_META_QUERY_DEFAULTS,
  type ExtendedMeta,
} from './meta'

describe('CUBE_META_QUERY_DEFAULTS', () => {
  it('caches aggressively and avoids focus refetches', () => {
    expect(CUBE_META_QUERY_DEFAULTS).toEqual({
      staleTime: 15 * 60 * 1000,
      gcTime: 60 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 2,
    })
  })
})

describe('fetchExtendedMeta', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  it('GETs the supplied URL with cookie credentials and returns the parsed meta', async () => {
    const meta: ExtendedMeta = {
      cubes: [
        {
          name: 'Orders',
          title: 'Orders',
          measures: [{ name: 'count', type: 'sum', title: 'Count', shortTitle: 'Count' }],
          dimensions: [],
          segments: [],
        },
      ],
    }
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(meta),
    } as Response)

    const result = await fetchExtendedMeta(
      'https://api.example.com/api/tenants/t1/proxies/cube/v1/meta?extended',
    )

    expect(result).toEqual(meta)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://api.example.com/api/tenants/t1/proxies/cube/v1/meta?extended',
    )
    expect(fetchSpy.mock.calls[0][1]).toEqual({ credentials: 'include' })
  })

  it('throws including the status when the response is not ok', async () => {
    fetchSpy.mockResolvedValue({ ok: false, status: 502 } as Response)

    await expect(
      fetchExtendedMeta('https://api.example.com/api/tenants/t1/proxies/cube/v1/meta?extended'),
    ).rejects.toThrow(/502/)
  })
})
