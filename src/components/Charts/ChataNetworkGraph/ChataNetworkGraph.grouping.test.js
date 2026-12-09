import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'
import ColumnSelector from './ColumnSelector'
import { Select } from '../../Select'
import { TimeAnimationControl } from '../TimeAnimation'

// The columns of a real transfers query
const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const columns = [
  { ...column('t_main.date', 'Date', 'DATE'), precision: 'DAY' },
  column('t_main.provider_wallet', 'Provider Wallet'),
  column('a0_provider.organization', 'Provider Organization'),
  column('t_main.sender_wallet', 'Sender Wallet'),
  column('a0_sender.organization', 'Sender Organization'),
  column('t_main.amount_sent', 'Amount Sent', 'QUANTITY'),
  column('t_main.receiver_wallet', 'Receiver Wallet'),
  column('a0_receiver.organization', 'Receiver Organization'),
  column('t_main.event_id', 'Event Id'),
]
const ORGS = ['Acme', 'Globex', 'Initech', 'Umbrella']
const BY_ORGANIZATION = { sourceColumnIndex: 4, targetColumnIndex: 7 }

// As many senders as receivers, each in two transfers (one in January, one in February), with someone
// different each time. Each wallet has one organization; the provider's organization changes.
const makeRows = (walletCount) =>
  Array.from({ length: walletCount * 2 }, (_, i) => {
    const s = i % walletCount
    const r = i < walletCount ? (i * 7 + 3) % walletCount : (i * 11 + 5) % walletCount
    const firstHalf = i < walletCount
    return [
      firstHalf ? '2024-01-10T00:00:00.000Z' : '2024-02-10T00:00:00.000Z',
      `P ${i % 7}`,
      ORGS[(s + (firstHalf ? 0 : 1)) % 4],
      `S ${s}`,
      ORGS[s % 4],
      1 + (i % 10),
      `R ${r}`,
      ORGS[(r + 1) % 4],
      `event-${i}`,
    ]
  })
// 600 wallets: more than the 500 shown ungrouped
const large = makeRows(300)
// 80 wallets
const small = makeRows(40)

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

const waitForGraph = async (wrapper, nodeCount) => {
  for (let waited = 0; waited < 3000; waited += 25) {
    const drawn = wrapper.getDOMNode().querySelectorAll('circle.node').length
    if (nodeCount === undefined ? drawn : typeof nodeCount === 'function' ? nodeCount(drawn) : drawn === nodeCount) {
      return
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 25)))
  }
}

const setup = async (props = {}) => {
  let wrapper
  act(() => {
    wrapper = mount(
      <svg>
        <ChataNetworkGraph
          columns={columns}
          data={large}
          width={700}
          height={400}
          networkColumnConfig={{ sourceColumnIndex: 3, targetColumnIndex: 6, weightColumnIndex: 5 }}
          numberColumnIndices={[5]}
          stringColumnIndices={[3, 6]}
          visibleSeriesIndices={[5]}
          chartTooltipID='chart-tooltip'
          {...props}
        />
      </svg>,
    )
  })
  mounted.push(wrapper)
  await waitForGraph(wrapper)
  wrapper.update()
  return wrapper
}

const getNodes = (wrapper) => Array.from(wrapper.getDOMNode().querySelectorAll('circle.node'))
const getNodeNames = (wrapper) => getNodes(wrapper).map((node) => node.__data__.id)
const getNode = (wrapper, name) => getNodes(wrapper).find((node) => node.__data__.id === name)
const getLink = (wrapper, source, target, className = 'visible-link') =>
  Array.from(wrapper.getDOMNode().querySelectorAll(`line.${className}`)).find(
    (line) => line.__data__.source.id === source && line.__data__.target.id === target,
  )
const hover = (element) => {
  act(() => {
    element.dispatchEvent(new Event('pointerenter'))
  })
  return element.getAttribute('data-tooltip-html')
}
// Drills down from the focused node's or link's transfers panel
const clickDrillDown = () => {
  const button = Array.from(document.querySelectorAll('.network-transfers-panel .react-autoql-btn')).find(
    (element) => element.textContent.trim() === 'Drill down',
  )
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
const changeGroupBy = async (wrapper, groupBy, nodeCount) => {
  act(() => {
    wrapper.find(NodeFilterButton).prop('onGroupByChange')(groupBy)
  })
  await waitForGraph(wrapper, nodeCount)
  wrapper.update()
}

describe('ChataNetworkGraph: grouping nodes', () => {
  test('a network too large to show whole opens with one node per organization', async () => {
    const wrapper = await setup()
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
    expect(wrapper.find(NodeFilterButton).prop('groupBy')).toEqual(BY_ORGANIZATION)
  })

  test('a network that can be shown whole opens ungrouped, with grouping on offer', async () => {
    const wrapper = await setup({ data: small })
    expect(getNodes(wrapper)).toHaveLength(80)
    expect(wrapper.find(NodeFilterButton).prop('groupBy')).toBeNull()
    expect(wrapper.find(NodeFilterButton).prop('groupByOptions').defaultGrouping).toEqual(BY_ORGANIZATION)
  })

  test('picking a grouping draws it and saves it with the chart', async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = await setup({ onChartControlsChange, initialChartControls: { networkMaxNodes: 250 } })
    // Ungrouped: wallets, up to the 250 largest (less those left with no link to another of them)
    await changeGroupBy(wrapper, null, (count) => count > 4)
    expect(getNodes(wrapper).length).toBeGreaterThan(200)
    expect(getNodes(wrapper).length).toBeLessThanOrEqual(250)
    expect(getNodeNames(wrapper).every((name) => /^[SR] \d+$/.test(name))).toBe(true)
    expect(onChartControlsChange).toHaveBeenLastCalledWith({ networkMaxNodes: 250, networkGroupBy: false })

    await changeGroupBy(wrapper, BY_ORGANIZATION, 4)
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
    expect(onChartControlsChange).toHaveBeenLastCalledWith({ networkMaxNodes: 250, networkGroupBy: BY_ORGANIZATION })
  })

  test('a saved choice of no grouping is kept, however large the network', async () => {
    const wrapper = await setup({ initialChartControls: { networkGroupBy: null } })
    expect(getNodes(wrapper)).toHaveLength(500)
    expect(wrapper.find(NodeFilterButton).prop('groupBy')).toBeNull()
  })

  test('a saved grouping is used, however small the network', async () => {
    const wrapper = await setup({ data: small, initialChartControls: { networkGroupBy: BY_ORGANIZATION } })
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
  })

  test("a saved grouping that's no longer there falls back to the default, without saving", async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = await setup({
      onChartControlsChange,
      initialChartControls: { networkGroupBy: { sourceColumnIndex: 4, targetColumnIndex: 99 } },
    })
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
    const small$ = await setup({
      data: small,
      onChartControlsChange,
      // Grouped by a date column, which isn't offered
      initialChartControls: { networkGroupBy: { sourceColumnIndex: 0, targetColumnIndex: 7 } },
    })
    expect(getNodes(small$)).toHaveLength(80)
    expect(onChartControlsChange).not.toHaveBeenCalled()
  })

  test("a link between organizations adds up their wallets' transfers; a group says how many it has", async () => {
    const wrapper = await setup()
    const [from, to] = [large[1][4], large[1][7]]
    const between = large.filter((row) => row[4] === from && row[7] === to)
    expect(between.length).toBeGreaterThan(1)
    const link = getLink(wrapper, from, to, 'hover-layer')
    expect(link.__data__.weight).toBe(between.reduce((sum, row) => sum + row[5], 0))
    expect(link.__data__.count).toBe(between.length)

    // Acme: senders S 0, S 4, ... and receivers R 3, R 7, ...
    expect(hover(getNode(wrapper, 'Acme'))).toContain('150 members')
    expect(hover(link)).toContain('Sender Organization → Receiver Organization')
  })

  test('an organization drills down on the organization, not the wallet', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick })
    const node = getNode(wrapper, 'Acme')
    // A click focuses it; its transfers panel drills down
    act(() => {
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(onChartClick).not.toHaveBeenCalled()
    clickDrillDown()
    expect(onChartClick).toHaveBeenCalledWith(expect.objectContaining({ stringColumnIndices: [4, 7] }))
    const { rows } = onChartClick.mock.calls[0][0]
    expect(rows[0][4]).toBe('Acme')
    expect(rows[1][7]).toBe('Acme')

    onChartClick.mockClear()
    const [from, to] = [large[1][4], large[1][7]]
    act(() => {
      getLink(wrapper, from, to, 'hover-layer').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    clickDrillDown()
    const call = onChartClick.mock.calls[0][0]
    expect(call.stringColumnIndices).toEqual([4, 7])
    expect(call.rows[0][4]).toBe(from)
    expect(call.rows[1][7]).toBe(to)
  })

  test('plays over time grouped: the same rows, with beams between organizations', async () => {
    const wrapper = await setup({ initialChartControls: { timeAnimation: { grouping: 'MONTH' } } })
    const animation = wrapper.find(TimeAnimationControl).prop('animation')
    expect(animation.frames.map((frame) => frame.rows.length)).toEqual([300, 300])
    act(() => {
      wrapper.find(TimeAnimationControl).prop('animation').play()
    })
    wrapper.update()
    const beams = Array.from(wrapper.getDOMNode().querySelectorAll('g.network-replay-beam'))
    expect(beams.length).toBeGreaterThan(0)
    const orgPattern = new RegExp(`^(${ORGS.join('|')})->(${ORGS.join('|')})$`)
    beams.forEach((beam) => expect(beam.__data__.key).toMatch(orgPattern))
    expect(getNode(wrapper, 'Acme').getAttribute('opacity')).not.toBe('0')
  })

  test("grouping never changes the chart's own source and target", async () => {
    const onNetworkColumnChange = jest.fn()
    const wrapper = await setup({ onNetworkColumnChange })
    await changeGroupBy(wrapper, null, (count) => count > 4)
    await changeGroupBy(wrapper, BY_ORGANIZATION, 4)
    expect(getNodes(wrapper)).toHaveLength(4)
    expect(onNetworkColumnChange).not.toHaveBeenCalled()
    const selector = wrapper.find(ColumnSelector)
    expect(selector.prop('selectedSourceColumnIndex')).toBe(3)
    expect(selector.prop('selectedTargetColumnIndex')).toBe(6)
  })
})

describe('NodeFilterButton: Group by', () => {
  const groupByOptions = {
    sourceOptions: [
      { index: 4, describes: true, splitsNodes: false },
      { index: 2, describes: false, splitsNodes: true },
    ],
    targetOptions: [{ index: 7, describes: true, splitsNodes: false }],
  }
  const setupButton = (props = {}) =>
    mount(
      <svg>
        <NodeFilterButton
          columns={columns}
          showSenders
          showReceivers
          showBoth
          setShowSenders={() => {}}
          setShowReceivers={() => {}}
          setShowBoth={() => {}}
          showFilterDropdown
          setShowFilterDropdown={() => {}}
          setShowSourceDropdown={() => {}}
          setShowTargetDropdown={() => {}}
          setShowAmountDropdown={() => {}}
          chartTooltipID='chart-tooltip'
          chartWidth={700}
          buttonX={663}
          buttonY={45}
          buttonSize={30}
          onNetworkFiltersChange={() => {}}
          groupNodeColumns={{ sourceColumnIndex: 3, targetColumnIndex: 6 }}
          groupByOptions={groupByOptions}
          groupBy={null}
          onGroupByChange={() => {}}
          {...props}
        />
      </svg>,
    )
  const getSelects = (wrapper) =>
    wrapper
      .find('.network-group-by-setting')
      .hostNodes()
      .map((setting) => setting.find(Select))

  test('lists None and each column per side, and picking one passes both sides on', () => {
    const onGroupByChange = jest.fn()
    const wrapper = setupButton({ onGroupByChange })
    const [senders, receivers] = getSelects(wrapper)
    expect(senders.prop('options').map((option) => option.label)).toEqual([
      'None',
      'Sender Organization',
      'Provider Organization',
    ])
    expect(receivers.prop('options').map((option) => option.label)).toEqual(['None', 'Receiver Organization'])
    expect(senders.prop('value')).toBe(senders.prop('options')[0].value)
    senders.prop('onChange')(senders.prop('options')[1].value)
    expect(onGroupByChange).toHaveBeenLastCalledWith({ sourceColumnIndex: 4, targetColumnIndex: 6 })
    receivers.prop('onChange')(receivers.prop('options')[1].value)
    expect(onGroupByChange).toHaveBeenLastCalledWith({ sourceColumnIndex: 3, targetColumnIndex: 7 })
  })

  test('None on the last grouped side is no grouping', () => {
    const onGroupByChange = jest.fn()
    const wrapper = setupButton({ onGroupByChange, groupBy: { sourceColumnIndex: 4, targetColumnIndex: 6 } })
    const [senders] = getSelects(wrapper)
    expect(senders.prop('value')).toBe('4')
    senders.prop('onChange')(senders.prop('options')[0].value)
    expect(onGroupByChange).toHaveBeenLastCalledWith(null)
  })

  test('with nothing to group by, there is no Group by setting', () => {
    const wrapper = setupButton({ groupByOptions: { sourceOptions: [], targetOptions: [] } })
    expect(wrapper.find('.network-group-by-setting').exists()).toBe(false)
  })
})
