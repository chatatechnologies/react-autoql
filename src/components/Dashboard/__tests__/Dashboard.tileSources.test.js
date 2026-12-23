import React from 'react'
import PropTypes from 'prop-types'
import { act } from 'react-dom/test-utils'
import { mount } from 'enzyme'
import { REQUEST_CANCELLED_ERROR, runQuery, runCachedDashboardQueryPost, runDrilldown } from 'autoql-fe-utils'
import { Dashboard } from '../Dashboard'
import { DashboardTile } from '../DashboardTile/DashboardTile'

jest.mock('tabulator-tables', () => require('../../../../test/utils/tabulatorMockFactory')())
// The grid only places tiles; jsdom has no width for it to measure.
jest.mock('react-grid-layout', () => {
  const RGL = require('react').forwardRef(({ children }, ref) => <div ref={ref}>{children}</div>)
  return { __esModule: true, default: RGL, WidthProvider: (C) => C }
})
jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  runQuery: jest.fn(),
  runCachedDashboardQueryPost: jest.fn(),
  runDrilldown: jest.fn(),
}))

// The data sources window on a dashboard that keeps what its tiles set, as a host does: what applying it puts on a
// tile, what the tile then asks, and what undo brings back.

const LEDGER = { projectId: 'p-ledger', label: 'Ledger' }
const VAULT = { projectId: 'p-vault', label: 'Vault' }
const DESK = { projectId: 'p-desk', label: 'Desk' }
const PROJECTS = [LEDGER, VAULT, DESK].map(({ projectId, label }) => ({ projectId, displayName: label }))
const LEDGER_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'p-ledger-token' }

const column = (overrides) => ({ groupable: false, is_visible: true, type: 'STRING', ...overrides })

const byClass = (name, value) => ({
  columns: [
    column({ name: `${name}.class`, display_name: 'Class', groupable: true }),
    column({ name: `sum(${name}.value)`, display_name: 'Value', type: 'DOLLAR_AMT' }),
  ],
  rows: [
    ['A', value],
    ['B', value * 2],
  ],
})

const total = (name, value, type = 'DOLLAR_AMT') => ({
  columns: [column({ name: `sum(${name}.value)`, display_name: 'Total Value', type })],
  rows: [[value]],
})

// What each project knows, by question
const ANSWERS = {
  'value by class': { 'p-ledger': byClass('l', 10), 'p-vault': byClass('v', 1), 'p-desk': byClass('d', 5) },
  'total value': { 'p-ledger': total('l', 30), 'p-vault': total('v', 3), 'p-desk': total('d', 15, 'QUANTITY') },
}

let queryCount

const answerTo = ({ query, projectId }) => {
  queryCount += 1
  const data = ANSWERS[query][projectId]
  return {
    data: {
      reference_id: '1.1.210',
      message: 'Success',
      data: {
        query_id: `q_${projectId}_${queryCount}`,
        text: query,
        display_type: 'data',
        ...data,
        count_rows: data.rows.length,
        fe_req: { text: query },
      },
    },
  }
}

const makeTile = (overrides = {}) => ({
  key: 'tile-1',
  i: 'tile-1',
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  query: 'value by class',
  title: 'Value',
  projectId: 'p-ledger',
  queryId: 'q_saved',
  queryResponse: answerTo({ query: overrides.query ?? 'value by class', projectId: 'p-ledger' }),
  ...overrides,
})

const COMBINE = { version: 1, sources: [LEDGER, VAULT], view: 'source' }

class Host extends React.Component {
  static propTypes = { tile: PropTypes.object, dashboardProps: PropTypes.object }

  state = { tiles: this.props.tile ? [this.props.tile] : [] }

  dashboardRef = React.createRef()

  render = () => (
    <Dashboard
      ref={this.dashboardRef}
      isEditing
      enableCombinedTiles
      authentication={LEDGER_AUTH}
      autoQLConfig={{ projectId: 'p-ledger', enableAutocomplete: false }}
      projectSelectList={PROJECTS}
      tiles={this.state.tiles}
      onChange={(tiles) => this.setState({ tiles })}
      {...this.props.dashboardProps}
    />
  )
}

let wrapper

// Long enough for the tile's and the dashboard's debounced changes, one after the other
const settle = async (ms = 260) => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)))
  wrapper.update()
}

const setup = ({ tile = makeTile(), tokens = {}, ...props } = {}) => {
  const authByProject = {}
  PROJECTS.forEach(({ projectId }) => {
    authByProject[projectId] = { ...LEDGER_AUTH, token: `${projectId}-token` }
  })
  Object.assign(authByProject, tokens)
  const dashboardProps = { getAuthenticationForProject: (projectId) => authByProject[projectId], ...props }
  wrapper = mount(<Host tile={tile} dashboardProps={dashboardProps} />)
  runQuery.mockClear()

  const dashboard = wrapper.instance().dashboardRef.current
  const button = (text) =>
    wrapper
      .find('button')
      .filterWhere((node) => node.text() === text)
      .first()
  return {
    authByProject,
    dashboard,
    tile: () => wrapper.state('tiles')[0],
    tileInstance: () => wrapper.find(DashboardTile).first().instance(),
    // Each question asked since the mount, with the token it was asked with
    asked: () => runQuery.mock.calls.map(([{ projectId, token, query }]) => [projectId, token, query]),
    openSources: () => {
      wrapper.find('button.dashboard-tile-project-button').simulate('click')
      wrapper.update()
    },
    toggle: (label) =>
      wrapper
        .find('label.react-autoql-tile-source')
        .filterWhere((node) => node.text().startsWith(label))
        .find('input')
        .simulate('change'),
    apply: () => button('Apply').simulate('click'),
    notes: () => wrapper.find('p.react-autoql-tile-sources-note').map((note) => note.text()),
    clickView: (label) => button(label).simulate('click'),
    ask: (query) =>
      wrapper
        .find('input.dashboard-tile-input.query')
        .simulate('keydown', { key: 'Enter', target: { value: query, blur: () => {} } }),
    undo: async () => {
      act(() => dashboard.undo())
      await settle()
    },
    redo: async () => {
      act(() => dashboard.redo())
      await settle()
    },
  }
}

const shownRows = (tile) => tile.queryResponse.data.data.rows

// A source that answers when told to, unless it's cancelled first
const answerLate = (lateProjectId) => {
  let isCancelled = false
  const late = { isCancelled: () => isCancelled }
  runQuery.mockImplementation(async (request) => {
    if (request.projectId === lateProjectId) {
      await new Promise((resolve, reject) => {
        late.answer = resolve
        request.cancelToken.promise.then(() => {
          isCancelled = true
          reject({ data: { message: REQUEST_CANCELLED_ERROR } })
        })
      })
    }
    return answerTo(request)
  })
  return late
}

beforeEach(() => {
  queryCount = 0
  runQuery.mockReset().mockImplementation(async (request) => answerTo(request))
  runCachedDashboardQueryPost.mockReset().mockImplementation(async (request) => answerTo(request))
  runDrilldown.mockReset()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('The data sources of a tile', () => {
  it('combines the ticked sources with the answers the window asked for, and asks nothing twice', async () => {
    const page = setup()
    page.openSources()
    page.toggle('Vault')
    await settle()
    expect(page.asked()).toEqual([
      ['p-ledger', 'p-ledger-token', 'value by class'],
      ['p-vault', 'p-vault-token', 'value by class'],
    ])
    // Nothing about the tile changes until it's applied
    expect(page.tile().combine).toBeUndefined()

    page.apply()
    await settle()
    expect(runQuery).toHaveBeenCalledTimes(2)
    expect(page.tile()).toMatchObject({
      projectId: 'p-ledger',
      combine: COMBINE,
      displayType: 'stacked_column',
      // The own source's own query, which the dashboard service can run and a click can drill
      queryId: runQuery.mock.results[0] && (await runQuery.mock.results[0].value).data.data.query_id,
    })
    expect(shownRows(page.tile())).toEqual([
      ['A', 10, 'Ledger'],
      ['B', 20, 'Ledger'],
      ['A', 1, 'Vault'],
      ['B', 2, 'Vault'],
    ])
  })

  it('opens a single number that adds up on its total, also when it was applied before every answer was in', async () => {
    const page = setup({ tile: makeTile({ query: 'total value' }) })
    const vault = answerLate('p-vault')
    page.openSources()
    page.toggle('Vault')
    await settle()
    page.apply()
    await settle()
    expect(page.tileInstance().state.isTopExecuting).toBe(true)

    vault.answer()
    await settle()
    expect(runQuery).toHaveBeenCalledTimes(2)
    expect(page.tileInstance().state.isTopExecuting).toBe(false)
    expect(shownRows(page.tile())).toEqual([[33]])
    expect(page.tile().displayType).toBe('single-value')
    expect(wrapper.find('button[aria-pressed=true]').text()).toBe('Total')
  })

  it("clears what was made for one source's columns, and says so first", async () => {
    const page = setup({
      tile: makeTile({
        displayType: 'pie',
        tableFilters: [{ name: 'l.class', operator: '=', value: 'A' }],
        orders: [{ name: 'l.class', sort: 'DESC' }],
        columns: [{ name: 'l.class' }, { name: 'sum(l.value)', is_visible: false }],
        legendFilterConfig: { filteredOutLabels: ['B'] },
        pageSize: 500,
      }),
    })
    page.openSources()
    page.toggle('Vault')
    await settle()
    expect(page.notes()).toEqual(["This tile's filter and sort will be cleared. They only fit Ledger."])
    // The window asks for each source's whole answer
    expect(runQuery.mock.calls[0][0]).toMatchObject({ tableFilters: [], orders: [], filters: [], pageSize: undefined })

    page.apply()
    await settle()
    const { tableFilters, orders, columns, legendFilterConfig, title, pageSize } = page.tile()
    expect({ tableFilters, orders, columns, legendFilterConfig }).toEqual({})
    expect({ title, pageSize }).toEqual({ title: 'Value', pageSize: 500 })
  })

  describe('undo', () => {
    const FILTERS = [{ name: 'l.class', operator: '=', value: 'A' }]
    const combineWithVault = async (page) => {
      page.openSources()
      page.toggle('Vault')
      await settle()
      page.apply()
      await settle()
    }

    it('takes applied sources off in one step, with the settings and the answer from before', async () => {
      const page = setup({ tile: makeTile({ tableFilters: FILTERS, displayType: 'bar' }) })
      const answerBefore = page.tile().queryResponse.data.data.query_id
      await combineWithVault(page)
      runQuery.mockClear()

      await page.undo()
      expect(page.tile().combine).toBeUndefined()
      expect(page.tile()).toMatchObject({ tableFilters: FILTERS, displayType: 'bar', queryId: 'q_saved' })
      expect(page.tile().queryResponse.data.data.query_id).toBe(answerBefore)

      // Redo puts them back the same way, and their views still need no asking
      await page.redo()
      expect(page.tile()).toMatchObject({ combine: COMBINE, displayType: 'stacked_column', tableFilters: undefined })
      expect(shownRows(page.tile())).toHaveLength(4)
      page.clickView('Total')
      await settle()
      expect(shownRows(page.tile())).toEqual([
        ['A', 11],
        ['B', 22],
      ])
      expect(runQuery).not.toHaveBeenCalled()
    })

    it('stops the sources that are still answering', async () => {
      const page = setup({ tile: makeTile({ tableFilters: FILTERS }) })
      const vault = answerLate('p-vault')
      await combineWithVault(page)
      expect(page.tileInstance().state.isTopExecuting).toBe(true)

      await page.undo()
      expect(vault.isCancelled()).toBe(true)
      expect(page.tileInstance().state.isTopExecuting).toBe(false)
      expect(page.tile().combine).toBeUndefined()
      expect(page.tile().tableFilters).toEqual(FILTERS)
      expect(shownRows(page.tile())).toEqual([
        ['A', 10],
        ['B', 20],
      ])

      // Redone, the sources have no answer yet, so they're asked
      runQuery.mockReset().mockImplementation(async (request) => answerTo(request))
      await page.redo()
      expect(page.asked().map(([projectId]) => projectId)).toEqual(['p-ledger', 'p-vault'])
      expect(shownRows(page.tile())).toHaveLength(4)
      await page.undo()
      expect(page.tile().combine).toBeUndefined()
    })

    it('keeps the answer in the steps made while it was on its way', async () => {
      const page = setup()
      const vault = answerLate('p-vault')
      await combineWithVault(page)
      act(() => page.tileInstance().debouncedSetParamsForTile({ title: 'Value, both' }))
      await settle()
      vault.answer()
      await settle()
      expect(page.tile().title).toBe('Value, both')
      expect(shownRows(page.tile())).toHaveLength(4)

      await page.undo()
      expect(page.tile()).toMatchObject({ title: 'Value', combine: { sources: [LEDGER, VAULT] } })
      expect(shownRows(page.tile())).toHaveLength(4)
      await page.undo()
      expect(page.tile().combine).toBeUndefined()
      expect(shownRows(page.tile())).toHaveLength(2)
    })

    it('takes a question typed while it was on its way back in a step of its own', async () => {
      const page = setup()
      const vault = answerLate('p-vault')
      await combineWithVault(page)
      act(() => page.tileInstance().debounceQueryInputChange('total value'))
      await settle(900)
      expect(page.tile().query).toBe('total value')
      vault.answer()
      await settle()

      await page.undo()
      expect(page.tile()).toMatchObject({ query: 'value by class', combine: { sources: [LEDGER, VAULT] } })
      expect(shownRows(page.tile())).toHaveLength(4)
      await page.undo()
      expect(page.tile().query).toBe('value by class')
      expect(page.tile().combine).toBeUndefined()
      expect(shownRows(page.tile())).toHaveLength(2)
    })

    describe('on a tile that was just added', () => {
      const addTile = async (page) => {
        act(() => {
          page.dashboard.addTile()
        })
        await settle()
      }

      it('takes the sources off the tile, and only then the tile', async () => {
        const page = setup({ tile: null })
        await addTile(page)
        page.ask('value by class')
        await settle()
        await combineWithVault(page)
        expect(shownRows(page.tile())).toHaveLength(4)
        runQuery.mockClear()

        await page.undo()
        expect(page.tile()).toMatchObject({ query: 'value by class', projectId: 'p-ledger' })
        expect(page.tile().combine).toBeUndefined()
        expect(shownRows(page.tile())).toHaveLength(2)
        await page.redo()
        expect(page.tile()).toMatchObject({ combine: COMBINE, displayType: 'stacked_column' })
        expect(shownRows(page.tile())).toHaveLength(4)
        expect(runQuery).not.toHaveBeenCalled()

        await page.undo()
        await page.undo()
        expect(wrapper.state('tiles')).toEqual([])
      })

      it('takes sources picked before the first question back with the tile, as anything else it starts with', async () => {
        const page = setup({ tile: null })
        await addTile(page)
        await combineWithVault(page)
        page.ask('value by class')
        await settle()
        expect(shownRows(page.tile())).toHaveLength(4)

        await page.undo()
        expect(wrapper.state('tiles')).toEqual([])
      })
    })

    it('draws a view of the question it brought back, not of the one that was asked since', async () => {
      const page = setup({ tile: makeTile({ combine: COMBINE }) })
      act(() => {
        page.tileInstance().processTile()
      })
      await settle()
      page.ask('total value')
      await settle()
      expect(page.tile().query).toBe('total value')
      for (let step = 0; page.tile().query !== 'value by class' && step < 10; step += 1) {
        // eslint-disable-next-line no-await-in-loop
        await page.undo()
      }
      runQuery.mockClear()

      page.clickView('Total')
      await settle()
      expect(page.asked().map(([projectId, , query]) => [projectId, query])).toEqual([
        ['p-ledger', 'value by class'],
        ['p-vault', 'value by class'],
      ])
      expect(shownRows(page.tile())).toEqual([
        ['A', 11],
        ['B', 22],
      ])
    })
  })

  it('asks the sources a host puts on the tile itself, but not for another view or label', async () => {
    const page = setup()
    await settle()
    const putOnTile = async (combine) => {
      act(() => wrapper.setState(({ tiles }) => ({ tiles: [{ ...tiles[0], combine }] })))
      await settle()
    }
    await putOnTile(COMBINE)
    expect(page.asked().map(([projectId]) => projectId)).toEqual(['p-ledger', 'p-vault'])
    expect(shownRows(page.tile())).toHaveLength(4)

    await putOnTile({ ...COMBINE, sources: [LEDGER, { ...VAULT, label: 'The vault' }], view: 'table' })
    expect(runQuery).toHaveBeenCalledTimes(2)
  })

  it('names a source that failed under the tile', async () => {
    const page = setup()
    runQuery.mockImplementation(async (request) =>
      request.projectId === 'p-vault'
        ? Promise.reject({ response: { data: { message: 'Timeout: slow', reference_id: '1.1.550' } } })
        : answerTo(request),
    )
    page.openSources()
    page.toggle('Vault')
    await settle()
    page.apply()
    await settle()
    expect(runQuery).toHaveBeenCalledTimes(2)
    expect(shownRows(page.tile())).toHaveLength(2)
    expect(wrapper.find('.dashboard-tile-combine-notes').text()).toContain('Vault')
  })

  it('drops the answers still on their way for a question asked since', async () => {
    const page = setup()
    const vault = answerLate('p-vault')
    page.openSources()
    page.toggle('Vault')
    await settle()
    page.apply()
    await settle()
    runQuery.mockReset().mockImplementation(async (request) => answerTo(request))
    page.ask('total value')
    await settle()
    expect(vault.isCancelled()).toBe(true)
    expect(page.asked().map(([projectId, , query]) => [projectId, query])).toEqual([
      ['p-ledger', 'total value'],
      ['p-vault', 'total value'],
    ])
    expect(shownRows(page.tile())).toEqual([[33]])
  })

  it('keeps the chart picked on a combined tile when a source more gives the same columns', async () => {
    const page = setup({ tile: makeTile({ combine: COMBINE }) })
    act(() => {
      page.tileInstance().processTile()
    })
    await settle(400)
    act(() => page.tileInstance().state.responseRef.changeDisplayType('stacked_bar'))
    await settle()
    expect(page.tile().displayType).toBe('stacked_bar')
    page.openSources()
    page.toggle('Desk')
    await settle()
    page.apply()
    await settle()
    expect(page.tile().combine.sources).toEqual([LEDGER, VAULT, DESK])
    expect(shownRows(page.tile())).toHaveLength(6)
    expect(page.tile().displayType).toBe('stacked_bar')
  })

  it('moves a plain tile to another source as before, with its settings', async () => {
    const page = setup({ tile: makeTile({ displayType: 'pie' }) })
    page.openSources()
    page.toggle('Ledger')
    page.toggle('Vault')
    page.apply()
    await settle()
    expect(page.asked()).toEqual([['p-vault', 'p-vault-token', 'value by class']])
    expect(page.tile()).toMatchObject({ projectId: 'p-vault', displayType: 'pie' })
    expect(page.tile()).not.toHaveProperty('combine')
  })

  it('goes back to a plain tile when one source is left, and asks it as any tile does', async () => {
    const page = setup({ tile: makeTile({ combine: COMBINE, displayType: 'stacked_column' }) })
    page.openSources()
    await settle()
    page.toggle('Ledger')
    runQuery.mockClear()
    page.apply()
    await settle()

    expect(page.asked()).toEqual([['p-vault', 'p-vault-token', 'value by class']])
    expect(page.tile()).toMatchObject({ projectId: 'p-vault', combine: undefined })
    expect(page.tile().displayType).not.toBe('stacked_column')
    expect(shownRows(page.tile())).toEqual([
      ['A', 1],
      ['B', 2],
    ])
    expect(wrapper.find('.dashboard-tile-combine-bar').exists()).toBe(false)
  })

  it('keeps the sources and the view for a new question, and drops the pairs made for the old one', async () => {
    const page = setup({
      tile: makeTile({
        query: 'total value',
        combine: {
          version: 1,
          sources: [LEDGER, DESK],
          columns: [
            {
              as: 'Total Value',
              role: 'measure',
              total: 'sum',
              from: { 'p-ledger': 'sum(l.value)', 'p-desk': 'sum(d.value)' },
            },
          ],
          view: 'table',
        },
      }),
    })
    page.ask('value by class')
    await settle()

    // Asked once: the spec the run itself changed starts no other run
    expect(page.asked().map(([projectId]) => projectId)).toEqual(['p-ledger', 'p-desk'])
    expect(page.tile().combine).toEqual({ version: 1, sources: [LEDGER, DESK], view: 'table' })
    expect(shownRows(page.tile())).toEqual([
      ['A', 10, 5, 15],
      ['B', 20, 10, 30],
    ])
  })

  it('opens on the answers a combined tile has, and combines them another way without asking', async () => {
    const page = setup({
      tile: makeTile({ query: 'total value', combine: { version: 1, sources: [LEDGER, DESK], view: 'source' } }),
    })
    // As a dashboard runs when it opens: its cached answer names the query a click can drill
    runCachedDashboardQueryPost.mockImplementation(async (request) => {
      const response = answerTo(request)
      response.data.data.drilldown_query_id = 'q_drillable'
      return response
    })
    act(() => {
      page.tileInstance().processTile({ isCachedRefresh: true })
    })
    await settle()
    expect(runCachedDashboardQueryPost).toHaveBeenCalledTimes(1)
    runQuery.mockClear()

    page.openSources()
    expect(runQuery).not.toHaveBeenCalled()
    wrapper.find('input[aria-label="Add up Total Value"]').simulate('change')
    page.apply()
    await settle()

    expect(runQuery).not.toHaveBeenCalled()
    expect(page.tile().combine.columns).toEqual([
      {
        as: 'Total Value',
        role: 'measure',
        total: 'sum',
        from: { 'p-ledger': 'sum(l.value)', 'p-desk': 'sum(d.value)' },
      },
    ])
    expect(page.tile().queryId).toBe('q_drillable')
  })

  it('gets a token for a source no tile is on yet from the host, then asks it', async () => {
    const onTileAuthExpired = jest.fn()
    const page = setup({ tokens: { 'p-vault': undefined }, onTileAuthExpired })
    page.openSources()
    page.toggle('Vault')
    await settle()
    expect(onTileAuthExpired.mock.calls).toEqual([['p-vault']])
    expect(page.asked().map(([projectId]) => projectId)).toEqual(['p-ledger'])

    page.authByProject['p-vault'] = { ...LEDGER_AUTH, token: 'fresh-token' }
    await settle()
    expect(page.asked()[1]).toEqual(['p-vault', 'fresh-token', 'value by class'])
    expect(onTileAuthExpired).toHaveBeenCalledTimes(1)
  })

  it('takes sources for a tile with no question, and asks them once it has one', async () => {
    const page = setup({ tile: { ...makeTile(), query: '', queryResponse: undefined, queryId: undefined } })
    page.openSources()
    page.toggle('Vault')
    page.apply()
    await settle()
    expect(runQuery).not.toHaveBeenCalled()
    expect(page.tile().combine).toEqual({ version: 1, sources: [LEDGER, VAULT] })

    page.ask('total value')
    await settle()
    expect(page.asked().map(([projectId]) => projectId)).toEqual(['p-ledger', 'p-vault'])
    expect(shownRows(page.tile())).toEqual([[33]])
  })

  it('says what the button opens, and marks a tile that is on more than the default source', () => {
    setup({ tile: makeTile({ combine: COMBINE }) })
    const button = () => wrapper.find('button.dashboard-tile-project-button')
    expect(button().prop('aria-label')).toBe('Data sources')
    expect(button().prop('data-tooltip-content')).toBe('Data sources: Ledger + Vault')
    expect(button().find('.dashboard-tile-project-button-indicator').exists()).toBe(true)
    wrapper.unmount()

    setup()
    expect(button().prop('data-tooltip-content')).toBe('Data sources: Ledger')
    expect(button().find('.dashboard-tile-project-button-indicator').exists()).toBe(false)
    wrapper.unmount()

    // With one source left to choose from, only a combined tile has something to change
    setup({ projectSelectList: undefined })
    expect(button().exists()).toBe(false)
    wrapper.unmount()
    setup({ projectSelectList: undefined, tile: makeTile({ combine: COMBINE }) })
    expect(button().exists()).toBe(true)
  })

  it('changes the project of a tile as before while combined tiles are off', () => {
    const page = setup({ enableCombinedTiles: false, tile: makeTile({ combine: COMBINE }) })
    expect(wrapper.find('button.dashboard-tile-project-button').prop('aria-label')).toBe('Change project')
    page.openSources()
    expect(wrapper.find('label.react-autoql-tile-source').exists()).toBe(false)
    expect(wrapper.find('.react-autoql-modal-header-title-text').hostNodes().first().text()).toBe('Change Project')
  })

  it("leaves a tile's sources alone while combined tiles are off", async () => {
    const page = setup({ enableCombinedTiles: false })
    await settle()
    act(() => wrapper.setState(({ tiles }) => ({ tiles: [{ ...tiles[0], combine: COMBINE }] })))
    await settle()
    expect(runQuery).not.toHaveBeenCalled()
    expect(page.tile().combine).toEqual(COMBINE)
  })
})
