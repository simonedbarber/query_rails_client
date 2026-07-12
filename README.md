# @query_rails/client

Framework-free TypeScript data-access layer for the [QueryRails](https://github.com/simonedbarber/query_rails) embedded-BI platform. It owns the scope-aware Cube.js proxy resolution, a deferred-resolution Cube.js client factory, extended-metadata fetching, and the Cube-SQL → extended-REST reverse transform — the primitives the web app (and future embedded consumers) wrap with reactive framework bindings.

- **No framework coupling.** Pure TypeScript — no Nuxt, Vue, React, Prisma, or ZenStack imports.
- **Request-time resolution.** The Cube.js client's request URL and Bearer token are resolved *on each request* via caller-supplied resolvers, so a client can be constructed before the tenant/org id or auth session have hydrated.
- **Runtime dependencies:** [`@cubejs-client/core`](https://github.com/cube-js/cube.js) and [`@polyglot-sql/sdk`](https://www.npmjs.com/package/@polyglot-sql/sdk) (loaded lazily — its WASM parser is only initialized on first use of the SQL reverse transform).

> **Scope.** This is the QueryRails-ecosystem client. The compile-scoped proxy URL scheme (`/api/tenants/:t/data-sources/:id/proxies/cube`, `/api/tenants/:t/products/:id/proxies/cube`, `/api/organizations/:o/products/:id/cube`) and cookie-auth meta fetch match the QueryRails NestJS API. It is not a generic BI client.

## Install

```bash
pnpm add @query_rails/client
# or
npm install @query_rails/client
```

Requires Node >= 20 and `@cubejs-client/core` as a peer (bundled as a regular dependency here).

## API

### URL resolution

```ts
import {
  normalizeApiUrl,
  buildScopedCubeBase,
  type CubeScopeDescriptor,
  type CubeRouteScope,
} from '@query_rails/client'

const base = normalizeApiUrl(process.env.API_URL) // strips trailing slash, defaults to http://localhost:3001

// compile-scope-aware proxy base (no trailing /cubesql)
const proxy = buildScopedCubeBase(
  base,
  'org',                                  // route context: 'tenant' | 'org'
  { tenantId: 't1', orgId: 'o9' },        // route ids
  { type: 'product', id: 'p42' },         // concrete compile scope
)
// => '<base>/api/organizations/o9/products/p42/cube'
```

`buildScopedCubeBase(apiBase, routeScope, ids, scope)` reflects QueryRails' per-source / per-product Cube compile isolation (the legacy per-tenant/org `buildCubeProxyUrl` was removed):

- `data_source` scope → `…/api/tenants/:tenantId/data-sources/:id/proxies/cube`
- `product` scope, org route with a resolved `orgId` → `…/api/organizations/:orgId/products/:id/cube`
- `product` scope, tenant route (or org id unresolved) → `…/api/tenants/:tenantId/products/:id/proxies/cube`

Raw-`fetch` SQL callers append `/cubesql`; the Cube.js client points at this base directly.

### Cube-SQL → extended-REST reverse transform

```ts
import { decomposeForExplorer, analyzeSqlStructure, extractSeriesColumns } from '@query_rails/client'

// Turn a Cube SQL string + extended meta into an explorer-ready REST query shape
const model = await decomposeForExplorer(sql, meta)
const shape = analyzeSqlStructure(sql)
const series = extractSeriesColumns(sql)
```

These parse Cube SQL (via the lazily-initialized `@polyglot-sql/sdk` WASM parser — no network) back into the extended-REST query shape the explorer/chart layer consumes.

### Cube.js client factory

```ts
import { createCubeClient } from '@query_rails/client'

const client = createCubeClient({
  // resolved on EVERY request — return null to signal "not ready yet"
  resolveApiUrl: () => `${base}/api/tenants/${tenantId}/proxies/cube`,
  // current bearer token, or undefined when no session
  getToken: () => session.value?.token,
  // optional per-request fetch timeout (default 60s)
  fetchTimeout: 60_000,
})

const resultSet = await client.load({ measures: ['Orders.count'] })
```

`createCubeClient` builds a real `@cubejs-client/core` client whose request URL and Bearer token are resolved at request time via the deferred transport. If a request fires before `resolveApiUrl` returns a value, the transport throws a clear error rather than hitting a placeholder URL.

### Extended meta

The Cube.js client's own `meta()` does not support the `?extended` query parameter (which carries join information), so extended meta is fetched directly:

```ts
import { fetchExtendedMeta, CUBE_META_QUERY_DEFAULTS, type ExtendedMeta } from '@query_rails/client'

const meta: ExtendedMeta = await fetchExtendedMeta(`${proxy}/v1/meta?extended`)

// shared TanStack Query defaults for callers that cache meta
// { staleTime: 15m, gcTime: 1h, refetchOnWindowFocus: false, retry: 2 }
useQuery({ queryKey: ['cube-meta'], queryFn: () => fetchExtendedMeta(url), ...CUBE_META_QUERY_DEFAULTS })
```

`fetchExtendedMeta` uses cookie auth (`credentials: 'include'`) and throws an error including the HTTP status on a non-2xx response.

### Deferred transport (advanced)

```ts
import { createDeferredApiUrlTransport } from '@query_rails/client'

const transport = createDeferredApiUrlTransport({
  authorization: () => `Bearer ${token.value}`,
  resolveApiUrl: () => `${base}/api/tenants/${tenantId.value}/proxies/cube`,
  fetchTimeout: 30_000,
})
```

The low-level transport that `createCubeClient` builds on. Wraps Cube.js's `HttpTransport` so `apiUrl` is resolved from a caller-supplied function at request time instead of construction time.

## Exports

| Symbol | Kind | Module |
|---|---|---|
| `normalizeApiUrl`, `DEFAULT_API_BASE_URL` | fn, const | `url` |
| `buildScopedCubeBase` | fn | `url` |
| `CubeScopeType`, `CubeScopeDescriptor`, `CubeRouteScope`, `CubeScopeIds` | types | `url` |
| `decomposeForExplorer`, `analyzeSqlStructure`, `extractSeriesColumns` | fn | `sql-to-rest` |
| `ExplorerModel`, `RestQueryShape`, `InlineMeasure`, `InlineDimension`, `SqlShape`, `SeriesColumn`, `Grain`, `AggFn` | types | `sql-to-rest` |
| `createCubeClient`, `CreateCubeClientOptions` | fn, type | `client` |
| `createDeferredApiUrlTransport`, `DeferredApiUrlTransportOptions` | fn, type | `transport` |
| `fetchExtendedMeta`, `CUBE_META_QUERY_DEFAULTS` | fn, const | `meta` |
| `ExtendedMeta`, `ExtendedCube`, `ExtendedCubeMember`, `ExtendedCubeJoin`, `PublishStatus` | types | `meta` |

## Framework bindings

This package deliberately ships no framework code. Reactive wrappers (e.g. Nuxt `useCubeApi`, `useCubeMeta`, the `useCubeClient` facade) live in the consuming app and feed reactive id + session sources into these primitives.

## Develop

```bash
pnpm install
pnpm build      # tsc -> dist/
pnpm test       # vitest run
pnpm typecheck  # tsc --noEmit
```

Tests are co-located as `*.test.ts` (excluded from the published `dist/`).

## License

[MIT](./LICENSE)
