import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'
import RecenterButton from './RecenterButton'
import { zoomTransform } from 'd3-zoom'
import { TimeAnimationControl } from '../TimeAnimation'
import { REPLAY_FADE_DURATION, REPLAY_FADED_OPACITY } from './networkReplay'
import { getGroupMembership } from './networkGrouping'

const sender = { name: 'tx.sender', display_name: 'Sender', type: 'STRING', is_visible: true }
const receiver = { name: 'tx.receiver', display_name: 'Receiver', type: 'STRING', is_visible: true }
const date = { name: 'tx.date', display_name: 'Date', type: 'DATE', precision: 'DAY', is_visible: true }
const amount = { name: 'tx.amount', display_name: 'Amount', type: 'DOLLAR_AMT', is_visible: true }
const columns = [sender, receiver, date, amount]
const JAN = '2024-01-10T00:00:00.000Z'
const FEB = '2024-02-10T00:00:00.000Z'
const MAR = '2024-03-10T00:00:00.000Z'

// Five large wallets trading with each other every month (the drawn graph, cut to the 5 largest), and:
// January: Big 0 pays 700 small wallets once each (Small i gets i + 1). February: only the large wallets.
// March: Big 1 pays Lonely once, and two strays with no large neighbour trade once.
const SMALL_COUNT = 700
const core = []
;[JAN, FEB, MAR].forEach((month) => {
  for (let a = 0; a < 5; a++) {
    for (let b = 0; b < 5; b++) {
      if (a !== b) {
        core.push([`Big ${a}`, `Big ${b}`, month, 5000], [`Big ${a}`, `Big ${b}`, month, 5000])
      }
    }
  }
})
const smalls = Array.from({ length: SMALL_COUNT }, (_, i) => ['Big 0', `Small ${i}`, JAN, i + 1])
const data = [...core, ...smalls, ['Big 1', 'Lonely', MAR, 3], ['Stray A', 'Stray B', MAR, 2]]
const BIGS = ['Big 0', 'Big 1', 'Big 2', 'Big 3', 'Big 4']
// The small links, rarest first: all are one transfer, so the larger first
const smallKeysByRarity = Array.from({ length: SMALL_COUNT }, (_, i) => `Big 0->Small ${SMALL_COUNT - 1 - i}`)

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

// The layout settles before each test (a few seconds in jsdom)
jest.setTimeout(30000)

const mounted = []
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()))

const wait = (ms = 25) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
const waitFor = async (wrapper, isDone, timeout = 6000) => {
  for (let waited = 0; waited < timeout && !isDone(); waited += 25) {
    await wait()
  }
  wrapper.update()
}

const getNodes = (wrapper) => Array.from(wrapper.getDOMNode().querySelectorAll('circle.node'))
const getNode = (wrapper, id) => getNodes(wrapper).find((node) => node.__data__.id === id)
const getLinks = (wrapper, className = 'visible-link') =>
  Array.from(wrapper.getDOMNode().querySelectorAll(`line.${className}`))
const getLinkKey = (line) => `${line.__data__.source.id}->${line.__data__.target.id}`
const getAnimation = (wrapper) => wrapper.find(TimeAnimationControl).prop('animation')
// The same DOM elements, not equal-looking new ones
const expectSameElements = (elements, before) => {
  expect(elements).toHaveLength(before.length)
  elements.forEach((element, i) => expect(element).toBe(before[i]))
}
const positionsOf = (elements) => elements.map((node) => [node.getAttribute('cx'), node.getAttribute('cy')])

// The layout has settled once node positions stop changing
const waitForLayout = async (wrapper) => {
  let last = null
  let still = 0
  for (let waited = 0; waited < 12000 && still < 8; waited += 50) {
    await wait(50)
    const now = JSON.stringify(positionsOf(getNodes(wrapper)))
    still = now === last ? still + 1 : 0
    last = now
  }
}

const setup = async (props = {}) => {
  let wrapper
  act(() => {
    wrapper = mount(
      <svg>
        <ChataNetworkGraph
          columns={columns}
          data={data}
          width={700}
          height={400}
          networkColumnConfig={{ sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 3 }}
          numberColumnIndices={[3]}
          stringColumnIndices={[0, 1]}
          visibleSeriesIndices={[3]}
          initialChartControls={{ timeAnimation: { grouping: 'MONTH' }, networkMaxNodes: 5 }}
          chartTooltipID='chart-tooltip'
          {...props}
        />
      </svg>,
    )
  })
  mounted.push(wrapper)
  await waitFor(wrapper, () => getNodes(wrapper).length > 0)
  await waitForLayout(wrapper)
  return wrapper
}

// Played slowly (a period every 2.8s), so a busy test run doesn't move on before a period is checked
const playSlowly = { initialChartControls: { timeAnimation: { grouping: 'MONTH', speed: 0.25 }, networkMaxNodes: 5 } }

const run = async (wrapper, callback, ms = REPLAY_FADE_DURATION + 100) => {
  act(() => {
    callback(getAnimation(wrapper))
  })
  wrapper.update()
  await wait(ms)
  wrapper.update()
}

// A link is drawn in full when it isn't faded (and hasn't faded out on its way to being removed)
const isShown = (line) => !['0', `${REPLAY_FADED_OPACITY}`].includes(line.getAttribute('opacity'))
const getShownLinkKeys = (wrapper) => getLinks(wrapper).filter(isShown).map(getLinkKey)
const getBeamKeys = (wrapper) =>
  Array.from(wrapper.getDOMNode().querySelectorAll('g.network-replay-beam')).map((beam) => beam.__data__.key)

describe('ChataNetworkGraph: drawing within a budget while playing', () => {
  test('C1 a rare transfer with a node outside the drawn graph appears in its period, at its place', async () => {
    const wrapper = await setup()
    expect(
      getNodes(wrapper)
        .map((node) => node.__data__.id)
        .sort(),
    ).toEqual(BIGS)
    const bigs = BIGS.map((id) => getNode(wrapper, id))
    const before = positionsOf(bigs)

    await run(wrapper, (animation) => animation.goToFrame(2))
    const lonely = getNode(wrapper, 'Lonely')
    expect(lonely).toBeDefined()
    const link = getLinks(wrapper).find((line) => getLinkKey(line) === 'Big 1->Lonely')
    expect(link).toBeDefined()
    expect(isShown(link)).toBe(true)
    expect(Number(lonely.getAttribute('opacity') ?? 1)).toBe(1)
    // Beside Big 1, its only drawn neighbour, where its link ends
    const big1 = getNode(wrapper, 'Big 1').__data__
    const distance = Math.hypot(lonely.__data__.x - big1.x, lonely.__data__.y - big1.y)
    expect(distance).toBeLessThan(80)
    expect(lonely.getAttribute('cx')).toBe(`${lonely.__data__.x}`)
    // Its link ends at Lonely's edge
    const endGap = Math.hypot(
      Number(link.getAttribute('x2')) - lonely.__data__.x,
      Number(link.getAttribute('y2')) - lonely.__data__.y,
    )
    expect(endGap).toBeCloseTo(lonely.__data__.originalRadius, 5)
    // The strays, with no drawn neighbour, are outside the drawn graph
    const xs = bigs.map((node) => node.__data__.x)
    const ys = bigs.map((node) => node.__data__.y)
    const stray = getNode(wrapper, 'Stray A').__data__
    const outside =
      stray.x < Math.min(...xs) || stray.x > Math.max(...xs) || stray.y < Math.min(...ys) || stray.y > Math.max(...ys)
    expect(outside).toBe(true)

    // The drawn graph's nodes haven't moved, and are the same elements
    expect(positionsOf(BIGS.map((id) => getNode(wrapper, id)))).toEqual(before)
    BIGS.forEach((id, i) => expect(getNode(wrapper, id)).toBe(bigs[i]))

    // It has a tooltip with the period's numbers, and a click focuses it: its transfer is listed, and the
    // drawn graph away from it dims
    act(() => {
      lonely.dispatchEvent(new Event('pointerenter'))
    })
    expect(lonely.getAttribute('data-tooltip-html')).toContain('<strong>Lonely</strong>')
    expect(lonely.getAttribute('data-tooltip-html')).toContain('March 2024')
    act(() => {
      lonely.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    wrapper.update()
    expect(document.querySelector('.network-transfers-title').textContent).toBe('Lonely')
    expect(document.querySelectorAll('.network-transfers-row')).toHaveLength(1)
    expect(getNode(wrapper, 'Big 1').hasAttribute('fill-opacity')).toBe(false)
    expect(getNode(wrapper, 'Big 2').getAttribute('fill-opacity')).toBe('0.15')
    expect(link.hasAttribute('stroke-opacity')).toBe(false)
  })

  test("C2 playing, no more than 500 of a period's links are drawn, rarest first", async () => {
    const wrapper = await setup(playSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    const shown = getShownLinkKeys(wrapper)
    expect(shown).toHaveLength(500)
    // The 500 rarest: one transfer each, the largest of them; the large wallets' frequent links are faded
    expect(new Set(shown)).toEqual(new Set(smallKeysByRarity.slice(0, 500)))
    act(() => getAnimation(wrapper).pause())
  })

  test('C3 paused on a period, all of its links are drawn', async () => {
    const wrapper = await setup(playSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    await run(wrapper, (animation) => animation.pause())
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    const shown = getShownLinkKeys(wrapper)
    // Every small link and every link between the large wallets
    expect(shown).toHaveLength(SMALL_COUNT + 20)
    smallKeysByRarity.forEach((key) => expect(shown).toContain(key))
  })

  test('C4 extra links and nodes are removed when the period no longer needs them; the drawn graph is untouched', async () => {
    const wrapper = await setup()
    const nodesBefore = getNodes(wrapper)
    const linksBefore = getLinks(wrapper)
    const hoverBefore = getLinks(wrapper, 'hover-layer')
    const positionsBefore = positionsOf(nodesBefore)

    await run(wrapper, (animation) => animation.goToFrame(0))
    expect(getNodes(wrapper).length).toBe(5 + SMALL_COUNT)
    await run(wrapper, (animation) => animation.goToFrame(1))
    // February has only the large wallets
    expectSameElements(getNodes(wrapper), nodesBefore)
    expectSameElements(getLinks(wrapper), linksBefore)
    expectSameElements(getLinks(wrapper, 'hover-layer'), hoverBefore)
    expect(positionsOf(getNodes(wrapper))).toEqual(positionsBefore)

    await run(wrapper, (animation) => animation.goToFrame(2))
    expect(getNode(wrapper, 'Lonely')).toBeDefined()
    act(() => getAnimation(wrapper).exit())
    await wait(REPLAY_FADE_DURATION + 100)
    expectSameElements(getNodes(wrapper), nodesBefore)
    expectSameElements(getLinks(wrapper), linksBefore)
    expect(positionsOf(getNodes(wrapper))).toEqual(positionsBefore)
  })

  test('C5 beams go to the rarest links first', async () => {
    const wrapper = await setup(playSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    expect(getBeamKeys(wrapper)).toEqual(smallKeysByRarity.slice(0, 200))
    act(() => getAnimation(wrapper).pause())
  })

  test('C6 an extra node is in the same place every time it appears, placed without the layout', async () => {
    const wrapper = await setup()
    await run(wrapper, (animation) => animation.goToFrame(2))
    const first = getNode(wrapper, 'Lonely')
    const place = [first.getAttribute('cx'), first.getAttribute('cy')]
    // Never given to the force simulation, which numbers its nodes and gives them a velocity
    expect(first.__data__.index).toBeUndefined()
    expect(first.__data__.vx).toBeUndefined()

    await run(wrapper, (animation) => animation.goToFrame(1))
    expect(getNode(wrapper, 'Lonely')).toBeUndefined()
    await run(wrapper, (animation) => animation.goToFrame(2))
    const again = getNode(wrapper, 'Lonely')
    expect([again.getAttribute('cx'), again.getAttribute('cy')]).toEqual(place)
  })
})

describe('ChataNetworkGraph: Senders / Receivers / Both', () => {
  test('C7 toggling hides and shows without rebuilding or moving anything', async () => {
    const people = [
      ['Alice', 'Bob', JAN, 10],
      ['Alice', 'Carol', JAN, 5],
      ['Bob', 'Carol', MAR, 7],
      ['Dan', 'Erin', MAR, 2],
    ]
    const wrapper = await setup({ data: people, initialChartControls: {} })
    const nodes = getNodes(wrapper)
    const links = getLinks(wrapper)
    const positions = positionsOf(nodes)
    const toggle = (name, value) => {
      act(() => {
        wrapper.find(NodeFilterButton).prop(name)(value)
      })
      wrapper.update()
    }

    toggle('setShowSenders', false)
    await wait(100)
    // Alice and Dan only send
    expect(getNode(wrapper, 'Alice').style.display).toBe('none')
    expect(getNode(wrapper, 'Dan').style.display).toBe('none')
    expect(getNode(wrapper, 'Bob').style.display).toBe('')
    toggle('setShowReceivers', false)
    toggle('setShowBoth', false)
    await wait(100)
    toggle('setShowSenders', true)
    toggle('setShowReceivers', true)
    toggle('setShowBoth', true)
    await wait(100)
    expect(getNode(wrapper, 'Alice').style.display).toBe('')

    expectSameElements(getNodes(wrapper), nodes)
    expectSameElements(getLinks(wrapper), links)
    expect(positionsOf(getNodes(wrapper))).toEqual(positions)
  })
})

describe('ChataNetworkGraph: opening a large group', () => {
  // 600 sender wallets (400 of them Acme's) paying 50 receivers twice each, so it opens grouped
  const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
  const walletColumns = [
    { ...column('t_main.date', 'Date', 'DATE'), precision: 'DAY' },
    column('t_main.sender_wallet', 'Sender Wallet'),
    column('a0_sender.organization', 'Sender Organization'),
    column('t_main.amount_sent', 'Amount Sent', 'QUANTITY'),
    column('t_main.receiver_wallet', 'Receiver Wallet'),
    column('a0_receiver.organization', 'Receiver Organization'),
  ]
  const ORGS = ['Acme', 'Globex', 'Initech', 'Umbrella']
  const senderOrg = (i) => (i < 400 ? 'Acme' : ORGS[1 + (i % 3)])
  const walletRows = []
  for (let i = 0; i < 600; i++) {
    ;[i % 50, (i + 7) % 50].forEach((r, n) =>
      walletRows.push([n ? FEB : JAN, `S ${i}`, senderOrg(i), i + 1, `R ${r}`, ORGS[r % 4]]),
    )
  }
  const membership = getGroupMembership(
    walletRows,
    { sourceColumnIndex: 1, targetColumnIndex: 4 },
    { sourceColumnIndex: 2, targetColumnIndex: 5 },
  )

  test('C8 opening a group with more than 200 members draws its 200 largest, and says "200 of N"', async () => {
    const wrapper = await setup({
      columns: walletColumns,
      data: walletRows,
      networkColumnConfig: { sourceColumnIndex: 1, targetColumnIndex: 4, weightColumnIndex: 3 },
      numberColumnIndices: [3],
      stringColumnIndices: [1, 4],
      visibleSeriesIndices: [3],
      initialChartControls: {},
    })
    expect(
      getNodes(wrapper)
        .map((node) => node.__data__.id)
        .sort(),
    ).toEqual(ORGS)
    const total = membership.members.get('Acme').size
    expect(total).toBeGreaterThan(200)

    // The 200 largest by the weight through them
    const weights = new Map()
    const add = (member, weight) => weights.set(member, (weights.get(member) ?? 0) + weight)
    walletRows.forEach((row) => {
      if (row[2] === 'Acme') add(row[1], row[3])
      if (row[5] === 'Acme') add(row[4], row[3])
    })
    const largest = Array.from(weights.keys())
      .sort((a, b) => weights.get(b) - weights.get(a))
      .slice(0, 200)

    const click = async (id) => {
      const node = getNode(wrapper, id)
      act(() => {
        node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
        window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
      })
      await wait(10)
      wrapper.update()
    }
    await click('Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))

    const members = getNodes(wrapper)
      .map((node) => node.__data__)
      .filter((d) => d.isMember)
      .map((d) => d.id)
    expect(members).toHaveLength(200)
    expect(members.sort()).toEqual(largest.sort())
    const label = `200 of ${total}`
    expect(document.querySelector('.network-transfers-subtitle').textContent).toContain(label)
    expect(wrapper.getDOMNode().querySelector('text.network-open-group-count').textContent).toBe(label)
  })
})

describe('ChataNetworkGraph: fitting to screen while playing', () => {
  test('K4 Fit to screen includes the nodes drawn outside the drawn graph', async () => {
    const wrapper = await setup()
    // January: Big 0's 700 small wallets are drawn around it
    await run(wrapper, (animation) => animation.goToFrame(0))
    const extras = Array.from(wrapper.getDOMNode().querySelectorAll('g.network-extra-nodes circle.node'))
    expect(extras.length).toBe(SMALL_COUNT)

    act(() => wrapper.find(RecenterButton).prop('onRecenter')())
    wrapper.update()
    const transform = zoomTransform(wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz'))
    // Every node, drawn or extra, is on screen
    getNodes(wrapper).forEach((node) => {
      const { x, y } = node.__data__
      expect(transform.applyX(x)).toBeGreaterThanOrEqual(0)
      expect(transform.applyX(x)).toBeLessThanOrEqual(700)
      expect(transform.applyY(y)).toBeGreaterThanOrEqual(0)
      expect(transform.applyY(y)).toBeLessThanOrEqual(400)
    })
  })
})
