import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'
import ColumnSelector from './ColumnSelector'
import { Popover } from '../../Popover'
import { TimeAnimationControl } from '../TimeAnimation'

const sender = { name: 'tx.sender', display_name: 'Sender', type: 'STRING', is_visible: true }
const receiver = { name: 'tx.receiver', display_name: 'Receiver', type: 'STRING', is_visible: true }
const date = { name: 'tx.date', display_name: 'Date', type: 'DATE', precision: 'DAY', is_visible: true }
const amount = { name: 'tx.amount', display_name: 'Amount', type: 'DOLLAR_AMT', is_visible: true }
const columns = [sender, receiver, date, amount]

// 300 separate pairs, 600 nodes: pair i sends i + 1, so the largest pairs are the last ones
const pairs = Array.from({ length: 300 }, (_, i) => [
  `From ${i}`,
  `To ${i}`,
  i < 150 ? '2024-01-10T00:00:00.000Z' : '2024-02-10T00:00:00.000Z',
  i + 1,
])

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
    if (nodeCount === undefined ? drawn : drawn === nodeCount) {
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
          data={pairs}
          width={700}
          height={400}
          networkColumnConfig={{ sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 3 }}
          numberColumnIndices={[3]}
          stringColumnIndices={[0, 1]}
          visibleSeriesIndices={[3]}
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

const getNodeCount = (wrapper) => wrapper.getDOMNode().querySelectorAll('circle.node').length
const getNotice = (wrapper) => wrapper.getDOMNode().querySelector('text.network-filter-notice')
const changeFilters = async (wrapper, updates, nodeCount) => {
  act(() => {
    wrapper.find(NodeFilterButton).prop('onNetworkFiltersChange')(updates)
  })
  await waitForGraph(wrapper, nodeCount)
  wrapper.update()
}

describe('ChataNetworkGraph: cutting a large network down', () => {
  test('shows 500 nodes by default, the largest and some in the rarest transfers, and says so', async () => {
    const wrapper = await setup()
    expect(getNodeCount(wrapper)).toBe(500)
    expect(getNotice(wrapper).textContent).toBe('Showing 500 of 600 nodes')
    expect(getNotice(wrapper).getAttribute('data-tooltip-content')).toContain(
      'Up to 500 nodes are shown: the largest by total Amount, and some in the rarest transfers',
    )
    // The smallest pairs are the ones left out
    const names = Array.from(wrapper.getDOMNode().querySelectorAll('circle.node')).map((node) => node.__data__.id)
    expect(names).toContain('From 299')
    expect(names).not.toContain('From 0')
  })

  test('a network that fits is shown whole, with no notice', async () => {
    const wrapper = await setup({ data: pairs.slice(0, 10) })
    expect(getNodeCount(wrapper)).toBe(20)
    expect(getNotice(wrapper)).toBeNull()
  })

  test('how many are shown can be changed, and is saved with the chart', async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = await setup({ onChartControlsChange })
    await changeFilters(wrapper, { maxNodes: 100 }, 100)
    expect(getNodeCount(wrapper)).toBe(100)
    expect(getNotice(wrapper).textContent).toBe('Showing 100 of 600 nodes')
    expect(onChartControlsChange).toHaveBeenLastCalledWith(expect.objectContaining({ networkMaxNodes: 100 }))
  })

  test('a saved choice of every node is kept', async () => {
    const wrapper = await setup({ initialChartControls: { networkMaxNodes: null } })
    expect(getNodeCount(wrapper)).toBe(600)
    expect(getNotice(wrapper)).toBeNull()
  })

  test('links under a minimum amount are left out, with the nodes left with none', async () => {
    const wrapper = await setup({ initialChartControls: { networkMaxNodes: null } })
    // Pairs sending 251 to 300
    await changeFilters(wrapper, { minAmount: 251 }, 100)
    expect(getNodeCount(wrapper)).toBe(100)
    expect(getNotice(wrapper).textContent).toBe('Showing 100 of 600 nodes')
  })

  test('says when nothing matches', async () => {
    const wrapper = await setup()
    act(() => {
      wrapper.find(NodeFilterButton).prop('onNetworkFiltersChange')({ minConnections: 2 })
    })
    wrapper.update()
    expect(getNotice(wrapper).textContent).toBe('Nothing matches the filters')
  })

  // Nothing of the graph drawn before stays on screen to be clicked, or drilled into with filters that exclude it
  test('nothing matching clears the graph, and relaxing the filters draws it again', async () => {
    const wrapper = await setup()
    const getLinkCount = () => wrapper.getDOMNode().querySelectorAll('line.visible-link').length
    const isPanelOpen = () =>
      wrapper
        .find(Popover)
        .filterWhere((popover) => popover.find('rect.network-transfers-anchor').length > 0)
        .prop('isOpen')
    // Focus a node, which opens its transfers panel
    const node = wrapper.getDOMNode().querySelector('circle.node')
    act(() => {
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    wrapper.update()
    expect(isPanelOpen()).toBe(true)

    await changeFilters(wrapper, { minConnections: 2 }, 0)
    expect(getNotice(wrapper).textContent).toBe('Nothing matches the filters')
    expect(getNodeCount(wrapper)).toBe(0)
    expect(getLinkCount()).toBe(0)
    expect(isPanelOpen()).toBe(false)
    // A frame later, nothing has come back
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    expect(getNodeCount(wrapper)).toBe(0)

    await changeFilters(wrapper, { minConnections: 1 })
    expect(getNodeCount(wrapper)).toBeGreaterThan(0)
    expect(getLinkCount()).toBeGreaterThan(0)
  })

  // A period draws its activity outside the drawn graph too, so a rare transfer to a small wallet still shows
  test("the timeline covers every row, not only the drawn graph's", async () => {
    const wrapper = await setup({
      initialChartControls: { networkMaxNodes: 100, timeAnimation: { grouping: 'MONTH' } },
    })
    const animation = wrapper.find(TimeAnimationControl).prop('animation')
    // The 50 largest pairs all send in February, but the smaller ones in January are played over too
    expect(animation.frames.map((frame) => frame.rows.length)).toEqual([150, 150])
  })
})

describe('NodeFilterButton', () => {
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
          {...props}
        />
      </svg>,
    )

  test('stays open while one of its dropdown menus is in use', () => {
    const setShowFilterDropdown = jest.fn()
    const wrapper = setupButton({ setShowFilterDropdown })
    const menu = document.createElement('div')
    menu.className = 'react-autoql-select-popover-container'
    const option = document.createElement('div')
    menu.appendChild(option)
    wrapper.find(Popover).first().prop('onClickOutside')({ target: option })
    expect(setShowFilterDropdown).not.toHaveBeenCalled()
    wrapper.find(Popover).first().prop('onClickOutside')({ target: document.body })
    expect(setShowFilterDropdown).toHaveBeenCalledWith(false)
  })

  test('I4 stays open while any popover opened from it is in use, not only a Select', () => {
    const setShowFilterDropdown = jest.fn()
    const wrapper = setupButton({ setShowFilterDropdown })
    const popover = document.createElement('div')
    popover.className = 'react-tiny-popover-container some-other-popover'
    const item = document.createElement('div')
    popover.appendChild(item)
    document.body.appendChild(popover)
    wrapper.find(Popover).first().prop('onClickOutside')({ target: item })
    expect(setShowFilterDropdown).not.toHaveBeenCalled()
    wrapper.find(Popover).first().prop('onClickOutside')({ target: document.body })
    expect(setShowFilterDropdown).toHaveBeenCalledWith(false)
    popover.remove()
  })

  test('I3 the Senders and Receivers toggles are named as the columns are', () => {
    const wrapper = setupButton({
      columns: [
        { ...sender, display_name: 'Expéditeur' },
        { ...receiver, display_name: 'Receiver Wallet' },
        date,
        amount,
      ],
      selectedSourceColumnIndex: 0,
      selectedTargetColumnIndex: 1,
    })
    const labels = wrapper.find('.filter-dropdown-item').map((item) => item.find('span').last().text())
    expect(labels).toEqual(['Expéditeur', 'Receiver Wallet', 'Both'])
  })

  test('applies a minimum amount when the field is left, not on every key', () => {
    const onNetworkFiltersChange = jest.fn()
    const wrapper = setupButton({ onNetworkFiltersChange, amountLabel: 'Amount' })
    const getInput = () => wrapper.find('.network-filter-settings input')
    getInput().simulate('change', { target: { value: '25' } })
    expect(onNetworkFiltersChange).not.toHaveBeenCalled()
    wrapper.update()
    getInput().simulate('keydown', { key: 'Enter' })
    expect(onNetworkFiltersChange).toHaveBeenCalledWith({ minAmount: 25 })
  })
})

describe('K9 the filter menu is wide enough for its settings', () => {
  // The real stylesheets (compiled by the sass CLI: its API refuses to run in jsdom). jsdom does no layout, so
  // this checks the rules that size the menu and keep the Input inside it.
  const compile = (file) => {
    const { execFileSync } = require('child_process')
    const path = require('path')
    return execFileSync(
      process.execPath,
      [path.join(__dirname, '../../../../node_modules/sass/sass.js'), '--no-source-map', path.join(__dirname, file)],
      { encoding: 'utf8' },
    )
  }

  test('K9 the menu is at least 260px wide, and the Minimum amount Input fits within it', () => {
    const style = document.createElement('style')
    style.textContent = ['../../Input/Input.scss', './ChataNetworkGraph.scss'].map(compile).join('\n')
    document.head.appendChild(style)
    try {
      const wrapper = mount(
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
            amountLabel='Amount Sent'
            onNetworkFiltersChange={() => {}}
          />
        </svg>,
      )
      mounted.push(wrapper)
      const content = document.querySelector('.filter-dropdown-popover-content')
      const contentStyle = window.getComputedStyle(content)
      expect(parseFloat(contentStyle.minWidth)).toBeGreaterThanOrEqual(260)
      expect(parseFloat(contentStyle.maxWidth)).toBeGreaterThanOrEqual(260)

      // Every box from the Input out to the menu takes no more than the width it's given: no side padding
      // outside the input's own box, and nothing kept wider than its container by its content
      const input = content.querySelector('.network-filter-settings input')
      expect(input).not.toBeNull()
      const inputStyle = window.getComputedStyle(input)
      expect(inputStyle.boxSizing).toBe('border-box')
      expect(parseFloat(inputStyle.minWidth)).toBe(0)
      const field = input.closest('.react-autoql-input-and-label-container')
      expect(parseFloat(window.getComputedStyle(field).paddingLeft)).toBe(0)
      expect(parseFloat(window.getComputedStyle(field).paddingRight)).toBe(0)
      for (let box = input.parentNode; box !== field.parentNode; box = box.parentNode) {
        expect(parseFloat(window.getComputedStyle(box).minWidth)).toBe(0)
      }
    } finally {
      style.remove()
    }
  })
})

describe('I4 a click in a popover opened from the menus keeps them open', () => {
  const press = (target) => {
    act(() => {
      ;['mousedown', 'mouseup', 'click'].forEach((type) =>
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 })),
      )
    })
  }
  // The chart starts listening for clicks outside a little after a menu opens
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 150)))

  test.each([
    ['filter', 'rect.filter-button-rect', 'showFilterDropdown'],
    ['Source column', 'rect.source-button-rect', 'showSourceDropdown'],
  ])(
    'I4 the %s menu stays open for a click in another popover, and closes for one outside',
    async (name, button, open) => {
      const wrapper = await setup()
      const isOpen = () => {
        wrapper.update()
        return wrapper.find(open === 'showFilterDropdown' ? NodeFilterButton : ColumnSelector).prop(open)
      }
      act(() => {
        wrapper.find(button).simulate('click')
      })
      await settle()
      expect(isOpen()).toBe(true)

      // A popover that isn't a Select, eg. a date picker or a tooltip menu opened from the menu
      const popover = document.createElement('div')
      popover.className = 'react-tiny-popover-container some-other-popover'
      const item = document.createElement('button')
      popover.appendChild(item)
      document.body.appendChild(popover)
      press(item)
      await settle()
      expect(isOpen()).toBe(true)

      press(document.body)
      await settle()
      expect(isOpen()).toBe(false)
      popover.remove()
    },
  )
})
