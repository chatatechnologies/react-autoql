import React from 'react'
import { mount } from 'enzyme'
import { runQuery, runDrilldown } from 'autoql-fe-utils'
import { DashboardTile } from '../DashboardTile'
import { QueryOutput } from '../../../QueryOutput'
import { OptionsToolbar } from '../../../OptionsToolbar'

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

  it('keeps its answer in the browser: a local table, no CSV, alerts or report-a-problem, and its own drilldowns', async () => {
    const { wrapper, tile, lastParams } = mountTile({ isEditing: true })
    jest.spyOn(tile, 'executeQueryWithForceRetry').mockResolvedValue(OWN_ANSWER)
    runQuery.mockResolvedValue(OTHER_ANSWER)
    await tile.processTile()
    await flush()
    wrapper.setProps({ tile: { ...makeTile(), ...lastParams() } })

    const queryOutput = wrapper.find(QueryOutput)
    expect(queryOutput.prop('isDashboardEditing')).toBe(false)
    expect(queryOutput.prop('allowColumnAddition')).toBe(false)
    expect(queryOutput.prop('drilldownFn')).toBe(tile.runCombinedDrilldown)
    expect(queryOutput.prop('autoQLConfig')).toMatchObject({ enableCSVDownload: false, enableNotifications: false })
    const toolbar = wrapper.find(OptionsToolbar)
    expect(toolbar.prop('autoQLConfig')).toMatchObject({ enableCSVDownload: false, enableReportProblem: false })
    expect(toolbar.prop('hideReportProblem')).toBe(true)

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
    expect(response).toBe(drilled)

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
