import React from 'react'
import { act } from 'react-dom/test-utils'
import { mount } from 'enzyme'
import { Dashboard } from '../Dashboard'
import { DashboardTile } from '../DashboardTile/DashboardTile'
import DrilldownModal from '../DrilldownModal'
import DrilldownTable from '../DrilldownTable'
import { QueryOutput } from '../../QueryOutput'
import { stackDrilldownAnswers } from '../combineTile'
import CombinedNotes from '../CombinedNotes'

jest.mock('tabulator-tables', () => require('../../../../test/utils/tabulatorMockFactory')())
// The grid only places tiles; jsdom has no width for it to measure.
jest.mock('react-grid-layout', () => {
  const RGL = require('react').forwardRef(({ children }, ref) => <div ref={ref}>{children}</div>)
  return { __esModule: true, default: RGL, WidthProvider: (C) => C }
})

// Combined tiles (combineTile.js) are off unless the host turns them on. A combined tile's drilldown into one of its
// sources is that source's answer, so the drilldown pop-up asks that source for anything more, with its token; a
// drilldown into several sources is stacked in the browser, and the pop-up keeps to it.

const DASHBOARD_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'p1-token' }
const P2_AUTH = { ...DASHBOARD_AUTH, token: 'p2-token' }
const P3_AUTH = { ...DASHBOARD_AUTH, token: 'p3-token' }
const TILE = {
  key: 'tile-1',
  i: 'tile-1',
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  query: 'accounts by type',
  title: 'Accounts',
  projectId: 'p2',
  combine: {
    version: 1,
    sources: [
      { projectId: 'p2', label: 'Ledger' },
      { projectId: 'p3', label: 'Vault' },
    ],
  },
}

const getterFor = (authByProject) => (projectId) => authByProject[projectId]

const accountsAnswer = (queryId, rows) => ({
  data: {
    reference_id: '1.1.210',
    message: 'Success',
    data: {
      query_id: queryId,
      text: 'Drilldown: accounts by type',
      display_type: 'data',
      columns: [{ name: 'account_number', display_name: 'Account Number', is_visible: true, type: 'STRING' }],
      rows,
      count_rows: rows.length,
    },
  },
})

const LEDGER_DRILLDOWN = accountsAnswer('q_ledger_drill', [['L-1'], ['L-2']])
const VAULT_DRILLDOWN = accountsAnswer('q_vault_drill', [['V-1']])

const mountDashboard = (props = {}) => {
  const ref = React.createRef()
  const wrapper = mount(
    <Dashboard
      ref={ref}
      authentication={DASHBOARD_AUTH}
      autoQLConfig={{ projectId: 'p1' }}
      tiles={[TILE]}
      getAuthenticationForProject={getterFor({ p2: P2_AUTH, p3: P3_AUTH })}
      {...props}
    />,
  )
  return { wrapper, dashboard: ref.current }
}

const openDrilldown = (wrapper, dashboard, response) => {
  act(() => dashboard.onDrilldownStart({ tileId: 'tile-1' }))
  act(() => dashboard.onDrilldownEnd({ response, drilldownFilters: [] }))
  wrapper.update()
  return wrapper.find(DrilldownModal)
}

describe('Dashboard with combined tiles', () => {
  it('leaves combined tiles off unless the host turns them on, and tells its tiles', () => {
    const off = mountDashboard()
    expect(off.wrapper.find(DashboardTile).first().prop('enableCombinedTiles')).toBe(false)
    off.wrapper.unmount()

    const on = mountDashboard({ enableCombinedTiles: true })
    expect(on.wrapper.find(DashboardTile).first().prop('enableCombinedTiles')).toBe(true)
    on.wrapper.unmount()
  })

  it("opens a drilldown into one source with that source's token and project, not the tile's", () => {
    const { wrapper, dashboard } = mountDashboard({ enableCombinedTiles: true })
    const response = stackDrilldownAnswers({
      combined: { sourceColumn: 'Source' },
      results: [{ projectId: 'p3', label: 'Vault', response: VAULT_DRILLDOWN }],
    })

    const modal = openDrilldown(wrapper, dashboard, response)

    // Its own requests (paging, sorting, filtering, CSV, report a problem) go out with what it was handed
    expect(modal.prop('authentication')).toBe(P3_AUTH)
    expect(modal.prop('autoQLConfig')).toMatchObject({ projectId: 'p3' })

    wrapper.unmount()
  })

  it("keeps the tile's token and project for a drilldown stacked in the browser from several sources", () => {
    const { wrapper, dashboard } = mountDashboard({ enableCombinedTiles: true })
    const response = stackDrilldownAnswers({
      combined: { sourceColumn: 'Source' },
      results: [
        { projectId: 'p2', label: 'Ledger', response: LEDGER_DRILLDOWN },
        { projectId: 'p3', label: 'Vault', response: VAULT_DRILLDOWN },
      ],
    })

    const modal = openDrilldown(wrapper, dashboard, response)

    expect(modal.prop('authentication')).toBe(P2_AUTH)
    expect(modal.prop('autoQLConfig')).toMatchObject({ projectId: 'p2' })

    wrapper.unmount()
  })

  it("goes back to the tile's project once the next drilldown starts", () => {
    const { wrapper, dashboard } = mountDashboard({ enableCombinedTiles: true })
    const response = stackDrilldownAnswers({
      combined: { sourceColumn: 'Source' },
      results: [{ projectId: 'p3', label: 'Vault', response: VAULT_DRILLDOWN }],
    })
    openDrilldown(wrapper, dashboard, response)

    act(() => dashboard.onDrilldownStart({ tileId: 'tile-1' }))
    wrapper.update()

    expect(wrapper.find(DrilldownModal).prop('authentication')).toBe(P2_AUTH)

    wrapper.unmount()
  })
})

describe('DrilldownTable', () => {
  it('names what a drilldown stacked in the browser leaves out, and asks the server nothing about its filters', () => {
    const response = stackDrilldownAnswers({
      combined: { sourceColumn: 'Source' },
      results: [
        { projectId: 'p2', label: 'Ledger', response: LEDGER_DRILLDOWN },
        { projectId: 'p3', label: 'Vault', response: { data: { reference_id: '1.1.550', message: 'Timeout: slow' } } },
      ],
    })
    const wrapper = mount(<DrilldownTable queryResponse={response} showQueryInterpretation />)

    expect(wrapper.find('div.dashboard-drilldown-combine-notes').text()).toBe("Vault isn't shown: Timeout (1.1.550).")
    expect(wrapper.find(QueryOutput).prop('showQueryInterpretation')).toBe(false)

    wrapper.unmount()
  })

  it('shows one source’s drilldown as any other', () => {
    const response = stackDrilldownAnswers({
      combined: { sourceColumn: 'Source' },
      results: [{ projectId: 'p3', label: 'Vault', response: VAULT_DRILLDOWN }],
    })
    const wrapper = mount(<DrilldownTable queryResponse={response} showQueryInterpretation />)

    expect(wrapper.find('div.dashboard-drilldown-combine-notes').exists()).toBe(false)
    expect(wrapper.find(QueryOutput).prop('showQueryInterpretation')).toBe(true)

    wrapper.unmount()
  })
})

describe('CombinedNotes', () => {
  it('shows each note once, and nothing without notes', () => {
    const wrapper = mount(<CombinedNotes notes={['Vault has no rows.', 'Vault has no rows.', 'Ledger is slow.']} />)
    expect(wrapper.find('p').map((p) => p.text())).toEqual(['Vault has no rows.', 'Ledger is slow.'])
    expect(wrapper.find('div[role="status"]').hasClass('dashboard-tile-combine-notes')).toBe(true)
    wrapper.unmount()

    expect(mount(<CombinedNotes notes={[]} />).html()).toBeNull()
  })
})
