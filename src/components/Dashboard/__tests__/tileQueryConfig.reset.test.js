import { getResetTile, getTileResetClears } from '../tileQueryConfig'

const kept = {
  i: 'tile-1',
  key: 'tile-1',
  x: 0,
  y: 2,
  w: 6,
  h: 5,
  query: 'total sales by region',
  queryId: 'q-123',
  projectId: 'p-1',
  pageSize: 500,
  skipQueryValidation: true,
  queryValidationSelections: [{ text: 'region' }],
  title: 'Sales',
  displayType: 'column',
}

const tweaks = {
  tableFilters: [{ name: 'region', value: 'West' }],
  filters: [{ name: 'a', value: 'b' }],
  columnSelects: [{ name: 'c' }],
  columns: [{ name: 'region' }],
  orders: [{ name: 'region', sort: 'ASC' }],
  dataConfig: { tableConfig: {} },
  aggConfig: { sales: 'SUM' },
  columnVisibility: { region: false },
  columnOrder: ['sales', 'region'],
  frozenColumns: ['region'],
  chartControls: { showAverageLine: true },
  // A field added after this test was written must reset too, without being listed anywhere.
  someFutureViewSetting: { on: true },
}

describe('getResetTile', () => {
  it('keeps layout, query, title and display type, and drops everything else', () => {
    expect(getResetTile({ ...kept, ...tweaks, queryResponse: { data: {} } })).toStrictEqual(kept)
  })
})

describe('getTileResetClears', () => {
  it('clears every field that is not kept, from every object given, but leaves queryResponse alone', () => {
    const clears = getTileResetClears({ ...kept, ...tweaks }, { networkColumnConfig: {} }, { queryResponse: {} })

    expect(Object.keys(clears).sort()).toEqual([...Object.keys(tweaks), 'networkColumnConfig'].sort())
    Object.values(clears).forEach((value) => expect(value).toBeUndefined())
  })
})
