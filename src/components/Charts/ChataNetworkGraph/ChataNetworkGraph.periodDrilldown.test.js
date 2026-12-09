import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import { transformQueryResponse } from 'autoql-fe-utils'
import { QueryOutput as QueryOutputWithoutTheme } from '../../QueryOutput/QueryOutput'
import ChataNetworkGraph from './ChataNetworkGraph'
import { TimeAnimationControl } from '../TimeAnimation'

// Drill down while playing over time. A node that both sends and receives drills down on either column (OR),
// which QueryOutput does on the rows it already has; it's limited to the period shown there too.

const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const columns = [
  column('tx.sender', 'Sender'),
  column('tx.receiver', 'Receiver'),
  { ...column('tx.date', 'Date', 'DATE'), precision: 'DAY' },
  column('tx.amount', 'Amount', 'DOLLAR_AMT'),
  column('tx.batch', 'Batch', 'QUANTITY'),
]

// Bob both receives and sends. January: Alice → Bob, Alice → Carol. February: Carol → Bob. March: Bob → Carol,
// Dan → Erin. Each month is its own batch.
const data = [
  ['Alice', 'Bob', '2024-01-10T00:00:00.000Z', 10, 1],
  ['Alice', 'Carol', '2024-01-20T00:00:00.000Z', 5, 1],
  ['Carol', 'Bob', '2024-02-12T00:00:00.000Z', 3, 2],
  ['Bob', 'Carol', '2024-03-02T00:00:00.000Z', 7, 3],
  ['Dan', 'Erin', '2024-03-05T00:00:00.000Z', 2, 3],
]

const chartProps = {
  columns,
  data,
  networkColumnConfig: { sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 3 },
  numberColumnIndices: [3],
  visibleSeriesIndices: [3],
  stringColumnIndices: [0, 1],
}
const byMonth = { timeAnimation: { columnIndex: 2, grouping: 'MONTH' } }
const byMonthSoFar = { timeAnimation: { columnIndex: 2, grouping: 'MONTH', cumulative: true } }
const byBatchSoFar = { timeAnimation: { columnIndex: 4, cumulative: true } }

// jsdom doesn't implement SVG geometry, which d3-zoom reads for the size of the graph's viewport
beforeAll(() => {
  Object.defineProperty(SVGElement.prototype, 'viewBox', {
    configurable: true,
    get() {
      const [x, y, width, height] = (this.getAttribute('viewBox') || '0 0 0 0').split(' ').map(Number)
      return { baseVal: { x, y, width, height } }
    },
  })
  ;['width', 'height'].forEach((dimension) =>
    Object.defineProperty(SVGElement.prototype, dimension, {
      configurable: true,
      get() {
        return { baseVal: { value: Number(this.getAttribute(dimension)) || 0 } }
      },
    }),
  )
})
afterAll(() => {
  delete SVGElement.prototype.viewBox
  delete SVGElement.prototype.width
  delete SVGElement.prototype.height
})

const mounted = []
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()))

const wait = (ms = 25) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

const setup = async (props = {}) => {
  let wrapper
  act(() => {
    wrapper = mount(
      <svg>
        <ChataNetworkGraph width={700} height={400} chartTooltipID='chart-tooltip' {...chartProps} {...props} />
      </svg>,
    )
  })
  mounted.push(wrapper)
  for (let waited = 0; waited < 3000 && !wrapper.getDOMNode().querySelector('circle.node'); waited += 25) {
    await wait()
  }
  wrapper.update()
  return wrapper
}

const getAnimation = (wrapper) => wrapper.find(TimeAnimationControl).prop('animation')
const showPeriod = (wrapper, frameIndex) => {
  act(() => getAnimation(wrapper).goToFrame(frameIndex))
  wrapper.update()
}

const getNode = (wrapper, id) =>
  Array.from(wrapper.getDOMNode().querySelectorAll('circle.node')).find((node) => node.__data__.id === id)
const clickNode = async (wrapper, id) => {
  const node = getNode(wrapper, id)
  act(() => {
    node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
  })
  await wait(10)
  wrapper.update()
}
const clickLink = (wrapper, source, target) => {
  const link = Array.from(wrapper.getDOMNode().querySelectorAll('line.hover-layer')).find(
    (line) => line.__data__.source.id === source && line.__data__.target.id === target,
  )
  act(() => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  wrapper.update()
}

const getDrillDownButton = () =>
  Array.from(document.querySelectorAll('.network-transfers-panel .react-autoql-btn')).find(
    (element) => element.textContent.trim() === 'Drill down',
  )
const clickDrillDown = (wrapper) => {
  act(() => {
    getDrillDownButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  wrapper.update()
}

// Focuses a node, drills down on it and returns what the chart asked for
const drillDownOnNode = async (wrapper, onChartClick, id) => {
  await clickNode(wrapper, id)
  clickDrillDown(wrapper)
  return onChartClick.mock.calls[onChartClick.mock.calls.length - 1]?.[0]
}

// Hands the chart's drilldown to QueryOutput holding the same rows, and returns what it ended with
const drillDownEndThroughQueryOutput = async (payload) => {
  const onDrilldownEnd = jest.fn()
  const queryResponse = transformQueryResponse({
    data: {
      reference_id: '1.1.200',
      message: 'Success',
      data: {
        text: 'transfers',
        query_id: 'q_transfers',
        interpretation: 'transfers',
        display_type: 'data',
        count_rows: data.length,
        columns,
        rows: data,
      },
    },
  })
  const queryFn = jest.fn(() => Promise.resolve({}))
  const wrapper = mount(
    <QueryOutputWithoutTheme
      queryResponse={queryResponse}
      queryFn={queryFn}
      autoQLConfig={{ enableDrilldowns: true }}
      onDrilldownStart={() => {}}
      onDrilldownEnd={onDrilldownEnd}
    />,
  )
  mounted.push(wrapper)
  wrapper.instance().onChartClick(payload)
  for (let waited = 0; waited < 3000 && !onDrilldownEnd.mock.calls.length; waited += 50) {
    await wait(50)
  }
  // An OR drilldown is done on the rows already loaded, never sent to the backend
  expect(queryFn).not.toHaveBeenCalled()
  return onDrilldownEnd.mock.calls[0][0]
}
// The rows it drilled down into
const drillDownThroughQueryOutput = async (payload) =>
  (await drillDownEndThroughQueryOutput(payload)).response.data.data.rows

describe('ChataNetworkGraph: Drill down while playing over time', () => {
  test("J1 a node that sends and receives drills down into the period's rows involving it", async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    showPeriod(wrapper, 2)
    const payload = await drillDownOnNode(wrapper, onChartClick, 'Bob')
    expect(payload).toEqual(
      expect.objectContaining({
        stringColumnIndices: [0, 1],
        useOrLogic: true,
        period: expect.objectContaining({ columnIndex: 2 }),
      }),
    )
    const rows = await drillDownThroughQueryOutput(payload)
    expect(rows).toEqual([data[3]])
  })

  test('J1 in February, only the transfer that month', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    showPeriod(wrapper, 1)
    const payload = await drillDownOnNode(wrapper, onChartClick, 'Bob')
    expect(await drillDownThroughQueryOutput(payload)).toEqual([data[2]])
  })

  test('J2 a running total drills down into every row involving the node up to and including the period', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonthSoFar })
    showPeriod(wrapper, 1)
    const payload = await drillDownOnNode(wrapper, onChartClick, 'Bob')
    expect(payload).toEqual(expect.objectContaining({ useOrLogic: true, period: expect.any(Object) }))
    expect(await drillDownThroughQueryOutput(payload)).toEqual([data[0], data[2]])
  })

  test("J2 a running total over a number column, which the backend can't filter on, drills down too", async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byBatchSoFar })
    showPeriod(wrapper, 1)
    expect(getAnimation(wrapper).getDrilldown()).toBeNull()
    const payload = await drillDownOnNode(wrapper, onChartClick, 'Bob')
    expect(payload).toEqual(expect.objectContaining({ useOrLogic: true, period: expect.any(Object) }))
    expect(await drillDownThroughQueryOutput(payload)).toEqual([data[0], data[2]])
  })

  test('J3 Drill down pauses playback, staying on the period drilled into', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    showPeriod(wrapper, 2)
    act(() => getAnimation(wrapper).togglePlay())
    wrapper.update()
    expect(getAnimation(wrapper).isPlaying).toBe(true)
    const frameIndex = getAnimation(wrapper).frameIndex
    await drillDownOnNode(wrapper, onChartClick, 'Bob')
    expect(onChartClick).toHaveBeenCalledTimes(1)
    expect(getAnimation(wrapper).isPlaying).toBe(false)
    expect(getAnimation(wrapper).frameIndex).toBe(frameIndex)
    expect(getAnimation(wrapper).isActive).toBe(true)
  })

  test("J4 where the period can't be drilled into, Drill down is disabled and says why", async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byBatchSoFar })
    showPeriod(wrapper, 1)

    // Alice only sends, so her drilldown is on one column, sent to the backend, which can't take this period
    await clickNode(wrapper, 'Alice')
    const button = getDrillDownButton()
    expect(button.classList.contains('disabled')).toBe(true)
    const tooltipHolder = button.closest('[data-tooltip-html]')
    expect(tooltipHolder).not.toBeNull()
    expect(tooltipHolder.getAttribute('data-tooltip-html')).toBeTruthy()
    expect(tooltipHolder.getAttribute('data-tooltip-id')).toBe('chart-tooltip')
    clickDrillDown(wrapper)
    expect(onChartClick).not.toHaveBeenCalled()

    // And a link, drilled into on both its ends
    clickLink(wrapper, 'Alice', 'Bob')
    expect(getDrillDownButton().classList.contains('disabled')).toBe(true)

    // Showing all of the data again, it can be drilled into
    act(() => getAnimation(wrapper).exit())
    wrapper.update()
    expect(getDrillDownButton().classList.contains('disabled')).toBe(false)
  })

  test('J4 a node that sends and receives stays drillable in that period', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byBatchSoFar })
    showPeriod(wrapper, 1)
    await clickNode(wrapper, 'Bob')
    expect(getDrillDownButton().classList.contains('disabled')).toBe(false)
  })

  test('J5 drilldowns that already worked are unchanged', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })

    // Showing all of the data: a node on both sides drills down with OR and no period
    expect(await drillDownOnNode(wrapper, onChartClick, 'Bob')).toEqual({
      stringColumnIndices: [0, 1],
      rows: [
        ['Bob', null, null, null, null],
        [null, 'Bob', null, null, null],
      ],
      columns,
      activeKey: 'node-Bob',
      useOrLogic: true,
    })
    expect('period' in onChartClick.mock.calls[0][0]).toBe(false)

    // In a period, a node on one side sends the backend period filter, as before
    showPeriod(wrapper, 0)
    expect(await drillDownOnNode(wrapper, onChartClick, 'Alice')).toEqual({
      stringColumnIndices: [0],
      rows: [['Alice', null, null, null, null]],
      columns,
      extraFilters: [getAnimation(wrapper).getDrilldown().filter],
      activeKey: 'node-Alice',
    })

    // And a link too
    clickLink(wrapper, 'Alice', 'Bob')
    clickDrillDown(wrapper)
    expect(onChartClick).toHaveBeenLastCalledWith({
      stringColumnIndices: [0, 1],
      rows: [
        ['Alice', null, null, null, null],
        [null, 'Bob', null, null, null],
      ],
      columns,
      extraFilters: [getAnimation(wrapper).getDrilldown().filter],
      activeKey: 'link-Alice-Bob',
    })
  })
})

describe('ChataNetworkGraph: what a drilldown on a node on both sides says it is filtered by', () => {
  test('K3 the node on both sides and the period shown', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    showPeriod(wrapper, 2)
    const payload = await drillDownOnNode(wrapper, onChartClick, 'Bob')
    const { drilldownFilters } = await drillDownEndThroughQueryOutput(payload)
    expect(drilldownFilters).toEqual([
      expect.objectContaining({ name: 'tx.sender', operator: '=', value: 'Bob', columnName: 'Sender' }),
      expect.objectContaining({ name: 'tx.receiver', operator: '=', value: 'Bob', columnName: 'Receiver' }),
      expect.objectContaining({
        name: 'tx.date',
        operator: 'between',
        value: `${payload.period.start},${payload.period.end}`,
        column_type: 'DATE',
        columnName: 'Date',
      }),
    ])
    // The period is March
    expect(payload.period.start.startsWith('2024-03')).toBe(true)
  })

  test('K3 showing all of the data, only the node', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    const { drilldownFilters } = await drillDownEndThroughQueryOutput(
      await drillDownOnNode(wrapper, onChartClick, 'Bob'),
    )
    expect(drilldownFilters).toEqual([
      expect.objectContaining({ name: 'tx.sender', operator: '=', value: 'Bob' }),
      expect.objectContaining({ name: 'tx.receiver', operator: '=', value: 'Bob' }),
    ])
  })

  test('K3 a running total over values: every value so far', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byBatchSoFar })
    showPeriod(wrapper, 1)
    const { drilldownFilters } = await drillDownEndThroughQueryOutput(
      await drillDownOnNode(wrapper, onChartClick, 'Bob'),
    )
    expect(drilldownFilters).toHaveLength(3)
    expect(drilldownFilters[2]).toEqual(expect.objectContaining({ name: 'tx.batch', operator: 'in', value: '1,2' }))
  })

  test("K3 they describe rows filtered here, so a request from the drilldown's answer doesn't send them", async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick, initialChartControls: byMonth })
    showPeriod(wrapper, 2)
    const { drilldownFilters, response } = await drillDownEndThroughQueryOutput(
      await drillDownOnNode(wrapper, onChartClick, 'Bob'),
    )
    // The drilldown's answer, shown with them as a host shows it
    const answer = mount(
      <QueryOutputWithoutTheme
        queryResponse={response}
        queryFn={jest.fn(() => Promise.resolve({}))}
        autoQLConfig={{ enableDrilldowns: true }}
        drilldownFilters={drilldownFilters}
      />,
    )
    mounted.push(answer)
    expect(answer.instance().getCombinedFilters()).toEqual([])
  })
})
