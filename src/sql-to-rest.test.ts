import { describe, it, expect } from 'vitest'

import { decomposeForExplorer, analyzeSqlStructure, extractSeriesColumns } from './sql-to-rest.js'

// Seeded from the capability-probe corpus (agents __probe__/capability-probe.ts).
// The probe proved Cube EXECUTES all of these; the decomposer's job is the
// stricter structural question — which are EDITABLE in the explorer.

describe('decomposeForExplorer — eligible (flat single-grain) shapes', () => {
  it('basic measure → schema measure', async () => {
    const m = await decomposeForExplorer('SELECT MEASURE(Orders.count) AS c FROM Orders')
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
    expect(m.restQuery?.dimensions).toEqual([])
    expect(m.inlineMeasures).toBeUndefined()
  })

  it('date-trunc grain + measure → time dimension + measure', async () => {
    const m = await decomposeForExplorer(
      "SELECT DATE_TRUNC('month', Orders.order_date) AS m, MEASURE(Orders.count) AS c FROM Orders GROUP BY 1",
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.timeDimensions).toEqual([{ dimension: 'Orders.order_date', granularity: 'month' }])
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
  })

  it('dimension grouping → schema dimension + measure (uses member, not alias)', async () => {
    const m = await decomposeForExplorer('SELECT Orders.ship_country AS c, MEASURE(Orders.count) AS n FROM Orders GROUP BY 1')
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.dimensions).toEqual(['Orders.ship_country'])
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
  })

  it('HAVING on a measure stays compatible', async () => {
    const m = await decomposeForExplorer(
      'SELECT Orders.ship_country, MEASURE(Orders.count) AS n FROM Orders GROUP BY 1 HAVING MEASURE(Orders.count) > 5',
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.dimensions).toEqual(['Orders.ship_country'])
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
  })

  it('derived revenue (multi-column raw aggregate) → single-cube inline measure', async () => {
    const m = await decomposeForExplorer('SELECT SUM(unit_price * quantity * (1 - discount)) AS revenue FROM OrderDetails')
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.measures).toEqual([])
    expect(m.inlineMeasures).toHaveLength(1)
    expect(m.inlineMeasures?.[0]).toMatchObject({ name: 'revenue', cube: 'OrderDetails', aggregation: 'sum' })
    expect(typeof m.inlineMeasures?.[0]?.sql).toBe('string')
  })

  it('CASE bucket → inline custom dimension + measure', async () => {
    const m = await decomposeForExplorer(
      "SELECT CASE WHEN Orders.freight > 100 THEN 'high' ELSE 'low' END AS tier, MEASURE(Orders.count) AS n FROM Orders GROUP BY 1",
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
    expect(m.inlineDimensions).toHaveLength(1)
    expect(m.inlineDimensions?.[0]).toMatchObject({ name: 'tier', cube: 'Orders' })
  })
})

describe('decomposeForExplorer — rejected (executes on Cube, NOT editable) shapes', () => {
  const reject = async (sql: string) => (await decomposeForExplorer(sql))

  it('window / period-over-period (LAG) → incompatible', async () => {
    const m = await reject("SELECT DATE_TRUNC('month', Orders.order_date) AS m, LAG(MEASURE(Orders.count)) OVER (ORDER BY 1) AS prev FROM Orders GROUP BY 1")
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/window|period/i)
  })

  it('CTE → incompatible', async () => {
    const m = await reject('WITH t AS (SELECT MEASURE(Orders.count) AS c FROM Orders) SELECT * FROM t')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/cte|with/i)
  })

  it('set-op UNION → incompatible', async () => {
    const m = await reject('SELECT MEASURE(Orders.count) AS n FROM Orders UNION SELECT MEASURE(Orders.count) AS n FROM Orders')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/set op|union/i)
  })

  it('scalar subquery in FROM → incompatible', async () => {
    const m = await reject('SELECT AVG(total) AS a FROM (SELECT Orders.ship_country, SUM(Orders.freight) AS total FROM Orders GROUP BY 1) t')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/subquer/i)
  })

  it('raw ungrouped rows (no measure) → incompatible', async () => {
    const m = await reject('SELECT Orders.ship_country, Orders.order_date FROM Orders LIMIT 10')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/raw|measure/i)
  })
})

describe('decomposeForExplorer — polyglot AST shape coverage (node→polyglot deltas)', () => {
  it('MIN/MAX typed aggregates → two inline measures', async () => {
    const m = await decomposeForExplorer('SELECT MIN(Orders.freight) AS lo, MAX(Orders.freight) AS hi FROM Orders')
    expect(m.compatible).toBe(true)
    expect(m.inlineMeasures).toHaveLength(2)
    expect(m.inlineMeasures?.map(x => x.aggregation)).toEqual(['min', 'max'])
    expect(m.inlineMeasures?.map(x => x.name)).toEqual(['lo', 'hi'])
    expect(m.inlineMeasures?.every(x => x.cube === 'Orders')).toBe(true)
  })

  it('AVG typed aggregate → inline measure', async () => {
    const m = await decomposeForExplorer('SELECT AVG(Orders.freight) AS a FROM Orders')
    expect(m.compatible).toBe(true)
    expect(m.inlineMeasures?.[0]).toMatchObject({ name: 'a', cube: 'Orders', aggregation: 'avg' })
  })

  it('COUNT(DISTINCT …) → count_distinct inline measure', async () => {
    const m = await decomposeForExplorer('SELECT COUNT(DISTINCT Orders.customer_id) AS c FROM Orders')
    expect(m.compatible).toBe(true)
    expect(m.inlineMeasures?.[0]).toMatchObject({ name: 'c', cube: 'Orders', aggregation: 'count_distinct' })
  })

  it('SELECT * → incompatible (star node)', async () => {
    const m = await decomposeForExplorer('SELECT * FROM Orders')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/select \*/i)
  })

  it('multi-cube JOIN with a real ON condition → incompatible (explicit join semantics)', async () => {
    const m = await decomposeForExplorer('SELECT Customers.country AS c, MEASURE(Orders.count) AS n FROM Orders JOIN Customers ON Orders.customer_id = Customers.customer_id GROUP BY 1')
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/ON conditions/i)
  })

  it('multi-cube CROSS JOIN (graph-resolved) → compatible, members qualified per cube', async () => {
    // The agent's canonical cross-cube idiom: measure from the line-item cube,
    // time grain from its parent — Cube derives the join path from the graph.
    const m = await decomposeForExplorer(
      "SELECT\n  DATE_TRUNC('year', Orders.order_date) AS year,\n  MEASURE(OrderDetails.revenue) AS total_revenue\nFROM OrderDetails\nCROSS JOIN Orders\nGROUP BY 1\nORDER BY 1",
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.measures).toEqual(['OrderDetails.revenue'])
    expect(m.restQuery?.timeDimensions).toEqual([{ dimension: 'Orders.order_date', granularity: 'year' }])
    expect(m.restQuery?.dimensions).toEqual([])
  })

  it('multi-cube CROSS JOIN with a plain dimension from each cube → compatible', async () => {
    const m = await decomposeForExplorer(
      'SELECT Customers.country AS c, Orders.ship_via AS v, MEASURE(Orders.count) AS n FROM Orders CROSS JOIN Customers GROUP BY 1, 2',
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.dimensions).toEqual(['Customers.country', 'Orders.ship_via'])
    expect(m.restQuery?.measures).toEqual(['Orders.count'])
  })

  it('multi-cube __cubeJoinField ON (Cube SQL join idiom) → compatible', async () => {
    const m = await decomposeForExplorer(
      'SELECT Customers.country AS c, MEASURE(Orders.count) AS n FROM Orders JOIN Customers ON Orders.__cubeJoinField = Customers.__cubeJoinField GROUP BY 1',
    )
    expect(m.compatible).toBe(true)
    expect(m.restQuery?.dimensions).toEqual(['Customers.country'])
  })

  it('multi-cube with an UNQUALIFIED column → incompatible (ambiguous, not silently dropped)', async () => {
    const m = await decomposeForExplorer(
      'SELECT ship_country AS c, MEASURE(Orders.count) AS n FROM Orders CROSS JOIN Customers GROUP BY 1',
    )
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/ambiguous/i)
  })

  it('percentile (PERCENTILE_CONT … WITHIN GROUP) → incompatible unsupported-aggregate, not mis-slotted as a dimension', async () => {
    // `within_group` is a raw aggregate (node-sql-parser typed it aggr_func too, and
    // the SQL agent emits it for synthesized p50/p90). It must reject as an
    // unsupported aggregate — NOT silently accept with the percentile as a dimension.
    const m = await decomposeForExplorer(
      'SELECT MEASURE(Orders.count) AS n, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Orders.freight) AS p50 FROM Orders',
    )
    expect(m.compatible).toBe(false)
    expect(m.reason).toMatch(/unsupported aggregate/i)
  })
})

describe('extractSeriesColumns', () => {
  it('classifies time / measure / dimension in position order', async () => {
    const cols = await extractSeriesColumns(
      "SELECT DATE_TRUNC('month', Orders.order_date) AS m, Orders.ship_country AS c, SUM(Orders.freight) AS f FROM Orders GROUP BY 1, 2",
    )
    expect(cols).toEqual([
      { alias: 'm', kind: 'time', granularity: 'month', member: 'Orders.order_date' },
      { alias: 'c', kind: 'dimension', member: 'Orders.ship_country' },
      { alias: 'f', kind: 'measure', aggFromSql: 'sum' },
    ])
  })

  it("uses alias '' for an unaliased column (position-matched downstream)", async () => {
    const cols = await extractSeriesColumns("SELECT DATE_TRUNC('month', Orders.order_date), MEASURE(Orders.count) FROM Orders GROUP BY 1")
    expect(cols?.[0]).toMatchObject({ alias: '', kind: 'time', granularity: 'month' })
    expect(cols?.[1]).toMatchObject({ alias: '', kind: 'measure', member: 'Orders.count' })
  })

  it('windowed aggregate (SUM … OVER) → measure; pure window (LAG) → dimension', async () => {
    const cols = await extractSeriesColumns(
      "SELECT DATE_TRUNC('month', Orders.order_date) AS m, SUM(MEASURE(Orders.count)) OVER (ORDER BY 1) AS rt, LAG(MEASURE(Orders.count)) OVER (ORDER BY 1) AS prev FROM Orders GROUP BY 1",
    )
    expect(cols?.[1]).toMatchObject({ alias: 'rt', kind: 'measure', aggFromSql: 'sum' })
    expect(cols?.[2]).toMatchObject({ alias: 'prev', kind: 'dimension' })
  })

  it('returns null for a non-SELECT (UNION) statement', async () => {
    expect(await extractSeriesColumns('SELECT 1 AS a FROM Orders UNION SELECT 1 AS a FROM Orders')).toBeNull()
  })

  it('percentile (WITHIN GROUP) column classifies as a measure (→ non-additive densify fill)', async () => {
    const cols = await extractSeriesColumns(
      "SELECT DATE_TRUNC('month', Orders.order_date) AS m, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Orders.freight) AS p50 FROM Orders GROUP BY 1",
    )
    expect(cols?.[0]).toMatchObject({ alias: 'm', kind: 'time', granularity: 'month' })
    // Must be a measure, NOT a dimension — otherwise densify treats p50 as a
    // groupBy partition key and never gap-fills the series.
    expect(cols?.[1]).toMatchObject({ alias: 'p50', kind: 'measure' })
  })
})

describe('analyzeSqlStructure', () => {
  it('flags a flat aggregation as isFlat', async () => {
    const s = await analyzeSqlStructure('SELECT Orders.ship_country, MEASURE(Orders.count) AS n FROM Orders GROUP BY 1')
    expect(s).toMatchObject({ parsed: true, isFlat: true, hasWindow: false, hasCte: false, hasSetOp: false, hasSubquery: false, fromCubes: ['Orders'] })
  })

  it('flags window + cte + union + subquery', async () => {
    expect((await analyzeSqlStructure("SELECT SUM(MEASURE(Orders.count)) OVER () AS r FROM Orders")).hasWindow).toBe(true)
    expect((await analyzeSqlStructure('WITH t AS (SELECT 1 AS a FROM Orders) SELECT * FROM t')).hasCte).toBe(true)
    expect((await analyzeSqlStructure('SELECT 1 AS a FROM Orders UNION SELECT 1 AS a FROM Orders')).hasSetOp).toBe(true)
    expect((await analyzeSqlStructure('SELECT a FROM (SELECT 1 AS a FROM Orders) t')).hasSubquery).toBe(true)
  })
})
