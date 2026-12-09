import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'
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

// Every node drawn, so a period has more links than the budget
const playAllSlowly = {
  initialChartControls: { timeAnimation: { grouping: 'MONTH', speed: 0.25 }, networkMaxNodes: 0 },
}
const getIds = (wrapper) =>
  getNodes(wrapper)
    .map((node) => node.__data__.id)
    .sort()
const getNoticeText = (wrapper) => wrapper.getDOMNode().querySelector('text.network-filter-notice')?.textContent ?? ''

describe('ChataNetworkGraph: one drawn set, static and playing', () => {
  test('L1 playing never adds or removes a node: the same node elements before, in each period, and paused', async () => {
    const wrapper = await setup(playSlowly)
    const nodesBefore = getNodes(wrapper)
    const ids = getIds(wrapper)
    expect(ids).toHaveLength(5)
    const positionsBefore = positionsOf(nodesBefore)

    for (const frameIndex of [0, 1, 2]) {
      await run(wrapper, (animation) => animation.goToFrame(frameIndex))
      expect(getIds(wrapper)).toEqual(ids)
      expectSameElements(getNodes(wrapper), nodesBefore)
    }
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).isPlaying).toBe(true)
    expectSameElements(getNodes(wrapper), nodesBefore)
    await run(wrapper, (animation) => animation.pause())
    expectSameElements(getNodes(wrapper), nodesBefore)
    expect(positionsOf(getNodes(wrapper))).toEqual(positionsBefore)
    act(() => getAnimation(wrapper).exit())
    await wait(REPLAY_FADE_DURATION + 100)
    expectSameElements(getNodes(wrapper), nodesBefore)
  })

  test('L4 the drawn set has the nodes of the rarest transfers, even when they are not among the largest', async () => {
    // Twelve large wallets trading often, and two tiny ones trading once
    const big = Array.from({ length: 12 }, (_, i) => `Big ${i}`)
    const rows = []
    big.forEach((a, i) => {
      ;[JAN, FEB, MAR].forEach((month) => rows.push([a, big[(i + 1) % 12], month, 1000 + i]))
    })
    rows.push(['Tiny A', 'Tiny B', FEB, 1])
    const wrapper = await setup({
      data: rows,
      initialChartControls: { timeAnimation: { grouping: 'MONTH' }, networkMaxNodes: 10 },
    })
    const ids = getIds(wrapper)
    expect(ids).toHaveLength(10)
    expect(ids).toContain('Tiny A')
    expect(ids).toContain('Tiny B')
    expect(getLinks(wrapper).map(getLinkKey)).toContain('Tiny A->Tiny B')
  })

  test('L5 nothing is drawn outside the drawn graph while playing, and the notice says nothing about it', async () => {
    const wrapper = await setup()
    // January: Big 0 pays 700 small wallets, none of them drawn
    await run(wrapper, (animation) => animation.goToFrame(0))
    expect(wrapper.getDOMNode().querySelectorAll('.network-extra-node, .network-extra-link')).toHaveLength(0)
    expect(getNodes(wrapper)).toHaveLength(5)
    expect(getNoticeText(wrapper)).not.toContain('active outside')
    expect(getNoticeText(wrapper)).toContain('Showing 5 of')
  })

  test("C2 playing, no more than 500 of a period's links are drawn, rarest first", async () => {
    const wrapper = await setup(playAllSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    const shown = getShownLinkKeys(wrapper)
    expect(shown).toHaveLength(500)
    // The 500 rarest: one transfer each, the largest of them; the large wallets' frequent links are faded
    expect(new Set(shown)).toEqual(new Set(smallKeysByRarity.slice(0, 500)))
    act(() => getAnimation(wrapper).pause())
  })

  test('C3 paused on a period, all of its links are drawn', async () => {
    const wrapper = await setup(playAllSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    await run(wrapper, (animation) => animation.pause())
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    const shown = getShownLinkKeys(wrapper)
    // Every small link and every link between the large wallets
    expect(shown).toHaveLength(SMALL_COUNT + 20)
    smallKeysByRarity.forEach((key) => expect(shown).toContain(key))
  })

  test('C5 beams go to the rarest links first', async () => {
    const wrapper = await setup(playAllSlowly)
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    expect(getBeamKeys(wrapper)).toEqual(smallKeysByRarity.slice(0, 200))
    act(() => getAnimation(wrapper).pause())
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

  const openGroupProps = {
    columns: walletColumns,
    data: walletRows,
    networkColumnConfig: { sourceColumnIndex: 1, targetColumnIndex: 4, weightColumnIndex: 3 },
    numberColumnIndices: [3],
    stringColumnIndices: [1, 4],
    visibleSeriesIndices: [3],
    initialChartControls: { timeAnimation: { grouping: 'MONTH', speed: 0.25 } },
  }
  // Each Acme member's weight, and its members largest first
  const weights = new Map()
  const addWeight = (member, weight) => weights.set(member, (weights.get(member) ?? 0) + weight)
  walletRows.forEach((row) => {
    if (row[2] === 'Acme') addWeight(row[1], row[3])
    if (row[5] === 'Acme') addWeight(row[4], row[3])
  })
  const acmeBySize = Array.from(weights.keys()).sort((a, b) => weights.get(b) - weights.get(a))
  const largest = acmeBySize.slice(0, 200)
  const hidden = acmeBySize.slice(200)

  const click = async (wrapper, node) => {
    act(() => {
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0 }))
    })
    await wait(10)
    wrapper.update()
  }
  const openGroup = async (wrapper, group) => {
    await click(wrapper, getNode(wrapper, group))
    await waitFor(wrapper, () => !getNode(wrapper, group))
  }
  const getMoreNodes = (wrapper) => getNodes(wrapper).filter((node) => node.__data__.isMore)

  test('C8 opening a group with more than 200 members draws its 200 largest, and says "200 of N"', async () => {
    const wrapper = await setup(openGroupProps)
    expect(getIds(wrapper)).toEqual(ORGS)
    const total = membership.members.get('Acme').size
    expect(total).toBeGreaterThan(200)

    await openGroup(wrapper, 'Acme')
    const members = getNodes(wrapper)
      .map((node) => node.__data__)
      .filter((d) => d.isMember && !d.isMore)
      .map((d) => d.id)
    expect(members).toHaveLength(200)
    expect(members.sort()).toEqual(largest.slice().sort())
    const label = `200 of ${total}`
    expect(document.querySelector('.network-transfers-subtitle').textContent).toContain(label)
    expect(wrapper.getDOMNode().querySelector('text.network-open-group-count').textContent).toBe(label)
  })

  test('L2 an open group over its cap draws one "+N more" node for the rest, inside its circle; none when all fit', async () => {
    const wrapper = await setup(openGroupProps)
    const total = membership.members.get('Acme').size
    await openGroup(wrapper, 'Acme')
    const more = getMoreNodes(wrapper)
    expect(more).toHaveLength(1)
    const d = more[0].__data__
    expect(d.group).toBe('Acme')
    expect(d.name).toBe(`+${total - 200} more`)
    expect(more[0].classList.contains('network-more-node')).toBe(true)
    // Inside the group's dotted circle
    const ring = wrapper.getDOMNode().querySelector('circle.network-open-group-ring')
    const distance = Math.hypot(d.x - Number(ring.getAttribute('cx')), d.y - Number(ring.getAttribute('cy')))
    expect(distance + d.originalRadius).toBeLessThanOrEqual(Number(ring.getAttribute('r')))
    // 200 members and the "+N more" node are drawn for Acme
    expect(getNodes(wrapper).filter((node) => node.__data__.group === 'Acme')).toHaveLength(201)

    // Globex has fewer than 200 members: all are drawn, with no "+N more"
    expect(membership.members.get('Globex').size).toBeLessThan(200)
    await openGroup(wrapper, 'Globex')
    expect(getMoreNodes(wrapper)).toHaveLength(0)
    expect(getNodes(wrapper).filter((node) => node.__data__.group === 'Globex')).toHaveLength(
      membership.members.get('Globex').size,
    )
  })

  test('L3 the hidden members\' activity goes to the "+N more" node: its links, beams, tooltip and transfers', async () => {
    const wrapper = await setup(openGroupProps)
    await openGroup(wrapper, 'Acme')
    const [more] = getMoreNodes(wrapper)
    const moreId = more.__data__.id
    const isHidden = new Set(hidden)
    // Its links go to whatever the hidden members' counterparties are drawn as
    const moreLinks = getLinks(wrapper).filter((line) => line.__data__.source.id === moreId)
    const hiddenRows = walletRows.filter((row) => row[2] === 'Acme' && isHidden.has(row[1]))
    expect(hiddenRows.length).toBeGreaterThan(0)
    expect(moreLinks.length).toBeGreaterThan(0)

    // Its tooltip names the biggest hidden members
    act(() => {
      more.dispatchEvent(new Event('pointerenter'))
    })
    const html = more.getAttribute('data-tooltip-html')
    hidden.slice(0, 5).forEach((member) => expect(html).toContain(member))
    expect(html).not.toContain(`${hidden[5]},`)
    expect(html).toContain(`and ${hidden.length - 5} more`)

    // Focusing it lists the hidden members' transfers
    await click(wrapper, more)
    expect(document.querySelector('.network-transfers-title').textContent).toBe(`+${hidden.length} more`)
    expect(document.querySelector('.network-transfers-subtitle').textContent).toContain(
      `${hiddenRows.length} transfers`,
    )

    // Playing, January's hidden activity lights up its links and runs beams along them
    await run(wrapper, (animation) => animation.play(), 100)
    expect(getAnimation(wrapper).frameIndex).toBe(0)
    // A receiver in Acme is drawn as itself; any other, as its group
    const january = new Set(
      hiddenRows.filter((row) => row[0] === JAN).map((row) => `${moreId}->${row[5] === 'Acme' ? row[4] : row[5]}`),
    )
    expect(january.size).toBeGreaterThan(0)
    const lit = moreLinks.filter((line) => isShown(line)).map(getLinkKey)
    january.forEach((key) => expect(lit).toContain(key))
    expect(getBeamKeys(wrapper).some((key) => key.startsWith(`${moreId}->`))).toBe(true)
    act(() => getAnimation(wrapper).pause())
  })
})
