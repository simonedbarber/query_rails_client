/**
 * Lazy polyglot SQL parser glue for `@query_rails/client`.
 *
 * MIRRORS the agents `lib/polyglot-sql-parser` parse helpers (`parseStatement` /
 * `findFirstAggregate`) that the Cube-SQL → extended-REST transform depends on,
 * but loads `@polyglot-sql/sdk` (a Rust/Wasm SQLGlot port) via a **memoized
 * dynamic import** — never a top-level import. Browser bundles that never call
 * the transform therefore pay ZERO wasm cost; the SDK (and its one-time wasm
 * `init()`) loads only when a parse entry point is first awaited.
 *
 * Dialect note: **Cube SQL is always Postgres-wire** — the Cube SQL API presents
 * a Postgres protocol regardless of the underlying source, so the transform's
 * parse passes all use `'postgresql'`. The `SqlDialect` param is kept for
 * signature fidelity with the agents parser.
 *
 * @module sql-parser
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The lazily-imported SDK module shape (type-only — erased, no runtime load). */
type Sdk = typeof import('@polyglot-sql/sdk')

let sdkPromise: Promise<Sdk> | null = null
let loaded: Sdk | null = null

/**
 * Load + wasm-init the polyglot SDK once (memoized). Safe to await repeatedly —
 * subsequent calls resolve the same promise. The dynamic `import()` keeps the
 * wasm out of any bundle that never reaches the transform.
 */
export async function loadPolyglot(): Promise<Sdk> {
  if (!sdkPromise) {
    sdkPromise = import('@polyglot-sql/sdk').then(async (m) => {
      await m.init()
      loaded = m
      return m
    })
  }
  return sdkPromise
}

/**
 * The already-loaded SDK, for the synchronous AST helpers. Every public transform
 * entry point awaits `parseStatement`/`loadPolyglot` first, so the SDK is always
 * resolved by the time these helpers run; throws otherwise to fail loudly rather
 * than silently mis-parse.
 */
export function polyglot(): Sdk {
  if (!loaded) throw new Error('[sql-parser] polyglot SDK not loaded — await loadPolyglot()/parseStatement() first')
  return loaded
}

// ─── Dialects ─────────────────────────────────────────────────────────────────

/** The 4-value dialect surface (Cube SQL always uses `postgresql`). */
export type SqlDialect = 'postgresql' | 'mysql' | 'sqlite' | 'transactsql'

// ─── Parse helpers ────────────────────────────────────────────────────────────

/**
 * Parse a full SQL statement; returns the FIRST statement's AST node, or null on
 * parse failure. Never throws — both a polyglot `{ success: false }` result and a
 * thrown error map to null (callers treat null as "could not parse").
 */
export async function parseStatement(sql: string, dialect: SqlDialect = 'postgresql'): Promise<any> {
  try {
    const sdk = await loadPolyglot()
    const dialectMap: Record<SqlDialect, Sdk['Dialect'][keyof Sdk['Dialect']]> = {
      postgresql: sdk.Dialect.PostgreSQL,
      mysql: sdk.Dialect.MySQL,
      sqlite: sdk.Dialect.SQLite,
      transactsql: sdk.Dialect.TSQL,
    }
    const result = sdk.parse(sql, dialectMap[dialect])
    if (!result.success || !Array.isArray(result.ast) || result.ast.length === 0) return null
    return (result.ast[0] as any) ?? null
  }
  catch {
    return null
  }
}

// ─── Node-level AST walkers ───────────────────────────────────────────────────

export type AggFn = 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max' | null

/** Node types polyglot uses for aggregate calls: the typed keys plus the generic
 *  `aggregate_function` (exotic named aggregates like JSON_AGG). Unsupported stats
 *  (STDDEV, VARIANCE, …) surface as their OWN type keys — absent here → skipped. */
const AGGREGATE_TYPES: ReadonlySet<string> = new Set([
  'sum', 'avg', 'min', 'max', 'count', 'aggregate_function',
])

/**
 * Return the outermost aggregate's normalised name (sum/avg/count/count_distinct/
 * min/max), or null for none / unsupported aggregates — and for `MEASURE(...)`,
 * which polyglot models as a generic `function`, NOT an aggregate. Uses
 * `ast.findAll` (full pre-order recursion) and returns the FIRST aggregate that
 * normalises to a recognised function (document order → `[0]` is the outermost).
 */
export function findFirstAggregate(node: any): AggFn {
  if (!node) return null
  const { ast } = polyglot()
  const aggs = ast.findAll(node, (n: any) => AGGREGATE_TYPES.has(ast.getExprType(n)))
  for (const agg of aggs) {
    const fn = normaliseAggregate(agg)
    if (fn) return fn
  }
  return null
}

/** Normalise a polyglot aggregate node to `AggFn`. Typed aggregates surface as the
 *  type key (`sum`/`avg`/`min`/`max`/`count`); generic ones as `aggregate_function`
 *  with a `.name`. `count` + `distinct` → `count_distinct`. */
function normaliseAggregate(agg: any): AggFn {
  const { ast } = polyglot()
  const type = ast.getExprType(agg)
  const data = ast.getExprData(agg) as { distinct?: boolean, name?: string | null }
  if (type === 'count') return data.distinct ? 'count_distinct' : 'count'
  if (type === 'sum' || type === 'avg' || type === 'min' || type === 'max') return type
  if (type === 'aggregate_function') {
    const name = String(data.name ?? '').toLowerCase()
    if (name === 'count') return data.distinct ? 'count_distinct' : 'count'
    if (name === 'sum' || name === 'avg' || name === 'min' || name === 'max') return name
  }
  return null
}
