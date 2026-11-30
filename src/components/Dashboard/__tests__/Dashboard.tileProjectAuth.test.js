import React from 'react'
import { mount } from 'enzyme'
import { Dashboard } from '../Dashboard'
import { DashboardTile } from '../DashboardTile/DashboardTile'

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
  return { wrapper, dashboard: ref.current, tile: () => wrapper.find(DashboardTile).instance() }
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

  it('doesn’t draw the dashboard or its tiles again just because the host passed newer functions', () => {
    const { wrapper, tile } = mountDashboard({
      getAuthenticationForProject: getterFor({}),
      onTileAuthExpired: expiryHandlerFor([], 'first'),
    })
    const tileProps = tile().props

    wrapper.setProps({
      getAuthenticationForProject: getterFor({ p2: P2_AUTH }),
      onTileAuthExpired: expiryHandlerFor([], 'newest'),
    })

    // A tile drawn again would have been handed new props.
    expect(tile().props).toBe(tileProps)
    expect(tile().getTileAuthentication()).toBe(P2_AUTH)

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
