/**
 * sql-to-rest — the pure, AST-driven decomposition of a Cube-SQL statement into
 * the explorer's editable model (extended-REST `ExplorerModel`), plus the
 * structural classification that powers the "Open in Visualiser" eligibility gate.
 *
 * This is the REVERSE transform: Cube SQL → extended-REST query shape, used to
 * populate the visualiser WITHOUT executing anything. It lives in
 * `@query_rails/client` (the extended-REST library mirrored OUTSIDE the monorepo)
 * so browser + external consumers can decompose a statement client-side. The
 * agents package re-exports it via a `text-to-sql/query-shape` shim.
 *
 * Two contexts: this operates on **Cube SQL**, which is always Postgres-wire, so
 * parsing is Postgres-fixed via `./sql-parser`. The `@polyglot-sql/sdk` wasm is
 * loaded LAZILY (memoized dynamic import inside `sql-parser`) — a browser bundle
 * that never calls this transform pays no wasm cost.
 *
 * Eligibility is STRUCTURAL, not "does Cube execute it". Cube's pushdown runs
 * windows/CTEs/subqueries/ratios fine, but those are NOT editable explorer
 * charts. A statement is explorer-compatible iff it is a **flat single-grain
 * aggregation** — a single SELECT over ONE cube (or several graph-resolved cubes
 * via CROSS JOIN / `__cubeJoinField`), no CTE / set-op / subquery / window —
 * whose columns each map to one of:
 *   MEASURE(Cube.m)            → schema measure        (restQuery.measures)
 *   DATE_TRUNC('grain', Cube.d)→ time dimension        (restQuery.timeDimensions)
 *   Cube.dim / bare column     → schema dimension      (restQuery.dimensions)
 *   SUM/AVG/… (raw aggregate)  → inline custom measure (inlineMeasures)   [single-cube]
 *   CASE/EXTRACT/arithmetic    → inline custom dimension (inlineDimensions)[single-cube]
 *
 * `restQuery` deliberately uses a stripped query shape (NOT @cubejs-client/core)
 * so this stays dependency-light.
 *
 * AST: `@polyglot-sql/sdk`. Nodes are a discriminated union — one key each,
 * read via `ast.getExprType` (the key) + `ast.getExprData` (the inner object).
 * Join nodes are NOT single-key unions — read `.this` directly.
 *
 * @module sql-to-rest
 */

import { parseStatement, findFirstAggregate, polyglot, type AggFn } from './sql-parser'

// ─── Types ────────────────────────────────────────────────────────────────────

export type { AggFn }

export type Grain = 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year'
const GRAINS: ReadonlyArray<Grain> = ['hour', 'day', 'week', 'month', 'quarter', 'year']

/** Stripped Cube REST query shape (no @cubejs-client/core dependency). */
export interface RestQueryShape {
  measures: string[]
  dimensions: string[]
  timeDimensions: Array<{ dimension: string, granularity?: Grain }>
}

export interface InlineMeasure {
  name: string
  cube: string
  sql: string
  aggregation: Exclude<AggFn, null>
}

export interface InlineDimension {
  name: string
  cube: string
  sql: string
}

export interface SqlShape {
  parsed: boolean
  statementType: string | null
  hasCte: boolean
  hasSetOp: boolean
  hasSubquery: boolean
  hasWindow: boolean
  /** distinct base cubes referenced in FROM (excludes subqueries/CTEs). */
  fromCubes: string[]
  /** single SELECT over ≥0 cubes, no cte/set-op/subquery/window. */
  isFlat: boolean
}

export interface ExplorerModel {
  compatible: boolean
  /** why not, for the disabled-button tooltip. */
  reason?: string
  restQuery?: RestQueryShape
  inlineMeasures?: InlineMeasure[]
  inlineDimensions?: InlineDimension[]
}

// ─── AST helpers (polyglot @polyglot-sql/sdk shapes) ──────────────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */

/** Discriminant key of a node ('select'/'column'/'function'/'sum'/…), or null. */
function T(node: any): string | null {
  return node && typeof node === 'object' ? polyglot().ast.getExprType(node) : null
}
/** Inner data object of a discriminated-union node. */
function D(node: any): any {
  return polyglot().ast.getExprData(node)
}

/** Top-node types polyglot uses for a direct aggregate CALL that we treat as an
 *  inline custom measure (mirrors node-sql-parser's single `aggr_func`). Includes:
 *   - the generic `aggregate_function` (JSON_AGG, …) → hits the "unsupported
 *     aggregate" path;
 *   - `within_group` — the ordered-set form `PERCENTILE_CONT(x) WITHIN GROUP
 *     (ORDER BY …)`, which node-sql-parser ALSO typed as `aggr_func` (the parallel
 *     SQL agent emits exactly this for synthesized p10–p99 measures). It resolves
 *     to a non-normalisable aggregate → decompose reports "unsupported aggregate"
 *     and extractSeriesColumns classifies it as a measure (non-additive fill),
 *     both matching pre-migration behaviour.
 *  STDDEV/VARIANCE are their own type keys AND node-sql-parser typed them as plain
 *  `function` → intentionally NOT here (fall through to dimension), matching old.
 *  Widening to the full stat family is a separate improvement (see PR discussion). */
const RAW_AGG_TYPES: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max', 'count', 'aggregate_function', 'within_group'])

/** Function name, lowercased. Generic function nodes (MEASURE/DATE_TRUNC) carry a
 *  plain-string `name`. */
function funcName(node: any): string | null {
  const n = D(node)?.name
  return typeof n === 'string' ? n.toLowerCase() : null
}

/** Column identifier name (node must be a `column`). polyglot: `column.name` is an
 *  `Identifier` (`{ name }`). */
function columnName(node: any): string | null {
  const n = D(node)?.name?.name
  return typeof n === 'string' ? n : null
}

/** Column table qualifier (node must be a `column`), or null when unqualified. */
function columnTable(node: any): string | null {
  const t = D(node)?.table?.name
  return typeof t === 'string' && t ? t : null
}

/** Any window function (`OVER (...)`) anywhere in expr. */
function hasWindow(node: any): boolean {
  return node ? polyglot().ast.hasWindowFunctions(node) : false
}

/** Distinct cube (table) qualifiers of every column in an expression. Unqualified
 *  columns fall back to `defaultCube`. `getColumns` recurses into aggregates /
 *  CASE / arithmetic / function args. */
function cubesInExpr(node: any, defaultCube: string | null, out: Set<string>): void {
  if (!node) return
  for (const col of polyglot().ast.getColumns(node)) {
    const t = columnTable(col) ?? defaultCube
    if (t) out.add(t)
  }
}

/** The base tables + joined tables of a SELECT, as an array of AST items (each a
 *  `table` or `subquery` node). polyglot separates joins from FROM — union both. */
function fromItems(selData: any): any[] {
  const base = selData?.from?.expressions
  const baseArr = Array.isArray(base) ? base : (base ? Object.values(base) : [])
  const joins = selData?.joins
  const joinArr = Array.isArray(joins) ? joins : (joins ? Object.values(joins) : [])
  const joinTables = (joinArr as any[]).map(j => j?.this).filter(Boolean)
  return [...(baseArr as any[]), ...joinTables]
}

/** A FROM / joined item that is a derived-table subquery (`(SELECT …) t`). */
function isSubqueryItem(item: any): boolean {
  return T(item) === 'subquery'
}

/** Collect every column NAME referenced anywhere under `node`. */
function collectColumnNames(node: any, out: string[]): void {
  if (!node || typeof node !== 'object') return
  if (T(node) === 'column') {
    const name = columnName(node)
    if (name) out.push(name)
    return
  }
  const data = D(node)
  if (data && typeof data === 'object') {
    for (const v of Object.values(data)) {
      if (Array.isArray(v)) v.forEach(c => collectColumnNames(c, out))
      else collectColumnNames(v, out)
    }
  }
}

/**
 * True when every join in the SELECT is graph-resolved — i.e. it delegates the
 * join path to Cube's model graph: either a bare CROSS JOIN (no ON), or an ON
 * that only equates the `__cubeJoinField` pseudo-column (Cube SQL's other
 * spelling of the same thing). An ON over real columns encodes explicit join
 * semantics the extended-REST query can't carry.
 */
function joinsAreGraphResolved(selData: any): boolean {
  const joins = selData?.joins
  const joinArr: any[] = Array.isArray(joins) ? joins : (joins ? Object.values(joins) : [])
  for (const j of joinArr) {
    const on = j?.on ?? D(j)?.on
    if (on == null) continue // CROSS JOIN / comma join — graph-resolved
    const cols: string[] = []
    collectColumnNames(on, cols)
    if (cols.length === 0 || cols.some(c => c !== '__cubeJoinField')) return false
  }
  return true
}

/** The projection's expression + alias. polyglot wraps `<expr> AS c` as an `alias`
 *  node (`{ this, alias: { name } }`); a bare projection is the expr itself. */
function unwrapProjection(item: any): { expr: any, alias: string | null } {
  if (T(item) === 'alias') {
    const d = D(item)
    const alias = typeof d?.alias?.name === 'string' ? d.alias.name : null
    return { expr: d?.this ?? null, alias }
  }
  return { expr: item, alias: null }
}

/** Re-emit a column expression back to SQL (best-effort; '' on failure). Used to
 *  carry inline measure/dimension expressions to the Phase-5 compiler. Builds a
 *  throwaway SELECT around the expression via polyglot and extracts the projection
 *  from the generated SQL. WASM is already initialised by the preceding
 *  `parseStatement` in the same call. */
async function exprToSql(expr: any): Promise<string> {
  try {
    const { parse, generate, Dialect } = polyglot()
    const tpl = parse('SELECT 0 AS _e FROM _t', Dialect.PostgreSQL)
    const stmt = tpl.success && Array.isArray(tpl.ast) ? tpl.ast[0] : null
    if (!stmt) return ''
    D(stmt).expressions = [expr]
    const g = generate([stmt], Dialect.PostgreSQL)
    const outSql = g.success && Array.isArray(g.sql) ? g.sql[0] : null
    if (!outSql) return ''
    const m = /^SELECT\s+([\s\S]+?)\s+FROM\s+/i.exec(outSql)
    return (m?.[1] ?? '').trim()
  }
  catch {
    return ''
  }
}

function grainFromDateTrunc(node: any): Grain | undefined {
  // DATE_TRUNC('month', <col>) — args[0] is the grain string literal.
  const args = D(node)?.args
  const first = Array.isArray(args) ? args[0] : undefined
  const lit = first ? D(first)?.value : undefined
  if (typeof lit === 'string') {
    const g = lit.toLowerCase() as Grain
    if (GRAINS.includes(g)) return g
  }
  return undefined
}

/** The first column argument of a function (MEASURE arg 0 / DATE_TRUNC arg 1). */
function firstColumnRefArg(node: any): any | null {
  const args = D(node)?.args
  const list = Array.isArray(args) ? args : []
  return list.find((a: any) => T(a) === 'column') ?? null
}

// ─── analyzeSqlStructure ──────────────────────────────────────────────────────

export async function analyzeSqlStructure(sql: string): Promise<SqlShape> {
  const stmt: any = await parseStatement(sql)
  if (!stmt) {
    return { parsed: false, statementType: null, hasCte: false, hasSetOp: false, hasSubquery: false, hasWindow: false, fromCubes: [], isFlat: false }
  }

  const statementType = T(stmt)
  const isSelect = statementType === 'select'
  const selData = isSelect ? D(stmt) : null

  const hasCte = Boolean(isSelect && selData?.with != null)
  const hasSetOp = statementType === 'union' || statementType === 'intersect' || statementType === 'except'

  const items = isSelect ? fromItems(selData) : []
  const hasSubquery = items.some(isSubqueryItem)

  const projections: any[] = isSelect && Array.isArray(selData?.expressions) ? selData.expressions : []
  const windowed = projections.some(p => hasWindow(unwrapProjection(p).expr))

  const fromCubes = Array.from(new Set(
    items.filter(it => T(it) === 'table')
      .map(it => D(it)?.name?.name)
      .filter((n: unknown): n is string => typeof n === 'string' && n.length > 0),
  ))

  const isFlat = statementType === 'select' && !hasCte && !hasSetOp && !hasSubquery && !windowed

  return { parsed: true, statementType, hasCte, hasSetOp, hasSubquery, hasWindow: windowed, fromCubes, isFlat }
}

// ─── decomposeForExplorer ─────────────────────────────────────────────────────

export async function decomposeForExplorer(sql: string): Promise<ExplorerModel> {
  const stmt: any = await parseStatement(sql)
  if (!stmt) return { compatible: false, reason: 'Could not parse the SQL.' }

  const shape = await analyzeSqlStructure(sql)
  // Set-op check precedes the SELECT-type guard: polyglot models UNION/INTERSECT/
  // EXCEPT as their OWN top node (not a SELECT), so this must run first to give the
  // set-op reason rather than the generic "only SELECT" one.
  if (shape.hasSetOp) return { compatible: false, reason: 'Set operations (UNION/INTERSECT/EXCEPT) can\'t be edited in the visualiser.' }
  if (T(stmt) !== 'select') return { compatible: false, reason: 'Only SELECT statements can open in the visualiser.' }
  if (shape.hasCte) return { compatible: false, reason: 'CTEs (WITH …) can\'t be edited in the visualiser.' }
  if (shape.hasSubquery) return { compatible: false, reason: 'Subqueries can\'t be edited in the visualiser.' }
  if (shape.hasWindow) return { compatible: false, reason: 'Window / period-over-period functions can\'t be edited in the visualiser.' }
  if (shape.fromCubes.length === 0) return { compatible: false, reason: 'No source cube detected.' }

  // Multi-cube is fine WHEN the joins are graph-resolved (CROSS JOIN, or an ON
  // that only equates `__cubeJoinField`) — the REST query carries fully-qualified
  // members and Cube derives the join path from the model graph, so the join
  // clause itself has nothing to express. An ON over real columns encodes join
  // semantics the REST format can't represent.
  const multiCube = shape.fromCubes.length > 1
  if (multiCube && !joinsAreGraphResolved(D(stmt))) {
    return { compatible: false, reason: 'Joins with explicit ON conditions can\'t open in the visualiser (only graph-resolved CROSS JOINs).' }
  }

  // With several cubes there is no safe default for UNQUALIFIED refs — every
  // member must be written `Cube.member` (the agent's grounding rules already
  // require this) or the query is ambiguous.
  const defaultCube = multiCube ? null : (shape.fromCubes[0] ?? null)
  const selData = D(stmt)
  const columns: any[] = Array.isArray(selData?.expressions) ? selData.expressions : []

  const restQuery: RestQueryShape = { measures: [], dimensions: [], timeDimensions: [] }
  const inlineMeasures: InlineMeasure[] = []
  const inlineDimensions: InlineDimension[] = []

  const singleCube = (expr: any): string | null => {
    const cubes = new Set<string>()
    cubesInExpr(expr, defaultCube, cubes)
    if (cubes.size === 0) return defaultCube
    if (cubes.size === 1) return [...cubes][0]!
    return null // cross-cube expression
  }

  for (const col of columns) {
    const { expr, alias } = unwrapProjection(col)
    if (!expr || typeof expr !== 'object') {
      return { compatible: false, reason: 'Unsupported SELECT item.' }
    }
    if (T(expr) === 'star') {
      return { compatible: false, reason: 'SELECT * can\'t open in the visualiser.' }
    }

    const fn = T(expr) === 'function' ? funcName(expr) : null

    // 1) MEASURE(Cube.member) → schema measure
    if (T(expr) === 'function' && fn === 'measure') {
      const ref = firstColumnRefArg(expr)
      const col2 = ref ? columnName(ref) : null
      const cube = (ref ? columnTable(ref) : null) || defaultCube
      // Multi-cube: an unqualified ref has no default to fall back on — failing
      // loudly beats silently dropping the measure from the rebuilt query.
      if (!cube && col2) return { compatible: false, reason: `Unqualified "${col2}" is ambiguous in a multi-cube query — use Cube.member.` }
      if (cube && col2) restQuery.measures.push(`${cube}.${col2}`)
      continue
    }

    // 2) DATE_TRUNC('grain', Cube.d) → time dimension
    if (T(expr) === 'function' && fn === 'date_trunc') {
      const ref = firstColumnRefArg(expr)
      const col2 = ref ? columnName(ref) : null
      const cube = (ref ? columnTable(ref) : null) || defaultCube
      const granularity = grainFromDateTrunc(expr)
      if (!cube && col2) return { compatible: false, reason: `Unqualified "${col2}" is ambiguous in a multi-cube query — use Cube.member.` }
      if (cube && col2) restQuery.timeDimensions.push({ dimension: `${cube}.${col2}`, ...(granularity ? { granularity } : {}) })
      continue
    }

    // 3) raw aggregate (SUM/AVG/COUNT/MIN/MAX, no OVER) → inline custom measure
    if (RAW_AGG_TYPES.has(T(expr) ?? '')) {
      const aggregation = findFirstAggregate(expr)
      if (!aggregation) return { compatible: false, reason: `Unsupported aggregate in "${alias ?? 'column'}".` }
      const cube = singleCube(expr)
      if (!cube) return { compatible: false, reason: 'Cross-cube custom measures can\'t open in the visualiser.' }
      inlineMeasures.push({ name: alias ?? `${aggregation}_measure`, cube, sql: await exprToSql(expr), aggregation })
      continue
    }

    // 4) plain column reference → schema dimension
    if (T(expr) === 'column') {
      const col2 = columnName(expr)
      const cube = columnTable(expr) || defaultCube
      if (!cube && col2) return { compatible: false, reason: `Unqualified "${col2}" is ambiguous in a multi-cube query — use Cube.member.` }
      if (cube && col2) restQuery.dimensions.push(`${cube}.${col2}`)
      continue
    }

    // 5) anything else non-aggregate (CASE / EXTRACT / arithmetic) → inline dimension
    const cube = singleCube(expr)
    if (!cube) return { compatible: false, reason: 'Cross-cube custom dimensions can\'t open in the visualiser.' }
    inlineDimensions.push({ name: alias ?? 'expr', cube, sql: await exprToSql(expr) })
  }

  // Must be an aggregation (≥1 measure of any kind), else it's raw rows — not an
  // editable grouped chart.
  if (restQuery.measures.length === 0 && inlineMeasures.length === 0) {
    return { compatible: false, reason: 'Raw / ungrouped rows — no measure to chart.' }
  }

  return {
    compatible: true,
    restQuery,
    ...(inlineMeasures.length ? { inlineMeasures } : {}),
    ...(inlineDimensions.length ? { inlineDimensions } : {}),
  }
}

// ─── extractSeriesColumns — per-output-column classification (AST, for densify) ─

/** One output column of a Cube-SQL time-series SELECT, classified via the AST. */
export interface SeriesColumn {
  /** The output alias, or '' when the column has no explicit `AS` (the caller
   *  matches by POSITION in that case — the explorer emits unaliased SQL). */
  alias: string
  kind: 'time' | 'measure' | 'dimension'
  /** time only: the DATE_TRUNC grain. */
  granularity?: Grain
  /** The Cube member (e.g. "Orders.count") for MEASURE()/DATE_TRUNC()/column-ref. */
  member?: string
  /** measure only: the aggregation read straight from a raw SUM/AVG/… (EXACT;
   *  absent for MEASURE(), whose agg type lives in Cube meta, not the SQL). */
  aggFromSql?: Exclude<AggFn, null>
}

/**
 * AST-decompose a Cube-SQL SELECT into its OUTPUT columns, each classified as
 * the time bucket / a measure / a dimension — reusing the SAME parser + helpers
 * as `decomposeForExplorer`. Unlike that function (which keys a REST query by
 * member and gates editability), this returns ONE entry per SELECT column IN
 * ORDER, so the caller can match them to the result columns by position (the
 * explorer compiler emits UNALIASED SQL) or by alias (the agentic SQL aliases).
 * Returns null when the SQL isn't a parseable single SELECT.
 */
export async function extractSeriesColumns(sql: string): Promise<SeriesColumn[] | null> {
  const stmt: any = await parseStatement(sql)
  if (!stmt || T(stmt) !== 'select') return null
  const selData = D(stmt)
  const items = fromItems(selData)
  const defaultCube = items.filter(it => T(it) === 'table').map(it => D(it)?.name?.name).find((n: unknown) => typeof n === 'string' && n) ?? null
  const columns: any[] = Array.isArray(selData?.expressions) ? selData.expressions : []

  const out: SeriesColumn[] = []
  for (const col of columns) {
    const { expr, alias: rawAlias } = unwrapProjection(col)
    const alias: string = typeof rawAlias === 'string' ? rawAlias : ''
    // Keep ONE entry per column (position-aligned with the result columns). An
    // unparseable item still occupies its slot so positions don't shift.
    if (!expr || typeof expr !== 'object') {
      out.push({ alias, kind: 'dimension' })
      continue
    }
    const fn = T(expr) === 'function' ? funcName(expr) : null

    // DATE_TRUNC('grain', Cube.d) → the time bucket.
    if (T(expr) === 'function' && fn === 'date_trunc') {
      const ref = firstColumnRefArg(expr)
      const m = ref ? columnName(ref) : null
      const cube = (ref ? columnTable(ref) : null) || defaultCube
      const grain = grainFromDateTrunc(expr)
      out.push({ alias, kind: 'time', ...(grain ? { granularity: grain } : {}), ...(cube && m ? { member: `${cube}.${m}` } : {}) })
      continue
    }
    // MEASURE(Cube.member) → a schema measure (agg type resolved from meta).
    if (T(expr) === 'function' && fn === 'measure') {
      const ref = firstColumnRefArg(expr)
      const m = ref ? columnName(ref) : null
      const cube = (ref ? columnTable(ref) : null) || defaultCube
      out.push({ alias, kind: 'measure', ...(cube && m ? { member: `${cube}.${m}` } : {}) })
      continue
    }
    // Raw aggregate (SUM/AVG/COUNT/MIN/MAX) OR a windowed aggregate
    // (`SUM(...) OVER ()`) → a measure with an EXACT agg. A pure window function
    // (LAG/RANK/ROW_NUMBER — no inner aggregate) is NOT a measure and falls
    // through to a dimension, matching node-sql-parser (which typed `SUM() OVER()`
    // as an aggregate but `LAG() OVER()` as a plain window function).
    const agg = findFirstAggregate(expr)
    if (RAW_AGG_TYPES.has(T(expr) ?? '') || (T(expr) === 'window_function' && agg)) {
      out.push({ alias, kind: 'measure', ...(agg ? { aggFromSql: agg } : {}) })
      continue
    }
    // Plain column reference → a dimension (grouping key).
    if (T(expr) === 'column') {
      const m = columnName(expr)
      const cube = columnTable(expr) || defaultCube
      out.push({ alias, kind: 'dimension', ...(cube && m ? { member: `${cube}.${m}` } : {}) })
      continue
    }
    // CASE / EXTRACT / arithmetic → treat as a dimension; value-typing decides downstream.
    out.push({ alias, kind: 'dimension' })
  }
  return out
}
