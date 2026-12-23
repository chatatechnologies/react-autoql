import {
  COMBINE_VIEW_SOURCE,
  COMBINE_VIEW_TABLE,
  COMBINE_VIEW_TOTAL,
  buildCombinedResponse,
  combineAnswers,
  getCombineSpec,
  getCombinedDrilldownSource,
  getCombinedDrilldowns,
  getCombinedViewDisplayType,
  getEffectiveCombinedView,
  getOwnCombineProjectId,
  getTotalWithheldReason,
  isCombinedResponse,
  isDataAnswer,
  stackDrilldownAnswers,
} from '../combineTile'

// Two sources that model the same data in their own words, as two portfolio systems do

const column = (overrides) => ({
  alt_name: '',
  display_name: overrides.name,
  groupable: false,
  is_visible: true,
  type: 'STRING',
  ...overrides,
})

const answer = ({ columns, rows, queryId = 'q_1', countRows, referenceId = '1.1.210', text = 'value by class' }) => ({
  data: {
    reference_id: referenceId,
    message: 'Success',
    data: {
      query_id: queryId,
      text,
      display_type: 'data',
      columns,
      rows,
      count_rows: countRows ?? rows.length,
      row_limit: 50000,
      interpretation: 'value by class',
      fe_req: { text, page_size: 50000, filters: [{ name: 'x' }], orders: [{ id: 1 }], session_filter_locks: [1] },
      sql: [`select ... -- ${queryId}`],
    },
  },
})

const failure = (referenceId = '1.1.550', message = 'Internal Service Error: something went wrong') => ({
  data: { reference_id: referenceId, message },
})

const ledgerByClass = answer({
  queryId: 'q_ledger',
  columns: [
    column({ name: 'holdings.asset_class', display_name: 'Asset Class', groupable: true, drill_down: 'h.asset_class' }),
    column({ name: 'sum(holdings.market_value)', display_name: 'Total Market Value', type: 'DOLLAR_AMT' }),
  ],
  rows: [
    ['Equity', 400],
    ['Fixed Income', 200],
    ['Cash', 40],
  ],
})

// The other system: the measure comes first, its labels differ, and one value is spelt its own way
const vaultByClass = answer({
  queryId: 'q_vault',
  columns: [
    column({ name: 'sum(positions.market_value)', display_name: 'Market Value', type: 'DOLLAR_AMT' }),
    column({ name: 'positions.asset_class_name', display_name: 'Asset Class Name', groupable: true }),
  ],
  rows: [
    [230, 'Equities'],
    [100, 'Fixed Income'],
    [20, 'Cash & Equivalents'],
  ],
})

const SOURCES = [
  { projectId: 'p-ledger', label: 'Ledger' },
  { projectId: 'p-vault', label: 'Vault' },
]

const RENAME = { 'Asset Class': { Equities: 'Equity', 'Cash & Equivalents': 'Cash' } }

const specFor = (combine) => getCombineSpec({ combine: { sources: SOURCES, ...combine } })

const combineBoth = ({ spec = specFor({ rename: RENAME }), ledger = ledgerByClass, vault = vaultByClass } = {}) =>
  combineAnswers({
    spec,
    ownProjectId: 'p-ledger',
    outcomes: [
      { ...SOURCES[0], response: ledger },
      { ...SOURCES[1], response: vault },
    ],
  })

const rowsOf = (response) => response.data.data.rows
const columnNamesOf = (response) => response.data.data.columns.map((c) => c.name)

describe('getCombineSpec', () => {
  it('is null for a tile without two sources', () => {
    expect(getCombineSpec({})).toBeNull()
    expect(getCombineSpec({ combine: [] })).toBeNull()
    expect(getCombineSpec({ combine: { sources: [SOURCES[0]] } })).toBeNull()
    // the same project twice is one source
    expect(getCombineSpec({ combine: { sources: [SOURCES[0], { ...SOURCES[0], label: 'Again' }] } })).toBeNull()
  })

  it('names a source from the project list when the spec gives no label, and keeps labels apart', () => {
    const spec = getCombineSpec(
      { combine: { sources: [{ projectId: 1 }, { projectId: 2, label: 'One' }] } },
      { projectSelectList: [{ projectId: '1', displayName: 'One' }] },
    )
    expect(spec.sources.map((s) => s.label)).toEqual(['One', 'One (2)'])
    expect(spec.view).toBe(COMBINE_VIEW_SOURCE)
    expect(spec.sourceColumn).toBe('Source')
  })

  it('keeps a known view and drops an unknown one', () => {
    expect(specFor({ view: 'total' }).view).toBe(COMBINE_VIEW_TOTAL)
    expect(specFor({ view: 'pie' }).view).toBe(COMBINE_VIEW_SOURCE)
  })
})

describe('getOwnCombineProjectId', () => {
  it("is the tile's project, else the dashboard's, else the first source", () => {
    const spec = specFor()
    expect(getOwnCombineProjectId({ spec, tileProjectId: 'p-vault', defaultProjectId: 'p-ledger' })).toBe('p-vault')
    expect(getOwnCombineProjectId({ spec, defaultProjectId: 'p-ledger' })).toBe('p-ledger')
    expect(getOwnCombineProjectId({ spec })).toBe('p-ledger')
  })
})

describe('isDataAnswer', () => {
  it('takes a 2xx answer with columns and rows, empty or not', () => {
    expect(isDataAnswer(ledgerByClass)).toBe(true)
    expect(isDataAnswer(answer({ columns: ledgerByClass.data.data.columns, rows: [], referenceId: '1.1.211' }))).toBe(
      true,
    )
    expect(isDataAnswer(failure())).toBe(false)
    expect(isDataAnswer(undefined)).toBe(false)
  })
})

describe('combineAnswers', () => {
  it('pairs columns by role and type when the spec names none, and stacks the rows with renamed values', () => {
    const combined = combineBoth()

    expect(combined.partial).toBeUndefined()
    expect(combined.missing).toEqual([])
    expect(combined.pairs.map((p) => [p.as, p.role, p.type])).toEqual([
      ['Asset Class', 'group', 'STRING'],
      ['Total Market Value', 'measure', 'DOLLAR_AMT'],
    ])
    expect(combined.rows.map((r) => [...r.values, r.source])).toEqual([
      ['Equity', 400, 'Ledger'],
      ['Fixed Income', 200, 'Ledger'],
      ['Cash', 40, 'Ledger'],
      ['Equity', 230, 'Vault'],
      ['Fixed Income', 100, 'Vault'],
      ['Cash', 20, 'Vault'],
    ])
  })

  it("follows the spec's column pairs and names", () => {
    const spec = specFor({
      columns: [
        {
          as: 'Asset class',
          role: 'group',
          from: { 'p-ledger': 'holdings.asset_class', 'p-vault': 'Asset Class Name' },
        },
        {
          as: 'Market value',
          role: 'measure',
          total: 'sum',
          from: { 'p-ledger': 'sum(holdings.market_value)', 'p-vault': 'sum(positions.market_value)' },
        },
      ],
      rename: { 'Asset class': { equities: 'Equity' } },
    })
    const combined = combineBoth({ spec })

    expect(combined.pairs.map((p) => p.as)).toEqual(['Asset class', 'Market value'])
    // a rename matches whatever the case
    expect(combined.rows.filter((r) => r.source === 'Vault').map((r) => r.values)).toEqual([
      ['Equity', 230],
      ['Fixed Income', 100],
      ['Cash & Equivalents', 20],
    ])
  })

  it("leaves out a source whose answer doesn't line up, and says why", () => {
    const vaultTwoGroups = answer({
      columns: [
        column({ name: 'a', display_name: 'Advisor', groupable: true }),
        column({ name: 'b', display_name: 'Asset Class', groupable: true }),
        column({ name: 'c', display_name: 'Value', type: 'DOLLAR_AMT' }),
      ],
      rows: [['Ann', 'Equity', 1]],
    })
    const combined = combineBoth({ vault: vaultTwoGroups })

    expect(combined.answered.map((a) => a.label)).toEqual(['Ledger'])
    expect(combined.missing).toEqual([
      expect.objectContaining({
        label: 'Vault',
        reason: "its answer doesn't line up: it has 2 group-bys and 1 number, against 1 group-by and 1 number",
        mismatch: 'it has 2 group-bys and 1 number, against 1 group-by and 1 number',
      }),
    ])
    expect(combined.partial).toBe('Vault is missing')
  })

  it('names a source that failed, with its message and reference id', () => {
    const combined = combineBoth({ vault: failure() })

    expect(combined.missing).toEqual([
      { projectId: 'p-vault', label: 'Vault', reason: 'Internal Service Error (1.1.550)' },
    ])
    expect(combined.rows).toHaveLength(3)
  })

  it('is null when no source answered', () => {
    expect(combineBoth({ ledger: failure(), vault: failure('1.1.401', 'Unauthenticated') })).toBeNull()
  })

  it('has no combined figure when an answer holds only part of its rows', () => {
    const combined = combineBoth({
      vault: { ...vaultByClass, data: { ...vaultByClass.data, data: { ...vaultByClass.data.data, count_rows: 9 } } },
    })

    expect(combined.partial).toBe('Vault returned only part of its rows')
    expect(getTotalWithheldReason(combined)).toBe('No combined figure: Vault returned only part of its rows')
  })
})

describe('buildCombinedResponse', () => {
  it('draws by source: the stacked rows with the Source column last, shaped like a normal answer', () => {
    const response = buildCombinedResponse({ combined: combineBoth(), view: COMBINE_VIEW_SOURCE, query: 'q' })
    const data = response.data.data

    expect(response.data.reference_id).toBe('1.1.210')
    expect(data.display_type).toBe('data')
    expect(data.query_id).toMatch(/^combined_/)
    expect(data.count_rows).toBe(6)
    expect(columnNamesOf(response)).toEqual(['Asset Class', 'Total Market Value', 'Source'])
    expect(data.columns.map((c) => [c.type, c.groupable, c.is_visible, c.index])).toEqual([
      ['STRING', true, true, 0],
      ['DOLLAR_AMT', false, true, 1],
      ['STRING', true, true, 2],
    ])
    expect(rowsOf(response)[3]).toEqual(['Equity', 230, 'Vault'])
    // its filters and sorts stay in the browser, and nothing can re-run it on one project
    expect(data.fe_req).toMatchObject({ text: 'q', filters: [], orders: [], session_filter_locks: [] })
    expect(response.data.queryFn).toBeUndefined()
    expect(data.sql).toEqual(['select ... -- q_ledger', 'select ... -- q_vault'])
    expect(isCombinedResponse(response)).toBe(true)
    expect(getCombinedViewDisplayType(response)).toBe('stacked_column')
  })

  it('gives every merge a query id of its own', () => {
    const combined = combineBoth()
    const first = buildCombinedResponse({ combined, view: COMBINE_VIEW_SOURCE })
    const second = buildCombinedResponse({ combined, view: COMBINE_VIEW_SOURCE })
    expect(first.data.data.query_id).not.toBe(second.data.data.query_id)
  })

  it('draws the total: the rows summed over Source', () => {
    const response = buildCombinedResponse({ combined: combineBoth(), view: COMBINE_VIEW_TOTAL })

    expect(columnNamesOf(response)).toEqual(['Asset Class', 'Total Market Value'])
    expect(rowsOf(response)).toEqual([
      ['Equity', 630],
      ['Fixed Income', 300],
      ['Cash', 60],
    ])
    expect(response.data.data.combined.notes).toEqual([])
    expect(getCombinedViewDisplayType(response)).toBe('column')
  })

  it('draws the table: a column per source and a Total column', () => {
    const response = buildCombinedResponse({ combined: combineBoth(), view: COMBINE_VIEW_TABLE })

    expect(columnNamesOf(response)).toEqual(['Asset Class', 'Ledger', 'Vault', 'Total'])
    expect(rowsOf(response)).toEqual([
      ['Equity', 400, 230, 630],
      ['Fixed Income', 200, 100, 300],
      ['Cash', 40, 20, 60],
    ])
    expect(getCombinedViewDisplayType(response)).toBe('table')
  })

  it('keeps a value with no match as its own row, so the total equals the sum of the sources', () => {
    const response = buildCombinedResponse({ combined: combineBoth({ spec: specFor() }), view: COMBINE_VIEW_TABLE })

    expect(rowsOf(response)).toEqual([
      ['Equity', 400, null, 400],
      ['Fixed Income', 200, 100, 300],
      ['Cash', 40, null, 40],
      ['Equities', null, 230, 230],
      ['Cash & Equivalents', null, 20, 20],
    ])
  })

  it('shows each source, names the missing one and gives no combined figure when a source fails', () => {
    const combined = combineBoth({ vault: failure() })

    const total = buildCombinedResponse({ combined, view: COMBINE_VIEW_TOTAL })
    expect(getEffectiveCombinedView(combined, COMBINE_VIEW_TOTAL)).toBe(COMBINE_VIEW_SOURCE)
    expect(total.data.data.combined).toMatchObject({ view: 'total', effectiveView: 'source' })
    expect(columnNamesOf(total)).toEqual(['Asset Class', 'Total Market Value', 'Source'])
    expect(rowsOf(total).map((row) => row[2])).toEqual(['Ledger', 'Ledger', 'Ledger'])
    expect(total.data.data.combined.notes).toEqual([
      "Vault isn't shown: Internal Service Error (1.1.550).",
      'No combined figure: Vault is missing, so this shows each source.',
    ])
    expect(total.data.data.combined.sources).toEqual([
      expect.objectContaining({ label: 'Ledger', ok: true, queryId: 'q_ledger', rows: 3 }),
      expect.objectContaining({ label: 'Vault', ok: false }),
    ])

    const table = buildCombinedResponse({ combined, view: COMBINE_VIEW_TABLE })
    expect(columnNamesOf(table)).toEqual(['Asset Class', 'Ledger'])
    expect(table.data.data.combined.notes).toContain('No combined figure: Vault is missing.')
  })

  // Otherwise every view shows the other source's figures alone, and switching views seems to do nothing
  it('names a source that answered with no rows, and still adds up the sources', () => {
    const emptyVault = answer({ queryId: 'q_vault', columns: vaultByClass.data.data.columns, rows: [] })
    const combined = combineBoth({ vault: emptyVault })

    const total = buildCombinedResponse({ combined, view: COMBINE_VIEW_TOTAL })
    expect(total.data.data.combined.effectiveView).toBe(COMBINE_VIEW_TOTAL)
    expect(rowsOf(total)).toEqual([
      ['Equity', 400],
      ['Fixed Income', 200],
      ['Cash', 40],
    ])
    expect(total.data.data.combined.notes).toEqual(['Vault has no rows for this question.'])
    expect(total.data.data.combined.sources).toEqual([
      expect.objectContaining({ label: 'Ledger', ok: true, rows: 3 }),
      expect.objectContaining({ label: 'Vault', ok: true, rows: 0 }),
    ])

    const table = buildCombinedResponse({ combined, view: COMBINE_VIEW_TABLE })
    expect(columnNamesOf(table)).toEqual(['Asset Class', 'Ledger', 'Vault', 'Total'])
    expect(table.data.data.combined.notes).toEqual(['Vault has no rows for this question.'])

    // A source with rows gets no note
    expect(
      buildCombinedResponse({ combined: combineBoth(), view: COMBINE_VIEW_TOTAL }).data.data.combined.notes,
    ).toEqual([])
  })

  it("doesn't add up averages", () => {
    const average = (name, value, queryId) =>
      answer({
        queryId,
        columns: [column({ name, display_name: 'Average Account Value', type: 'DOLLAR_AMT' })],
        rows: [[value]],
      })
    const combined = combineBoth({
      ledger: average('avg(a.value)', 1.21, 'q_l'),
      vault: average('avg(b.value)', 0.87, 'q_v'),
    })

    expect(getTotalWithheldReason(combined)).toBe(
      "Average Account Value doesn't add up across sources (an average, ratio or percentage)",
    )
    const table = buildCombinedResponse({ combined, view: COMBINE_VIEW_TABLE })
    expect(columnNamesOf(table)).toEqual(['Measure', 'Ledger', 'Vault'])
    expect(rowsOf(table)).toEqual([['Average Account Value', 1.21, 0.87]])
  })

  it('shows a total with no group-by as a single value', () => {
    const count = (name, value) =>
      answer({ columns: [column({ name, display_name: 'Number Of Households', type: 'QUANTITY' })], rows: [[value]] })
    const combined = combineBoth({ ledger: count('count(h.id)', 150), vault: count('count(hh.id)', 9) })

    const total = buildCombinedResponse({ combined, view: COMBINE_VIEW_TOTAL })
    expect(rowsOf(total)).toEqual([[159]])
    expect(getCombinedViewDisplayType(total)).toBe('single-value')

    const bySource = buildCombinedResponse({ combined, view: COMBINE_VIEW_SOURCE })
    expect(rowsOf(bySource)).toEqual([
      [150, 'Ledger'],
      [9, 'Vault'],
    ])
    expect(getCombinedViewDisplayType(bySource)).toBe('column')

    const table = buildCombinedResponse({ combined, view: COMBINE_VIEW_TABLE })
    expect(rowsOf(table)).toEqual([['Number Of Households', 150, 9, 159]])
  })

  it("doesn't add up a dollar amount and a count", () => {
    const vaultCount = answer({
      columns: [
        column({ name: 'cls', display_name: 'Asset Class', groupable: true }),
        column({ name: 'n', display_name: 'Positions', type: 'QUANTITY' }),
      ],
      rows: [['Equity', 3]],
    })
    const combined = combineBoth({ vault: vaultCount })
    expect(getTotalWithheldReason(combined)).toBe(
      "Total Market Value has a different type in each source, so it doesn't add up",
    )
  })

  it("doesn't add up numbers of different types that the spec pairs, unless the spec gives their total", () => {
    const vaultUnits = answer({
      columns: [
        column({ name: 'cls', display_name: 'Asset Class', groupable: true }),
        column({ name: 'units', display_name: 'Units', type: 'QUANTITY' }),
      ],
      rows: [['Equity', 3]],
    })
    const specWith = (total) =>
      specFor({
        columns: [
          { as: 'Asset class', role: 'group', from: { 'p-ledger': 'holdings.asset_class', 'p-vault': 'cls' } },
          {
            as: 'Value',
            role: 'measure',
            ...(total ? { total } : {}),
            from: { 'p-ledger': 'sum(holdings.market_value)', 'p-vault': 'units' },
          },
        ],
      })

    const paired = combineBoth({ spec: specWith(), vault: vaultUnits })
    expect(getTotalWithheldReason(paired)).toBe("Value has a different type in each source, so it doesn't add up")
    expect(getEffectiveCombinedView(paired, COMBINE_VIEW_TOTAL)).toBe(COMBINE_VIEW_SOURCE)

    // The spec's author says they add up (both a market value, typed differently by each source)
    expect(getTotalWithheldReason(combineBoth({ spec: specWith('sum'), vault: vaultUnits }))).toBeUndefined()
    // or that they don't, whatever their types
    expect(getTotalWithheldReason(combineBoth({ spec: specWith('avg'), vault: vaultUnits }))).toBe(
      "Value doesn't add up across sources (an average, ratio or percentage)",
    )
  })

  it('stacks lists without a total', () => {
    const list = (name, values) =>
      answer({ columns: [column({ name, display_name: 'Household' })], rows: values.map((v) => [v]) })
    const combined = combineBoth({ ledger: list('h.name', ['Ann', 'Bo']), vault: list('hh.name', ['Cy']) })

    expect(getTotalWithheldReason(combined)).toBe('A list stacks the sources; it has no total')
    const table = buildCombinedResponse({ combined, view: COMBINE_VIEW_TABLE })
    expect(rowsOf(table)).toEqual([
      ['Ann', 'Ledger'],
      ['Bo', 'Ledger'],
      ['Cy', 'Vault'],
    ])
    expect(getCombinedViewDisplayType(table)).toBe('table')
  })
})

describe('getCombinedDrilldowns', () => {
  it("drills a by-source click into its own source, with that source's column and value", () => {
    const combined = combineBoth()
    const drilldowns = getCombinedDrilldowns({
      combined,
      groupBys: [
        { name: 'Asset Class', value: 'Equity', operator: '=' },
        { name: 'Source', value: 'Vault', operator: '=' },
      ],
    })

    expect(drilldowns).toEqual([
      {
        projectId: 'p-vault',
        label: 'Vault',
        queryId: 'q_vault',
        groupBys: [{ name: 'positions.asset_class_name', value: 'Equities', operator: '=' }],
        tableFilters: [],
      },
    ])
  })

  it('drills a total into every source that answered', () => {
    const drilldowns = getCombinedDrilldowns({
      combined: combineBoth(),
      groupBys: [{ name: 'Asset Class', value: 'Cash', operator: '=' }],
    })

    expect(drilldowns.map((d) => [d.label, d.groupBys])).toEqual([
      ['Ledger', [{ name: 'holdings.asset_class', value: 'Cash', operator: '=', drill_down: 'h.asset_class' }]],
      ['Vault', [{ name: 'positions.asset_class_name', value: 'Cash & Equivalents', operator: '=' }]],
    ])
  })

  // In the table view each source is a value column, not a Source group-by
  it("drills a source's value column of the table view into that source only, and the Total column into every one", () => {
    const combined = combineBoth()
    const groupBys = [{ name: 'Asset Class', value: 'Equity', operator: '=' }]
    const labelsFor = (columnName, view = COMBINE_VIEW_TABLE) =>
      getCombinedDrilldowns({ combined, groupBys, columnName, view }).map((d) => d.label)

    expect(labelsFor('Vault')).toEqual(['Vault'])
    expect(labelsFor('Ledger')).toEqual(['Ledger'])
    expect(labelsFor('Total')).toEqual(['Ledger', 'Vault'])
    // Outside the table view a column named like a source is just a column
    expect(labelsFor('Vault', COMBINE_VIEW_SOURCE)).toEqual(['Ledger', 'Vault'])
  })

  it("names the table's filters as each source does, with a renamed value spelt the source's way", () => {
    const drilldowns = getCombinedDrilldowns({
      combined: combineBoth(),
      groupBys: [{ name: 'Asset Class', value: 'Equity', operator: '=' }],
      tableFilters: [
        { name: 'Asset Class', value: 'Equity', operator: '=', columnName: 'Asset Class' },
        { name: 'Asset Class', value: 'eq', operator: 'like' },
      ],
      view: COMBINE_VIEW_TOTAL,
    })

    expect(drilldowns.map((d) => [d.label, d.tableFilters])).toEqual([
      [
        'Ledger',
        [
          { name: 'holdings.asset_class', value: 'Equity', operator: '=', columnName: 'Asset Class' },
          { name: 'holdings.asset_class', value: 'eq', operator: 'like' },
        ],
      ],
      [
        'Vault',
        [
          { name: 'positions.asset_class_name', value: 'Equities', operator: '=', columnName: 'Asset Class' },
          { name: 'positions.asset_class_name', value: 'eq', operator: 'like' },
        ],
      ],
    ])
  })

  it('sends a filter on a number only where the number is the source’s own: by source, not summed in the total', () => {
    const filter = { name: 'Total Market Value', value: '100', operator: '>' }
    const filtersFor = (view) =>
      getCombinedDrilldowns({ combined: combineBoth(), tableFilters: [filter], view }).map((d) => d.tableFilters)

    expect(filtersFor(COMBINE_VIEW_SOURCE)).toEqual([
      [{ ...filter, name: 'sum(holdings.market_value)' }],
      [{ ...filter, name: 'sum(positions.market_value)' }],
    ])
    expect(filtersFor(COMBINE_VIEW_TOTAL)).toEqual([[], []])
  })

  it('drills only into the sources a filter on the Source column lets through', () => {
    const labelsFor = (filter) =>
      getCombinedDrilldowns({ combined: combineBoth(), tableFilters: [filter], view: COMBINE_VIEW_SOURCE }).map((d) => [
        d.label,
        d.tableFilters,
      ])

    expect(labelsFor({ name: 'Source', value: 'vau', operator: 'like' })).toEqual([['Vault', []]])
    expect(labelsFor({ name: 'Source', value: 'Ledger', operator: '=' })).toEqual([['Ledger', []]])
  })
})

describe('stackDrilldownAnswers', () => {
  const detail = (labels, rows) =>
    answer({ columns: labels.map((label) => column({ name: `${label}_sql`, display_name: label })), rows })

  it("returns one source's answer as it came, named with its source, so its window goes on asking that source", () => {
    const only = detail(['Account'], [['A-1']])
    const response = stackDrilldownAnswers({
      combined: combineBoth(),
      results: [{ projectId: 'p-vault', label: 'Vault', response: only }],
    })

    expect(response).not.toBe(only)
    expect(response.data).toBe(only.data)
    expect(getCombinedDrilldownSource(response)).toEqual({ projectId: 'p-vault', label: 'Vault' })
    // Still the server's answer, not one made in the browser
    expect(isCombinedResponse(response)).toBe(false)
    expect(getCombinedDrilldownSource(only)).toBeUndefined()
  })

  it("passes on one source's failure as the error it is", () => {
    const failed = failure()
    const response = stackDrilldownAnswers({
      combined: combineBoth(),
      results: [{ projectId: 'p-vault', label: 'Vault', response: failed }],
    })

    expect(response).toBe(failed)
    expect(getCombinedDrilldownSource(response)).toBeUndefined()
  })

  it('stacks several sources by column label, with the Source column last, as an answer made in the browser', () => {
    const response = stackDrilldownAnswers({
      combined: combineBoth(),
      results: [
        { projectId: 'p-ledger', label: 'Ledger', response: detail(['Account', 'Owner'], [['A-1', 'Ann']]) },
        { projectId: 'p-vault', label: 'Vault', response: detail(['Owner', 'Custodian'], [['Bo', 'Big Bank']]) },
      ],
    })

    expect(columnNamesOf(response)).toEqual(['Account', 'Owner', 'Custodian', 'Source'])
    expect(rowsOf(response)).toEqual([
      ['A-1', 'Ann', null, 'Ledger'],
      [null, 'Bo', 'Big Bank', 'Vault'],
    ])
    expect(isCombinedResponse(response)).toBe(true)
    expect(getCombinedDrilldownSource(response)).toBeUndefined()
    expect(response.data.data.count_rows).toBe(2)
    expect(response.data.queryFn).toBeUndefined()
    expect(response.data.data.combined.notes).toEqual([])
  })

  it('names a source that failed and one that returned only part of its rows', () => {
    const cutShort = answer({
      columns: [column({ name: 'account_sql', display_name: 'Account' })],
      rows: [['A-1']],
      countRows: 40,
    })
    const response = stackDrilldownAnswers({
      combined: combineBoth(),
      results: [
        { projectId: 'p-ledger', label: 'Ledger', response: cutShort },
        { projectId: 'p-vault', label: 'Vault', response: failure() },
      ],
    })

    expect(rowsOf(response)).toEqual([['A-1', 'Ledger']])
    expect(response.data.data.combined.notes).toEqual([
      'Ledger returned only part of its rows.',
      "Vault isn't shown: Internal Service Error (1.1.550).",
    ])
  })
})
