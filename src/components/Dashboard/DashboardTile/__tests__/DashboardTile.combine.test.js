import React from 'react'
import { mount } from 'enzyme'
import { runQuery, runDrilldown } from 'autoql-fe-utils'
import { DashboardTile } from '../DashboardTile'
import { QueryOutput } from '../../../QueryOutput'
import { OptionsToolbar } from '../../../OptionsToolbar/OptionsToolbar'
import { getCombinedDrilldownSource } from '../../combineTile'

jest.mock('tabulator-tables', () => require('../../../../../test/utils/tabulatorMockFactory')())
jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  runQuery: jest.fn(),
  runDrilldown: jest.fn(),
}))

// A combined tile asks its question on its own project the way any tile does, and on each other project of its
// combine spec as a plain query with that project's own token, all at once; then it stacks the answers.

const OWN_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'own-token' }
const OTHER_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'other-token' }

const answer = ({ queryId, label, value }) => ({
  data: {
    reference_id: '1.1.210',
    message: 'Success',
    data: {
      query_id: queryId,
      text: 'value by class',
      display_type: 'data',
      columns: [
        { name: `${label}.class`, display_name: 'Class', groupable: true, is_visible: true, type: 'STRING' },
        { name: `sum(${label}.value)`, display_name: 'Value', groupable: false, is_visible: true, type: 'DOLLAR_AMT' },
      ],
      rows: [
        ['A', value],
        ['B', value * 2],
      ],
      count_rows: 2,
      fe_req: { text: 'value by class' },
    },
  },
})

const OWN_ANSWER = answer({ queryId: 'q_own', label: 'own', value: 10 })
const OTHER_ANSWER = answer({ queryId: 'q_other', label: 'other', value: 1 })

const COMBINE = {
  version: 1,
  sources: [
    { projectId: 'p-own', label: 'Own' },
    { projectId: 'p-other', label: 'Other' },
  ],
}

const makeTile = (overrides = {}) => ({
  i: 'tile-1',
  key: 'tile-1',
  h: 6,
  query: 'value by class',
  title: 'Value',
  projectId: 'p-own',
  combine: COMBINE,
  ...overrides,
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 80))

const mountTile = ({
  tile = makeTile(),
  authByProject = { 'p-own': OWN_AUTH, 'p-other': OTHER_AUTH },
  ...props
} = {}) => {
  const params = []
  const wrapper = mount(
    <DashboardTile
      tile={tile}
      authentication={OWN_AUTH}
      autoQLConfig={{ projectId: 'p-own' }}
      getAuthenticationForProject={(projectId) => authByProject[projectId]}
      setParamsForTile={(p, id, callbacks) => {
        params.push(p)
        callbacks?.forEach((callback) => callback?.())
      }}
      dashboardId='dashboard-1'
      tileKey='tile-1'
      enableCombinedTiles
      {...props}
    />,
  )
  const tileInstance = wrapper.instance()
  const lastParams = () => Object.assign({}, ...params)
  return { wrapper, tile: tileInstance, params, lastParams }
}

beforeEach(() => {
  runQuery.mockReset()
  runDrilldown.mockReset()
})

describe('DashboardTile with a combine spec', () => {
  it('runs its own project as usual and the other with its own token and project, at the same time', async () => {
    let answerOwn
    const { wrapper, tile, lastParams } = mountTile()
    const own = jest
      .spyOn(tile, 'executeQueryWithForceRetry')
      .mockReturnValue(new Promise((resolve) => (answerOwn = resolve)))
    runQuery.mockResolvedValue(OTHER_ANSWER)

    const run = tile.processTile({ isCachedRefresh: true })
    await flush()

    // Both asked before the own one answers
    expect(own).toHaveBeenCalledTimes(1)
    expect(own.mock.calls[0][0]).toMatchObject({ token: 'own-token', projectId: 'p-own', dashboardId: 'dashboard-1' })
    expect(runQuery).toHaveBeenCalledTimes(1)
    expect(runQuery.mock.calls[0][0]).toMatchObject({
      token: 'other-token',
      projectId: 'p-other',
      query: 'value by class',
      tableFilters: [],
      orders: [],
      skipQueryValidation: true,
      sourceQuery: undefined,
      allowSuggestions: false,
    })

    answerOwn(OWN_ANSWER)
    const result = await run
    await flush()

    const response = lastParams().queryResponse
    expect(response.data.data.combined.sources.map((s) => [s.label, s.ok])).toEqual([
      ['Own', true],
      ['Other', true],
    ])
    expect(response.data.data.rows).toEqual([
      ['A', 10, 'Own'],
      ['B', 20, 'Own'],
      ['A', 1, 'Other'],
      ['B', 2, 'Other'],
    ])
    // The tile keeps its own project's query id, which its next run sends as the source query
    expect(lastParams().queryId).toBe('q_own')
    expect(result.queryId).toBe('q_own')
    expect(lastParams().displayType).toBe('stacked_column')

    wrapper.unmount()
  })

  it('shows the source that answered, names the missing one and gives no total', async () => {
    const { wrapper, tile, lastParams } = mountTile({ tile: makeTile({ combine: { ...COMBINE, view: 'total' } }) })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockRejectedValue({ data: { reference_id: '1.1.550', message: 'Internal Service Error: oops' } })

    await tile.processTile()
    await flush()

    const data = lastParams().queryResponse.data.data
    expect(data.combined.effectiveView).toBe('source')
    expect(data.rows.map((row) => row[2])).toEqual(['Own', 'Own'])
    expect(data.combined.notes).toEqual([
      "Other isn't shown: Internal Service Error (1.1.550).",
      'No combined figure: Other is missing, so this shows each source.',
    ])

    wrapper.setProps({ tile: { ...makeTile({ combine: { ...COMBINE, view: 'total' } }), ...lastParams() } })
    expect(wrapper.find('.dashboard-tile-combine-notes').text()).toContain("Other isn't shown")
    expect(wrapper.find('.dashboard-tile-combine-source.missing').text()).toBe('Other')

    wrapper.unmount()
  })

  it("doesn't ask the other project with the tile's own token when the other token never comes", async () => {
    jest.useFakeTimers()
    const { wrapper, tile, lastParams } = mountTile({ authByProject: { 'p-own': OWN_AUTH } })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)

    const run = tile.processTile()
    await jest.advanceTimersByTimeAsync(15100)
    await run
    await jest.advanceTimersByTimeAsync(100)

    expect(runQuery).not.toHaveBeenCalled()
    expect(lastParams().queryResponse.data.data.combined.notes[0]).toBe(
      "Other isn't shown: There was no token for Other (1.1.401).",
    )

    jest.useRealTimers()
    wrapper.unmount()
  })

  it('switches view on the same answers, without asking again', async () => {
    const { wrapper, tile, lastParams } = mountTile()
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    wrapper.setProps({ tile: { ...makeTile(), ...lastParams() } })

    wrapper
      .find('.dashboard-tile-combine-view')
      .filterWhere((button) => button.text() === 'Table')
      .simulate('click')
    await flush()

    expect(runQuery).toHaveBeenCalledTimes(1)
    expect(lastParams().combine.view).toBe('table')
    expect(lastParams().displayType).toBe('table')
    expect(lastParams().queryResponse.data.data.columns.map((c) => c.name)).toEqual(['Class', 'Own', 'Other', 'Total'])
    expect(lastParams().queryResponse.data.data.rows).toEqual([
      ['A', 10, 1, 11],
      ['B', 20, 2, 22],
    ])

    wrapper.unmount()
  })

  it('keeps its answer in the browser: a local table, CSV from its rows, nothing that needs one query id', async () => {
    const { wrapper, tile, lastParams } = mountTile({
      isEditing: true,
      autoQLConfig: { projectId: 'p-own', enableNotifications: true },
    })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    wrapper.setProps({ tile: { ...makeTile(), ...lastParams(), displayType: 'table' } })
    await flush()
    wrapper.update()

    const queryOutput = wrapper.find(QueryOutput)
    expect(queryOutput.prop('isDashboardEditing')).toBe(false)
    expect(queryOutput.prop('allowColumnAddition')).toBe(false)
    expect(queryOutput.prop('drilldownFn')).toBe(tile.runCombinedDrilldown)
    // The host's settings go through as they are: the toolbar knows a combined answer by itself
    expect(queryOutput.prop('autoQLConfig')).toMatchObject({ projectId: 'p-own', enableNotifications: true })
    const toolbar = wrapper.find(OptionsToolbar)
    const buttons = toolbar.instance().getShouldShowButtonObj(toolbar.props())
    expect(buttons).toMatchObject({
      showSaveAsCSVButton: true,
      showReportProblemButton: false,
      showCreateNotificationIcon: false,
      showMagicWandButton: false,
    })

    wrapper.unmount()
  })

  it("drills a bar of one source into that source's answer, with its token and query id", async () => {
    const { wrapper, tile } = mountTile()
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    const drilled = answer({ queryId: 'q_drill', label: 'other', value: 1 })
    runDrilldown.mockResolvedValue(drilled)

    const response = await tile.runCombinedDrilldown({
      groupBys: [
        { name: 'Class', value: 'B', operator: '=' },
        { name: 'Source', value: 'Other', operator: '=' },
      ],
      pageSize: 50,
    })

    expect(runDrilldown).toHaveBeenCalledTimes(1)
    expect(runDrilldown.mock.calls[0][0]).toMatchObject({
      token: 'other-token',
      projectId: 'p-other',
      queryID: 'q_other',
      groupBys: [{ name: 'other.class', value: 'B', operator: '=' }],
    })
    // The source's answer as it came, named with its source: the drilldown window asks that source for more
    expect(response.data).toBe(drilled.data)
    expect(getCombinedDrilldownSource(response)).toEqual({ projectId: 'p-other', label: 'Other' })

    wrapper.unmount()
  })

  it('drills a total into every source and stacks their answers in the browser', async () => {
    const { wrapper, tile } = mountTile()
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    runDrilldown.mockImplementation(({ projectId }) =>
      Promise.resolve(answer({ queryId: `q_drill_${projectId}`, label: projectId, value: 3 })),
    )

    const response = await tile.runCombinedDrilldown({
      groupBys: [{ name: 'Class', value: 'A', operator: '=' }],
      pageSize: 50000,
    })

    expect(runDrilldown.mock.calls.map(([request]) => [request.projectId, request.token, request.queryID])).toEqual([
      ['p-own', 'own-token', 'q_own'],
      ['p-other', 'other-token', 'q_other'],
    ])
    expect(response.data.data.combined).toMatchObject({ drilldown: true, notes: [] })
    expect(getCombinedDrilldownSource(response)).toBeUndefined()
    expect(response.data.data.rows.map((row) => row[row.length - 1])).toEqual(['Own', 'Own', 'Other', 'Other'])

    wrapper.unmount()
  })

  it('asks the host for a fresh token when another source turns its token away, and asks once more', async () => {
    const authByProject = { 'p-own': OWN_AUTH, 'p-other': OTHER_AUTH }
    const onTileAuthExpired = jest.fn((projectId) => {
      authByProject[projectId] = { ...OTHER_AUTH, token: 'fresh-other-token' }
    })
    const { wrapper, tile, lastParams } = mountTile({ authByProject, onTileAuthExpired })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery
      .mockRejectedValueOnce({ status: 401, data: { message: 'Unauthenticated' } })
      .mockResolvedValueOnce(OTHER_ANSWER)

    await tile.processTile()
    await flush()

    expect(onTileAuthExpired).toHaveBeenCalledWith('p-other')
    expect(runQuery.mock.calls.map(([request]) => request.token)).toEqual(['other-token', 'fresh-other-token'])
    expect(lastParams().queryResponse.data.data.combined.sources.map((s) => [s.label, s.ok])).toEqual([
      ['Own', true],
      ['Other', true],
    ])

    wrapper.unmount()
  })

  it('asks only once more: a source that turns the fresh token away too is named as missing', async () => {
    const authByProject = { 'p-own': OWN_AUTH, 'p-other': OTHER_AUTH }
    const onTileAuthExpired = jest.fn((projectId) => {
      authByProject[projectId] = { ...OTHER_AUTH, token: 'fresh-other-token' }
    })
    const { wrapper, tile, lastParams } = mountTile({ authByProject, onTileAuthExpired })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockRejectedValue({ status: 401, data: { message: 'Unauthenticated', reference_id: '1.1.401' } })

    await tile.processTile()
    await flush()

    expect(onTileAuthExpired).toHaveBeenCalledTimes(1)
    expect(runQuery).toHaveBeenCalledTimes(2)
    expect(lastParams().queryResponse.data.data.combined.sources.map((s) => [s.label, s.ok])).toEqual([
      ['Own', true],
      ['Other', false],
    ])

    wrapper.unmount()
  })

  it('drills into another source with a fresh token when that source turns its token away', async () => {
    const authByProject = { 'p-own': OWN_AUTH, 'p-other': OTHER_AUTH }
    const onTileAuthExpired = jest.fn((projectId) => {
      authByProject[projectId] = { ...OTHER_AUTH, token: 'fresh-other-token' }
    })
    const { wrapper, tile } = mountTile({ authByProject, onTileAuthExpired })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    const drilled = answer({ queryId: 'q_drill', label: 'other', value: 1 })
    runDrilldown
      .mockRejectedValueOnce({ status: 401, data: { message: 'Unauthenticated' } })
      .mockResolvedValueOnce(drilled)

    const response = await tile.runCombinedDrilldown({
      groupBys: [{ name: 'Source', value: 'Other', operator: '=' }],
      pageSize: 50,
    })

    expect(onTileAuthExpired).toHaveBeenCalledWith('p-other')
    expect(runDrilldown.mock.calls.map(([request]) => request.token)).toEqual(['other-token', 'fresh-other-token'])
    expect(response.data).toBe(drilled.data)

    wrapper.unmount()
  })

  it("keeps a combined answer's sorts, filters and made-up query id off the tile, which the dashboard service would run", async () => {
    const { wrapper, tile, lastParams, params } = mountTile({ isEditing: true })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    wrapper.setProps({ tile: { ...makeTile(), ...lastParams() } })
    const combinedResponse = lastParams().queryResponse
    params.length = 0

    tile.onTableParamsChange({}, { filters: [{ name: 'Source', value: 'Other' }], sorters: [{ id: 'Value' }] })
    tile.onNewQueryId(combinedResponse.data.data.query_id)
    tile.onColumnChange([], combinedResponse.data.data.columns, [], combinedResponse, { tableConfig: {} }, [])
    await flush()

    const saved = lastParams()
    expect(saved).not.toHaveProperty('tableFilters')
    expect(saved).not.toHaveProperty('orders')
    expect(saved).not.toHaveProperty('queryId')
    expect(saved).not.toHaveProperty('filters')
    expect(saved).not.toHaveProperty('columnSelects')
    expect(saved).not.toHaveProperty('displayOverrides')
    // How its columns show is kept
    expect(saved.columns).toBe(combinedResponse.data.data.columns)
    expect(saved.columnVisibility).toEqual({ Class: true, Value: true, Source: true })

    wrapper.unmount()
  })

  it("sends the dashboard's slicers to every source, the tile's own included", async () => {
    const slicer = { key: 'REGION', value: 'East', filter_type: 'include' }
    const { wrapper, tile } = mountTile({ dashboardSlicers: [slicer] })
    const own = jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)

    await tile.processTile()

    expect(own.mock.calls[0][0].filters).toEqual([slicer])
    expect(runQuery.mock.calls[0][0].filters).toEqual([slicer])

    wrapper.unmount()
  })

  it("forgets the answers it combined once the next run doesn't combine, so a view click keeps only the choice", async () => {
    const { wrapper, tile, lastParams, params } = mountTile()
    const own = jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    expect(tile.combined).toBeDefined()

    // The next question fails on every source
    const failure = { data: { reference_id: '1.1.550', message: 'Internal Service Error' } }
    own.mockRejectedValue(failure)
    runQuery.mockRejectedValue(failure)
    await tile.processTile({ query: 'something else' })
    await flush()
    expect(tile.combined).toBeUndefined()
    wrapper.setProps({ tile: { ...makeTile(), ...lastParams() } })
    params.length = 0

    wrapper
      .find('.dashboard-tile-combine-view')
      .filterWhere((button) => button.text() === 'Table')
      .simulate('click')
    await flush()

    // The choice is kept for the next answer; the failed answer isn't replaced by the first question's rows
    expect(params).toContainEqual({ combine: { ...COMBINE, view: 'table' } })
    expect(params.some((p) => 'queryResponse' in p)).toBe(false)
    expect(runQuery).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  it('asks the sources again before switching views or drilling on a combined answer shown as it was saved', async () => {
    // A combined answer made in another session, saved with the tile
    const { wrapper: first, tile: firstTile, lastParams: firstParams } = mountTile()
    jest.spyOn(firstTile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await firstTile.processTile()
    await flush()
    const saved = { ...makeTile(), ...firstParams() }
    first.unmount()
    runQuery.mockReset()

    // The dashboard draws it without running its tiles
    const { wrapper, tile, lastParams } = mountTile({ tile: saved })
    expect(tile.combined).toBeUndefined()
    const own = jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)

    wrapper
      .find('.dashboard-tile-combine-view')
      .filterWhere((button) => button.text() === 'Table')
      .simulate('click')
    await flush()

    expect(own).toHaveBeenCalledTimes(1)
    expect(runQuery).toHaveBeenCalledTimes(1)
    expect(lastParams().combine.view).toBe('table')
    expect(lastParams().queryResponse.data.data.columns.map((c) => c.name)).toEqual(['Class', 'Own', 'Other', 'Total'])

    // The answers stay for a drilldown, with no more asking
    runDrilldown.mockResolvedValue(answer({ queryId: 'q_drill', label: 'own', value: 1 }))
    await tile.runCombinedDrilldown({ groupBys: [{ name: 'Class', value: 'A' }], pageSize: 50 })
    expect(own).toHaveBeenCalledTimes(1)
    expect(runDrilldown).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  it("drills with the table's filters as each source names them, and into the source of a table view's column", async () => {
    const { wrapper, tile } = mountTile({ tile: makeTile({ combine: { ...COMBINE, view: 'table' } }) })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    runDrilldown.mockResolvedValue(answer({ queryId: 'q_drill', label: 'other', value: 1 }))

    await tile.runCombinedDrilldown({
      groupBys: [{ name: 'Class', value: 'B', operator: '=' }],
      tableFilters: [{ name: 'Class', value: 'B', operator: '=' }],
      columnName: 'Other',
      pageSize: 50,
    })

    expect(runDrilldown).toHaveBeenCalledTimes(1)
    expect(runDrilldown.mock.calls[0][0]).toMatchObject({
      token: 'other-token',
      projectId: 'p-other',
      groupBys: [{ name: 'other.class', value: 'B', operator: '=' }],
      tableFilters: [{ name: 'other.class', value: 'B', operator: '=' }],
    })

    wrapper.unmount()
  })

  it("asks the host for a fresh token when the tile's own source turns its drilldown away, and drills once more", async () => {
    const authByProject = { 'p-own': OWN_AUTH, 'p-other': OTHER_AUTH }
    const onTileAuthExpired = jest.fn((projectId) => {
      authByProject[projectId] = { ...OWN_AUTH, token: 'fresh-own-token' }
    })
    const { wrapper, tile } = mountTile({ authByProject, onTileAuthExpired })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    const drilled = answer({ queryId: 'q_drill', label: 'own', value: 1 })
    runDrilldown
      .mockRejectedValueOnce({ status: 401, data: { message: 'Unauthenticated' } })
      .mockResolvedValueOnce(drilled)

    const response = await tile.runCombinedDrilldown({
      groupBys: [{ name: 'Source', value: 'Own', operator: '=' }],
      pageSize: 50,
    })

    expect(onTileAuthExpired).toHaveBeenCalledWith('p-own')
    expect(runDrilldown.mock.calls.map(([request]) => request.token)).toEqual(['own-token', 'fresh-own-token'])
    expect(response.data).toBe(drilled.data)

    wrapper.unmount()
  })

  it('presses the view it shows, and keeps a click on that view as the choice without building it again', async () => {
    const { wrapper, tile, lastParams, params } = mountTile({
      tile: makeTile({ combine: { ...COMBINE, view: 'total' } }),
    })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockRejectedValue({ data: { reference_id: '1.1.550', message: 'Internal Service Error' } })
    await tile.processTile()
    await flush()
    wrapper.setProps({ tile: { ...makeTile({ combine: { ...COMBINE, view: 'total' } }), ...lastParams() } })

    // A source is missing, so the total gives way to each source
    const pressed = () =>
      wrapper
        .find('.dashboard-tile-combine-view')
        .filterWhere((button) => button.prop('aria-pressed'))
        .map((button) => button.text())
    expect(pressed()).toEqual(['By source'])

    params.length = 0
    wrapper
      .find('.dashboard-tile-combine-view')
      .filterWhere((button) => button.text() === 'By source')
      .simulate('click')
    await flush()

    // Kept as the choice; the answer shown isn't built again, and its view settings stay
    expect(params).toContainEqual({ combine: { ...COMBINE, view: 'source' } })
    expect(params.some((p) => 'queryResponse' in p)).toBe(false)

    wrapper.unmount()
  })

  it('runs a tile without a combine spec as before', async () => {
    const { wrapper, tile } = mountTile({ tile: makeTile({ combine: undefined }) })
    const own = jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)

    await tile.processTile()

    expect(own).toHaveBeenCalledTimes(1)
    expect(runQuery).not.toHaveBeenCalled()

    wrapper.unmount()
  })
})

describe('DashboardTile with a combine spec while combined tiles are off', () => {
  // A combined answer as a tile saved while combined tiles were on keeps it, and the tile query may hand it back
  const makeStoredCombinedAnswer = async () => {
    const { wrapper, tile, lastParams } = mountTile()
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    const stored = lastParams()
    wrapper.unmount()
    runQuery.mockReset()
    return stored
  }

  it('asks only its own source with its saved settings, shows no sources or views, and keeps its spec', async () => {
    const tableFilters = [{ name: 'own.class', value: 'A', operator: '=' }]
    const { wrapper, tile, params, lastParams } = mountTile({
      enableCombinedTiles: false,
      tile: makeTile({ tableFilters, queryId: 'q_saved' }),
    })
    const own = jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)

    await tile.processTile()
    await flush()

    expect(own).toHaveBeenCalledTimes(1)
    expect(own.mock.calls[0][0]).toMatchObject({ token: 'own-token', projectId: 'p-own', tableFilters })
    expect(runQuery).not.toHaveBeenCalled()
    expect(lastParams().queryResponse).toBe(OWN_ANSWER)
    expect(params.some((p) => 'combine' in p)).toBe(false)

    wrapper.setProps({ tile: { ...makeTile({ tableFilters }), ...lastParams() } })
    await flush()
    wrapper.update()
    expect(wrapper.find('.dashboard-tile-combine-bar').exists()).toBe(false)
    expect(wrapper.find(QueryOutput).exists()).toBe(true)
    expect(wrapper.find(QueryOutput).prop('drilldownFn')).toBeUndefined()

    wrapper.unmount()
  })

  it('asks its own source again rather than show a combined answer stored with it', async () => {
    const stored = await makeStoredCombinedAnswer()
    expect(stored.queryResponse.data.data.combined).toBeDefined()
    // View settings made for the combined columns
    const savedTile = makeTile({
      ...stored,
      queryId: 'q_own',
      columns: stored.queryResponse.data.data.columns,
      dataConfig: { tableConfig: { stringColumnIndices: [0, 2], numberColumnIndices: [1] } },
      axisSorts: { Source: 'asc' },
    })
    const { wrapper, tile, lastParams } = mountTile({ enableCombinedTiles: false, tile: savedTile })
    // Until then it isn't drawn as if it were one source's rows
    expect(wrapper.find(QueryOutput).exists()).toBe(false)

    const asked = jest
      .spyOn(tile, 'executeQueryWithForceRetry')
      .mockResolvedValueOnce(stored.queryResponse)
      .mockResolvedValueOnce(OWN_ANSWER)
    await tile.processTile({ isCachedRefresh: true })
    await flush()

    // The tile query handed back the combined answer, so the source itself was asked
    expect(asked).toHaveBeenCalledTimes(2)
    expect(asked.mock.calls[1][1]).toBe(runQuery)
    expect(runQuery).not.toHaveBeenCalled()
    expect(lastParams().queryResponse).toBe(OWN_ANSWER)
    // A cached refresh keeps the tile's saved query id, its own source's
    expect('queryId' in lastParams()).toBe(false)
    // The settings made for the combined columns are cleared; the spec and display type stay
    expect(lastParams()).toHaveProperty('columns', undefined)
    expect(lastParams()).toHaveProperty('dataConfig', undefined)
    expect(lastParams()).toHaveProperty('axisSorts', undefined)
    expect('combine' in lastParams()).toBe(false)
    expect('displayType' in lastParams()).toBe(false)

    wrapper.setProps({ tile: { ...savedTile, ...lastParams() } })
    await flush()
    wrapper.update()
    expect(wrapper.find(QueryOutput).exists()).toBe(true)
    expect(wrapper.find(QueryOutput).prop('queryResponse')).toBe(OWN_ANSWER)

    wrapper.unmount()
  })
})
