import { getSavedQueryRun, describeSavedQuerySettings } from './savedQueryRun'

const SAVED = {
  query: 'total sales by customer',
  displayType: 'column',
  chartControls: { showAverageLine: true },
  columnVisibility: { customer: true, sales: false },
  dataConfig: { tableConfig: { numberColumnIndex: 1 } },
  columnSelects: [
    { columns: ['provider_wallet'], insertion: 'OPTIONAL' },
    { columns: ['sum(fee)'], is_custom: true },
  ],
  displayOverrides: [{ english: 'Fees', table_column: 'sum(fee)' }],
  filters: [
    { key: 'customer', value: 'c1', format_txt: 'Brown Family' },
    { key: 'region', value: 'west', filter_type: 'exclude' },
  ],
  orders: [{ name: 'sales', sort: 'DESC' }],
  tableFilters: [{ name: 'transfer.amount', value: '100', displayValue: '> 100' }],
  tableParams: { filter: [{ field: '3', type: '>', value: '100' }], sort: [{ field: '1', dir: 'desc' }] },
}

describe('getSavedQueryRun', () => {
  it('splits a saved query into its question, request, how the answer is shown, and what to say about it', () => {
    const run = getSavedQueryRun({ query: SAVED })
    expect(run.query).toBe('total sales by customer')
    expect(run.requestParams).toEqual({
      newColumns: SAVED.columnSelects,
      displayOverrides: SAVED.displayOverrides,
      filters: SAVED.filters,
      orders: SAVED.orders,
      tableFilters: SAVED.tableFilters,
    })
    expect(run.viewState).toEqual({
      displayType: 'column',
      chartControls: { showAverageLine: true },
      columnVisibility: { customer: true, sales: false },
      tableConfigs: { tableConfig: { numberColumnIndex: 1 } },
      // The table shows the saved filters and sort as its own
      tableParams: SAVED.tableParams,
      formattedTableParams: { filters: SAVED.tableFilters, sorters: SAVED.orders },
    })
    expect(run.settings.length).toBeGreaterThan(0)
  })

  it('has nothing extra for a saved query that is only a question', () => {
    expect(getSavedQueryRun({ query: { query: 'top customers' } })).toEqual({
      query: 'top customers',
      requestParams: undefined,
      viewState: undefined,
      settings: [],
    })
  })
})

describe('describeSavedQuerySettings', () => {
  it('names the added columns, filters and sorting', () => {
    expect(describeSavedQuerySettings(SAVED).map((setting) => setting.label)).toEqual([
      '+ Provider wallet',
      '+ Fees',
      'Brown Family',
      'Not west',
      'Amount > 100',
      'Sales ↓',
    ])
  })

  it('gives each setting its kind', () => {
    expect(describeSavedQuerySettings(SAVED).map((setting) => setting.type)).toEqual([
      'column',
      'column',
      'filter',
      'filter',
      'filter',
      'sort',
    ])
  })

  it('reads a table filter without a display value, and an ascending sort', () => {
    const labels = describeSavedQuerySettings({
      tableFilters: [{ name: 'status', value: 'open' }],
      orders: [{ name: 'created_at', sort: 'ASC' }],
    }).map((setting) => setting.label)
    expect(labels).toEqual(['Status: open', 'Created at ↑'])
  })
})
