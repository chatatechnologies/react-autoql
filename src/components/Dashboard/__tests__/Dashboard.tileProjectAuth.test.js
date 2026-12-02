import React from 'react'
import { act } from 'react-dom/test-utils'
import { mount } from 'enzyme'
import { Dashboard } from '../Dashboard'
import { DashboardTile } from '../DashboardTile/DashboardTile'
import DrilldownModal from '../DrilldownModal'
import { QueryOutput } from '../../QueryOutput'
import { OptionsToolbar } from '../../OptionsToolbar'
import sampleResponses from '../../../../test/responseTestCases'

jest.mock('tabulator-tables', () => require('../../../../test/utils/tabulatorMockFactory')())
// The grid only places tiles; jsdom has no width for it to measure.
jest.mock('react-grid-layout', () => {
  const RGL = require('react').forwardRef(({ children }, ref) => <div ref={ref}>{children}</div>)
  return { __esModule: true, default: RGL, WidthProvider: (C) => C }
})

// Multi-project dashboards: a tile on another project waits for that project's token from the host's
// getAuthenticationForProject before it asks its question, and calls the host's onTileAuthExpired when AutoQL turns the
// token away. A host makes a new getter whenever its tokens change, as the AutoQL webapp does: each one has the same
// source text, and the dashboard compares function props by their source text, so to it a new one looks like the last.

const DASHBOARD_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'p1-token' }
const P2_AUTH = { apiKey: 'key', domain: 'https://example.test', token: 'p2-token' }
const OLD_P2_AUTH = { ...P2_AUTH, token: 'old-p2-token' }
const P3_AUTH = { ...P2_AUTH, token: 'p3-token' }
const TILE = {
  key: 'tile-1',
  i: 'tile-1',
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  query: 'total sales',
  title: 'Sales',
  projectId: 'p2',
}

const getterFor = (authByProject) => (projectId) => authByProject[projectId]
const expiryHandlerFor = (calls, name) => (projectId) => calls.push([name, projectId])

const mountDashboard = (props = {}) => {
  const ref = React.createRef()
  const wrapper = mount(
    <Dashboard
      ref={ref}
      authentication={DASHBOARD_AUTH}
      autoQLConfig={{ projectId: 'p1' }}
      tiles={[TILE]}
      {...props}
    />,
  )
  return { wrapper, dashboard: ref.current, tile: () => wrapper.find(DashboardTile).first().instance() }
}

// What a tile's question is sent with, caught before it reaches the network. It never answers.
const catchRequests = (tile) => jest.spyOn(tile, 'executeQueryWithForceRetry').mockReturnValue(new Promise(() => {}))

afterEach(() => {
  jest.useRealTimers()
})

describe('Dashboard per-project authentication for its tiles', () => {
  it('runs a tile as soon as a newer getter from the host has its project’s token, not when the 15 s wait ends', async () => {
    jest.useFakeTimers()
    const { wrapper, dashboard, tile } = mountDashboard({ getAuthenticationForProject: getterFor({}) })
    const sent = catchRequests(tile())

    dashboard.executeSingleTile('tile-1')
    await jest.advanceTimersByTimeAsync(1000)
    expect(sent).not.toHaveBeenCalled()

    // The project's token comes back, and the host passes a new getter that has it.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: P2_AUTH }) })
    await jest.advanceTimersByTimeAsync(100)

    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0][0]).toMatchObject({ token: 'p2-token', projectId: 'p2' })

    wrapper.unmount()
  })

  it('asks the host’s newest onTileAuthExpired for a fresh token, and retries with the one its newer getter has', async () => {
    jest.useFakeTimers()
    const expired = []
    const { wrapper, tile } = mountDashboard({
      getAuthenticationForProject: getterFor({ p2: OLD_P2_AUTH }),
      onTileAuthExpired: expiryHandlerFor(expired, 'first'),
    })
    wrapper.setProps({ onTileAuthExpired: expiryHandlerFor(expired, 'newest') })

    // AutoQL turns the old token away once, then answers.
    const queryFunction = jest
      .fn()
      .mockRejectedValueOnce({ response: { status: 401 } })
      .mockResolvedValueOnce({ data: 'answer' })
    let result
    tile()
      .executeQueryWithForceRetry({ token: 'old-p2-token' }, queryFunction)
      .then((response) => {
        result = response
      })
    await jest.advanceTimersByTimeAsync(0)
    expect(expired).toStrictEqual([['newest', 'p2']])

    // The host makes a fresh token for the project and passes a new getter that has it.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: P2_AUTH }) })
    await jest.advanceTimersByTimeAsync(100)

    expect(result).toStrictEqual({ data: 'answer' })
    expect(queryFunction).toHaveBeenCalledTimes(2)
    expect(queryFunction.mock.calls[1][0].token).toBe('p2-token')

    wrapper.unmount()
  })

  it('draws a tile’s answer again with its project’s new token, so the answer’s own requests use it', () => {
    const { wrapper } = mountDashboard({
      tiles: [{ ...TILE, queryResponse: sampleResponses[2] }],
      getAuthenticationForProject: getterFor({ p2: OLD_P2_AUTH }),
    })
    expect(wrapper.find(QueryOutput).first().prop('authentication')).toBe(OLD_P2_AUTH)

    // The host refreshes the project's token and passes a new getter that has it.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: P2_AUTH }) })
    wrapper.update()

    // Paging, sorting, filtering, CSV and drilldowns go out with what these were handed.
    expect(wrapper.find(QueryOutput).first().prop('authentication')).toBe(P2_AUTH)
    expect(wrapper.find(OptionsToolbar).first().prop('authentication')).toBe(P2_AUTH)

    wrapper.unmount()
  })

  it('draws again only the tiles whose project token changed', () => {
    const { wrapper } = mountDashboard({
      tiles: [TILE, { ...TILE, key: 'tile-2', i: 'tile-2', x: 6, projectId: 'p3' }],
      getAuthenticationForProject: getterFor({ p2: OLD_P2_AUTH, p3: P3_AUTH }),
    })
    // The dashboard's first redraw after mounting redraws every tile anyway (its ref is set by then, and each tile's
    // aggConfig has been filled in), so get it out of the way.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: OLD_P2_AUTH, p3: P3_AUTH }) })
    const [p2Tile, p3Tile] = wrapper.find(DashboardTile).map((node) => node.instance())
    const p2Draws = jest.spyOn(p2Tile, 'render')
    const p3Draws = jest.spyOn(p3Tile, 'render')

    // A new getter with the same tokens.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: OLD_P2_AUTH, p3: P3_AUTH }) })
    expect(p2Draws).not.toHaveBeenCalled()
    expect(p3Draws).not.toHaveBeenCalled()

    // p2's token changes.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: P2_AUTH, p3: P3_AUTH }) })
    expect(p2Draws).toHaveBeenCalled()
    expect(p3Draws).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('gives its tiles no getter while the host has none, so they use the dashboard’s token without waiting', async () => {
    const { wrapper, tile } = mountDashboard()

    expect(tile().props.getAuthenticationForProject).toBeUndefined()
    expect(tile().props.onTileAuthExpired).toBeUndefined()
    await expect(tile().waitForTileAuthentication()).resolves.toBe(true)
    expect(tile().getTileAuthentication()).toBe(DASHBOARD_AUTH)

    // One passed later reaches them.
    wrapper.setProps({ getAuthenticationForProject: getterFor({ p2: P2_AUTH }) })
    expect(tile().getTileAuthentication()).toBe(P2_AUTH)

    wrapper.unmount()
  })
})

describe('Dashboard drilldown pop-up on a multi-project dashboard', () => {
  it('opens a tile’s drilldown with that tile’s project token and projectId', () => {
    const { wrapper, dashboard } = mountDashboard({ getAuthenticationForProject: getterFor({ p2: P2_AUTH }) })

    act(() => dashboard.onDrilldownStart({ tileId: 'tile-1' }))
    wrapper.update()

    // Its own requests (paging, CSV, further drilldowns) go out with what it was handed.
    const modal = wrapper.find(DrilldownModal)
    expect(modal.prop('authentication')).toBe(P2_AUTH)
    expect(modal.prop('autoQLConfig')).toMatchObject({ projectId: 'p2' })

    wrapper.unmount()
  })

  it('keeps the dashboard’s own token and settings for a drilldown from a tile without a project', () => {
    const { wrapper, dashboard } = mountDashboard({
      tiles: [{ ...TILE, projectId: undefined }],
      getAuthenticationForProject: getterFor({ p2: P2_AUTH }),
    })

    act(() => dashboard.onDrilldownStart({ tileId: 'tile-1' }))
    wrapper.update()

    const modal = wrapper.find(DrilldownModal)
    expect(modal.prop('authentication')).toBe(DASHBOARD_AUTH)
    expect(modal.prop('autoQLConfig')).toStrictEqual({ projectId: 'p1' })

    wrapper.unmount()
  })
})
