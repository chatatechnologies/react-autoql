import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'
import { Select } from '../../Select'

// Step 8: Group by with the columns' own names, by any column on each side, and choices that a host dropping
// nulls can't turn back into the default.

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
const clickNode = async (node) => {
  act(() => {
    node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
}

// The chart's filter menu, open, as the chart would draw it now
const openFilterMenu = (wrapper) => {
  wrapper.update()
  return mount(
    <svg>
      <NodeFilterButton {...wrapper.find(NodeFilterButton).props()} showFilterDropdown />
    </svg>,
  )
}
const readGroupBy = (wrapper) => {
  const menu = openFilterMenu(wrapper)
  const settings = menu
    .find('.network-group-by-setting')
    .hostNodes()
    .map((setting) => {
      const select = setting.find(Select)
      const options = select.prop('options')
      const note = setting.find('.network-filter-setting-note').hostNodes()
      return {
        label: setting.find('.network-filter-setting-label').hostNodes().text(),
        options: options.map((option) => option.label),
        value: options.find((option) => option.value === select.prop('value'))?.label,
        note: note.exists() ? note.text() : null,
      }
    })
  menu.unmount()
  return settings
}
// Picks an option, by its label, in the first (senders) or second (receivers) Group by Select
const pickGroupBy = async (wrapper, side, label, nodeCount) => {
  const menu = openFilterMenu(wrapper)
  const select = menu.find('.network-group-by-setting').hostNodes().at(side).find(Select)
  const option = select.prop('options').find((o) => o.label === label)
  expect(option).toBeDefined()
  act(() => {
    select.prop('onChange')(option.value)
  })
  menu.unmount()
  await waitForGraph(wrapper, nodeCount)
  wrapper.update()
}
const pickMaxNodes = async (wrapper, label, nodeCount) => {
  const menu = openFilterMenu(wrapper)
  const select = menu
    .find('.network-filter-setting')
    .hostNodes()
    .filterWhere((setting) => setting.find('.network-filter-setting-label').text() === 'Largest nodes')
    .find(Select)
  const option = select.prop('options').find((o) => o.label === label)
  act(() => {
    select.prop('onChange')(option.value)
  })
  menu.unmount()
  await waitForGraph(wrapper, nodeCount)
  wrapper.update()
}
const readMaxNodes = (wrapper) => {
  const menu = openFilterMenu(wrapper)
  const select = menu
    .find('.network-filter-setting')
    .hostNodes()
    .filterWhere((setting) => setting.find('.network-filter-setting-label').text() === 'Largest nodes')
    .find(Select)
  const value = select.prop('options').find((option) => option.value === select.prop('value'))?.label
  menu.unmount()
  return value
}
const columnNames = columns.map((col) => col.display_name)

describe('H1 Group by shows the columns as they are named', () => {
  test('H1 the default reads Sender Organization / Receiver Organization, and every option is a column name', async () => {
    const wrapper = await setup()
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
    const [senders, receivers] = readGroupBy(wrapper)
    expect(senders.label).toBe('Group Sender Wallet by')
    expect(receivers.label).toBe('Group Receiver Wallet by')
    expect(`${senders.value} / ${receivers.value}`).toBe('Sender Organization / Receiver Organization')
    ;[senders, receivers].forEach((setting) => {
      expect(setting.options[0]).toBe('None')
      setting.options.slice(1).forEach((label) => expect(columnNames).toContain(label))
    })
  })
})

describe('H2 each side groups by any text column', () => {
  test('H2 offers every visible text column but the node columns, the ones that describe the nodes first', async () => {
    const wrapper = await setup()
    const [senders, receivers] = readGroupBy(wrapper)
    expect(senders.options).toEqual([
      'None',
      'Sender Organization',
      'Provider Wallet',
      'Provider Organization',
      'Receiver Organization',
      'Event Id',
    ])
    expect(receivers.options).toEqual([
      'None',
      'Receiver Organization',
      'Provider Wallet',
      'Provider Organization',
      'Sender Organization',
      'Event Id',
    ])
    // The default describes its nodes: no note
    expect(senders.note).toBeNull()
    expect(receivers.note).toBeNull()
  })

  test("H2 senders by a column that doesn't describe them, receivers not grouped: drawn, noted, saved, drilled into, opened", async () => {
    const onChartControlsChange = jest.fn()
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartControlsChange, onChartClick })
    await pickGroupBy(wrapper, 0, 'Provider Organization')
    await pickGroupBy(wrapper, 1, 'None', (count) => count > 4)
    expect(onChartControlsChange).toHaveBeenLastCalledWith({
      networkGroupBy: { sourceColumnIndex: 2, targetColumnIndex: 6 },
    })
    const names = getNodeNames(wrapper)
    expect(names.filter((name) => ORGS.includes(name)).sort()).toEqual(ORGS)
    expect(names.filter((name) => !ORGS.includes(name)).every((name) => /^R \d+$/.test(name))).toBe(true)

    const [senders, receivers] = readGroupBy(wrapper)
    expect(senders.value).toBe('Provider Organization')
    expect(senders.note).toBe('Some Sender Wallet values fall in more than one group')
    expect(receivers.value).toBe('None')
    expect(receivers.note).toBeNull()

    // A group of senders drills down on its column
    await clickNode(getNode(wrapper, 'Acme'))
    clickDrillDown()
    expect(onChartClick).toHaveBeenCalledWith(expect.objectContaining({ stringColumnIndex: 2 }))
    expect(onChartClick.mock.calls[0][0].row[2]).toBe('Acme')

    // The click opened it into its sender wallets
    await waitForGraph(wrapper, () => getNodeNames(wrapper).some((name) => /^S \d+$/.test(name)))
    expect(getNodeNames(wrapper).some((name) => /^S \d+$/.test(name))).toBe(true)
  })

  test('H2 a saved grouping by any column is used, not replaced by the default', async () => {
    const wrapper = await setup({
      initialChartControls: { networkGroupBy: { sourceColumnIndex: 7, targetColumnIndex: 4 } },
    })
    const [senders, receivers] = readGroupBy(wrapper)
    expect(senders.value).toBe('Receiver Organization')
    expect(receivers.value).toBe('Sender Organization')
    expect(senders.note).toBe('Some Sender Wallet values fall in more than one group')
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
  })
})

describe('H4 no grouping and every node are saved as values', () => {
  test('H4 None is saved as false, and a saved false opens ungrouped', async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = await setup({ onChartControlsChange })
    await pickGroupBy(wrapper, 0, 'None')
    await pickGroupBy(wrapper, 1, 'None', (count) => count > 4)
    expect(onChartControlsChange).toHaveBeenLastCalledWith({ networkGroupBy: false })
    expect(getNodes(wrapper)).toHaveLength(500)

    const saved = await setup({ initialChartControls: { networkGroupBy: false } })
    expect(getNodes(saved)).toHaveLength(500)
    expect(readGroupBy(saved).map((setting) => setting.value)).toEqual(['None', 'None'])
  })

  test('H4 All is saved as 0, and a saved 0 shows every node', async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = await setup({ onChartControlsChange, initialChartControls: { networkGroupBy: false } })
    await pickMaxNodes(wrapper, 'All', 600)
    expect(onChartControlsChange).toHaveBeenLastCalledWith(expect.objectContaining({ networkMaxNodes: 0 }))
    expect(getNodes(wrapper)).toHaveLength(600)

    const saved = await setup({ initialChartControls: { networkGroupBy: false, networkMaxNodes: 0 } })
    expect(getNodes(saved)).toHaveLength(600)
    expect(readMaxNodes(saved)).toBe('All')
  })

  test('H4 a saved null still means no grouping and every node', async () => {
    const wrapper = await setup({ initialChartControls: { networkGroupBy: null, networkMaxNodes: null } })
    expect(getNodes(wrapper)).toHaveLength(600)
    expect(readGroupBy(wrapper).map((setting) => setting.value)).toEqual(['None', 'None'])
    expect(readMaxNodes(wrapper)).toBe('All')
  })
})

describe('H5 nothing depends on English words', () => {
  test('H5 a group says how many members it has, whatever its columns are called', async () => {
    const wrapper = await setup()
    // Acme: senders S 0, S 4, ... and receivers R 3, R 7, ...
    expect(hover(getNode(wrapper, 'Acme'))).toContain('150 members')
    expect(hover(getNode(wrapper, 'Acme'))).not.toContain('Wallets')
  })

  test('H5 columns named in another language group the same way', async () => {
    const named = [
      '日付',
      '提供者口座',
      '提供者組織',
      '送金者口座',
      '送金者組織',
      '金額',
      '受取人口座',
      '受取人組織',
      'イベント',
    ]
    const wrapper = await setup({ columns: columns.map((col, i) => ({ ...col, display_name: named[i] })) })
    expect(getNodeNames(wrapper).sort()).toEqual(ORGS)
    const [senders, receivers] = readGroupBy(wrapper)
    expect(senders.label).toBe('Group 送金者口座 by')
    expect(`${senders.value} / ${receivers.value}`).toBe('送金者組織 / 受取人組織')
    expect(hover(getNode(wrapper, 'Acme'))).toContain('150 members')
  })
})
