import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import { zoomTransform } from 'd3-zoom'
import ChataNetworkGraph from './ChataNetworkGraph'
import { TimeAnimationControl } from '../TimeAnimation'
import { REPLAY_FADED_NODE_OPACITY } from './networkReplay'
import { FOCUS_DIMMED_OPACITY } from './networkFocus'
import { NODE_LABEL_FONT_SIZE, boxesOverlap } from './networkLabels'

// The labels are placed once the first layout settles, which takes a few seconds in jsdom
jest.setTimeout(60000)

// A small network of people, played over time by month:
// January: Alice → Bob 10, Alice → Carol 5. February: nothing. March: Bob → Carol 7, Dan → Erin 2.
const sender = { name: 'tx.sender', display_name: 'Sender', type: 'STRING', is_visible: true }
const receiver = { name: 'tx.receiver', display_name: 'Receiver', type: 'STRING', is_visible: true }
const date = { name: 'tx.date', display_name: 'Date', type: 'DATE', precision: 'DAY', is_visible: true }
const amount = { name: 'tx.amount', display_name: 'Amount', type: 'DOLLAR_AMT', is_visible: true }
const people = {
  columns: [sender, receiver, date, amount],
  data: [
    ['Alice', 'Bob', '2024-01-10T00:00:00.000Z', 10],
    ['Alice', 'Carol', '2024-01-20T00:00:00.000Z', 5],
    ['Bob', 'Carol', '2024-03-02T00:00:00.000Z', 7],
    ['Dan', 'Erin', '2024-03-05T00:00:00.000Z', 2],
  ],
  networkColumnConfig: { sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 3 },
  numberColumnIndices: [3],
  visibleSeriesIndices: [3],
  stringColumnIndices: [0, 1],
  initialChartControls: { timeAnimation: { grouping: 'MONTH' } },
}

// Six wallets in a ring, each sending 1 and receiving 1, so they're all the same size
const ringWallets = {
  ...people,
  data: Array.from({ length: 6 }, (_, i) => [`Wallet ${i}`, `Wallet ${(i + 1) % 6}`, '2024-01-10T00:00:00.000Z', 1]),
}

// Wallets in organizations: 600 wallets, so it opens grouped by organization
const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const walletColumns = [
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
const walletCount = 300
const wallets = {
  columns: walletColumns,
  data: Array.from({ length: walletCount * 2 }, (_, i) => {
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
  }),
  networkColumnConfig: { sourceColumnIndex: 3, targetColumnIndex: 6, weightColumnIndex: 5 },
  numberColumnIndices: [5],
  visibleSeriesIndices: [5],
  stringColumnIndices: [3, 6],
}

// jsdom doesn't implement SVG geometry, which d3-zoom reads for the size of the graph's viewport, or layout,
// which the panel is placed from: the plot area is at (40, 60) on the page, and the panel is 320 × 300
const ANCHOR = { left: 40, top: 60, width: 700, height: 400 }
const PANEL = { width: 320, height: 300 }
const toRect = ({ left, top, width, height }) => ({
  left,
  top,
  width,
  height,
  x: left,
  y: top,
  right: left + width,
  bottom: top + height,
})
const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect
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
  Element.prototype.getBoundingClientRect = function () {
    const className = this.getAttribute?.('class') || ''
    if (className.includes('network-transfers-anchor')) {
      return toRect(ANCHOR)
    }
    if (className.includes('react-tiny-popover-container') || className.includes('network-transfers-panel')) {
      return toRect({ left: 0, top: 0, ...PANEL })
    }
    return originalGetBoundingClientRect.call(this)
  }
})
afterAll(() => {
  delete SVGElement.prototype.viewBox
  delete SVGElement.prototype.width
  delete SVGElement.prototype.height
  Element.prototype.getBoundingClientRect = originalGetBoundingClientRect
})

const mounted = []
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()))

const wait = (ms = 25) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

const waitFor = async (wrapper, isDone, timeout = 3000) => {
  for (let waited = 0; waited < timeout && !isDone(); waited += 25) {
    await wait()
  }
  wrapper.update()
}

const getSvg = (wrapper) => wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz')
const getLabelLayer = (wrapper) => getSvg(wrapper).querySelector('g.network-node-labels')
const getLabels = (wrapper) => Array.from(getSvg(wrapper).querySelectorAll('text.network-node-label'))
const getLabel = (wrapper, id) => getLabels(wrapper).find((label) => label.__data__.id === id)
const getNodes = (wrapper) => Array.from(wrapper.getDOMNode().querySelectorAll('circle.node'))
const getNode = (wrapper, id) => getNodes(wrapper).find((node) => node.__data__.id === id)
const getAnimation = (wrapper) => wrapper.find(TimeAnimationControl).prop('animation')

const setup = async (props = {}) => {
  let wrapper
  act(() => {
    wrapper = mount(
      <svg>
        <ChataNetworkGraph width={700} height={400} chartTooltipID='chart-tooltip' {...props} />
      </svg>,
    )
  })
  mounted.push(wrapper)
  await waitFor(wrapper, () => wrapper.getDOMNode().querySelector('circle.node'))
  return wrapper
}

// Once the first layout has settled, the labels are placed
const setupSettled = async (props) => {
  const wrapper = await setup(props)
  await waitFor(wrapper, () => getLabels(wrapper).length > 0, 30000)
  return wrapper
}

// A wheel over the graph zooms by 2^(-deltaY / 500) around the pointer; the gesture ends 150ms later
const wheel = (wrapper, deltaY, [clientX, clientY] = [350, 200]) => {
  act(() => {
    getSvg(wrapper).dispatchEvent(
      new WheelEvent('wheel', { deltaY, clientX, clientY, bubbles: true, cancelable: true, view: window }),
    )
  })
}
const zoom = async (wrapper, deltaY, at) => {
  wheel(wrapper, deltaY, at)
  await wait(250)
  wrapper.update()
}

// Moves nodes to places on screen (the layout has stopped), then nudges the zoom so the labels are placed again
const placeNodes = async (wrapper, places) => {
  const transform = zoomTransform(getSvg(wrapper))
  Object.entries(places).forEach(([id, [x, y]]) => {
    const d = getNode(wrapper, id).__data__
    d.x = transform.invertX(x)
    d.y = transform.invertY(y)
  })
  await zoom(wrapper, -1)
}

// A click on a node goes through d3-drag (a press and release without moving), handled just after
const clickNode = async (wrapper, id) => {
  const node = getNode(wrapper, id)
  act(() => {
    node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
  })
  await wait(10)
  wrapper.update()
}
const pressEscape = (wrapper) => {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  wrapper.update()
}

// The panel is in a portal; the library positions its container with a translate, in page coordinates
const getPanel = () => document.querySelector('.network-transfers-panel')
const getPanelPosition = () => {
  const container = getPanel().closest('.react-tiny-popover-container')
  const [, left, top] = container.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/)
  return { left: Number(left), top: Number(top) }
}
const waitForPanelAt = async (wrapper, isAt) => {
  await waitFor(wrapper, () => {
    const container = getPanel()?.closest('.react-tiny-popover-container')
    return !!container?.style.transform && isAt(getPanelPosition())
  })
  return getPanelPosition()
}
const pointer = (target, type, clientX, clientY) =>
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX, clientY }))
  })
const dragHeader = async (wrapper, [fromX, fromY], [toX, toY]) => {
  const header = getPanel().querySelector('.network-transfers-header')
  pointer(header, 'pointerdown', fromX, fromY)
  pointer(window, 'pointermove', (fromX + toX) / 2, (fromY + toY) / 2)
  pointer(window, 'pointermove', toX, toY)
  pointer(window, 'pointerup', toX, toY)
  await wait(50)
  wrapper.update()
}

describe('ChataNetworkGraph: transfers panel', () => {
  test('E1 the panel opens within the chart', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    const { left, top } = await waitForPanelAt(wrapper, () => true)
    await wait(100)
    expect(getPanelPosition()).toEqual({ left, top })
    expect(left).toBeGreaterThanOrEqual(ANCHOR.left)
    expect(top).toBeGreaterThanOrEqual(ANCHOR.top)
    expect(left + PANEL.width).toBeLessThanOrEqual(ANCHOR.left + ANCHOR.width)
    expect(top + PANEL.height).toBeLessThanOrEqual(ANCHOR.top + ANCHOR.height)
    // Never taller than the chart
    expect(parseFloat(getPanel().style.maxHeight)).toBeLessThanOrEqual(ANCHOR.height)
  })

  test('E2 the header drags the panel, within the window, and it stays there when another node is focused', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    const start = await waitForPanelAt(wrapper, () => true)

    await dragHeader(wrapper, [500, 100], [450, 160])
    const moved = await waitForPanelAt(wrapper, ({ left }) => left !== start.left)
    expect(moved).toEqual({ left: start.left - 50, top: start.top + 60 })

    // A press on one of its buttons isn't a drag
    const button = getPanel().querySelector('.react-autoql-btn, button')
    if (button) {
      pointer(button, 'pointerdown', 500, 200)
      pointer(window, 'pointermove', 300, 300)
      pointer(window, 'pointerup', 300, 300)
      await wait(50)
      expect(getPanelPosition()).toEqual(moved)
    }

    // Kept within the window (jsdom's is 1024 × 768), however far it's dragged
    await dragHeader(wrapper, [450, 160], [-4000, -4000])
    expect(await waitForPanelAt(wrapper, ({ left }) => left !== moved.left)).toEqual({ left: 0, top: 0 })
    await dragHeader(wrapper, [10, 10], [9000, 9000])
    const corner = { left: window.innerWidth - PANEL.width, top: window.innerHeight - PANEL.height }
    expect(await waitForPanelAt(wrapper, ({ left }) => left !== 0)).toEqual(corner)
    // Back from the edge it follows the pointer straight away
    await dragHeader(wrapper, [900, 700], [800, 650])
    const dropped = await waitForPanelAt(wrapper, ({ left }) => left !== corner.left)
    expect(dropped).toEqual({ left: corner.left - 100, top: corner.top - 50 })

    // Focus moves to another node, or is cleared and comes back: the panel stays where it was put
    await clickNode(wrapper, 'Dan')
    expect(getPanel().textContent).toContain('Dan')
    await wait(100)
    expect(getPanelPosition()).toEqual(dropped)
    pressEscape(wrapper)
    expect(getPanel()).toBeNull()
    await clickNode(wrapper, 'Bob')
    expect(await waitForPanelAt(wrapper, () => true)).toEqual(dropped)
  })
})

describe('ChataNetworkGraph: node labels', () => {
  test('E3 grouped, each group is labelled with its name; of two whose labels would overlap, the smaller is left out', async () => {
    const wrapper = await setupSettled(wallets)
    await placeNodes(wrapper, { Acme: [120, 100], Globex: [500, 100], Initech: [120, 280], Umbrella: [500, 280] })
    expect(
      getLabels(wrapper)
        .map((label) => label.textContent)
        .sort(),
    ).toEqual(ORGS)
    ORGS.forEach((org) => expect(getLabel(wrapper, org).textContent).toBe(org))

    // Globex moves right beside Acme: only the bigger one keeps its label
    await placeNodes(wrapper, { Acme: [300, 200], Globex: [306, 202] })
    const [bigger, smaller] = ['Acme', 'Globex'].sort(
      (a, b) => getNode(wrapper, b).__data__.originalRadius - getNode(wrapper, a).__data__.originalRadius,
    )
    expect(getLabel(wrapper, bigger)).toBeDefined()
    expect(getLabel(wrapper, smaller)).toBeUndefined()
    expect(getLabel(wrapper, 'Initech')).toBeDefined()
    const boxes = getLabels(wrapper).map((label) => label.__data__)
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(boxesOverlap(a, b)).toBe(false)))
  })

  test('E4 ungrouped, nodes whose labels do not fit are not labelled; zoomed in so they fit, they are', async () => {
    const wrapper = await setupSettled(ringWallets)
    // Side by side, 20px apart: each label is wider than that
    const row = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Wallet ${i}`, [300 + i * 20, 200]]))
    await placeNodes(wrapper, row)
    const packed = getLabels(wrapper).map((label) => label.__data__.id)
    expect(packed.length).toBeGreaterThan(0)
    expect(packed.length).toBeLessThan(6)

    // Zoomed in 4× around the row, 80px apart: they all fit
    await zoom(wrapper, -1000, [350, 200])
    expect(zoomTransform(getSvg(wrapper)).k).toBeGreaterThan(3)
    expect(
      getLabels(wrapper)
        .map((label) => label.textContent)
        .sort(),
    ).toEqual(Object.keys(row).sort())
  })

  test('E5 labels are drawn on screen at one size, moved with a zoom gesture and placed again where it ends', async () => {
    const wrapper = await setupSettled(people)
    await placeNodes(wrapper, {
      Alice: [100, 100],
      Bob: [300, 100],
      Carol: [500, 100],
      Dan: [100, 300],
      Erin: [500, 300],
    })
    const svg = getSvg(wrapper)
    const layer = getLabelLayer(wrapper)
    // Outside the zoomed group, which holds the nodes
    expect(layer.parentNode).toBe(svg)
    expect(layer.contains(getNode(wrapper, 'Alice'))).toBe(false)
    const fontSizes = () => getLabels(wrapper).map((label) => label.getAttribute('font-size'))
    expect(fontSizes().length).toBe(5)
    fontSizes().forEach((size) => expect(size).toBe(`${NODE_LABEL_FONT_SIZE}`))

    // During the gesture the layer moves as one; where it ends the labels are placed for the new zoom
    const before = zoomTransform(svg).k
    wheel(wrapper, -500, [300, 200])
    expect(layer.getAttribute('transform')).toMatch(/scale\(2/)
    await wait(250)
    expect(layer.getAttribute('transform')).toBeNull()
    const transform = zoomTransform(svg)
    expect(transform.k / before).toBeCloseTo(2, 3)
    const bob = getLabel(wrapper, 'Bob')
    expect(Number(bob.getAttribute('x'))).toBeCloseTo(transform.applyX(getNode(wrapper, 'Bob').__data__.x), 3)
    fontSizes().forEach((size) => expect(size).toBe(`${NODE_LABEL_FONT_SIZE}`))
  })

  test('E6 a label dims with its node, for focus and for playback, and never takes a click', async () => {
    const wrapper = await setupSettled(people)
    await placeNodes(wrapper, {
      Alice: [100, 100],
      Bob: [300, 100],
      Carol: [500, 100],
      Dan: [100, 300],
      Erin: [500, 300],
    })
    const isFocusDimmed = (id) => Number(getLabel(wrapper, id).getAttribute('fill-opacity') ?? 1) < 1
    expect(getLabelLayer(wrapper).style.pointerEvents).toBe('none')
    // Themed: a fill attribute for the exported PNG, and a class the stylesheet keeps in step with the theme
    expect(getLabel(wrapper, 'Alice').getAttribute('fill')).toBeTruthy()

    await clickNode(wrapper, 'Alice')
    ;['Alice', 'Bob', 'Carol'].forEach((id) => expect(isFocusDimmed(id)).toBe(false))
    ;['Dan', 'Erin'].forEach((id) => {
      expect(isFocusDimmed(id)).toBe(true)
      expect(getLabel(wrapper, id).getAttribute('fill-opacity')).toBe(`${FOCUS_DIMMED_OPACITY}`)
    })
    // Placed again (a zoom), they're still dimmed
    await zoom(wrapper, -1)
    expect(isFocusDimmed('Dan')).toBe(true)
    pressEscape(wrapper)
    expect(isFocusDimmed('Dan')).toBe(false)

    // January: Dan has nothing, so playback fades him and his label
    act(() => getAnimation(wrapper).goToFrame(0))
    await wait(400)
    expect(getNode(wrapper, 'Dan').getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)
    expect(getLabel(wrapper, 'Dan').getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)
    expect(Number(getLabel(wrapper, 'Alice').getAttribute('opacity') ?? 1)).toBe(1)
    await zoom(wrapper, -1)
    expect(getLabel(wrapper, 'Dan').getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)
    act(() => getAnimation(wrapper).exit())
    await wait(400)
    expect(Number(getLabel(wrapper, 'Dan').getAttribute('opacity') ?? 1)).toBe(1)
  })
})
