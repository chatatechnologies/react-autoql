import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import { TimeAnimationControl } from '../TimeAnimation'
import { getGroupMembership } from './networkGrouping'
import { REPLAY_FADED_NODE_OPACITY } from './networkReplay'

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

// Wallets in organizations, as in a real transfers query: 600 wallets, so it opens grouped by organization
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
const walletRows = Array.from({ length: walletCount * 2 }, (_, i) => {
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
const wallets = {
  columns: walletColumns,
  data: walletRows,
  networkColumnConfig: { sourceColumnIndex: 3, targetColumnIndex: 6, weightColumnIndex: 5 },
  numberColumnIndices: [5],
  visibleSeriesIndices: [5],
  stringColumnIndices: [3, 6],
}
const membership = getGroupMembership(
  walletRows,
  { sourceColumnIndex: 3, targetColumnIndex: 6 },
  { sourceColumnIndex: 4, targetColumnIndex: 7 },
)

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

const waitFor = async (wrapper, isDone) => {
  for (let waited = 0; waited < 3000 && !isDone(); waited += 25) {
    await wait()
  }
  wrapper.update()
}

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

const getNodes = (wrapper) => Array.from(wrapper.getDOMNode().querySelectorAll('circle.node'))
const getNode = (wrapper, id) => getNodes(wrapper).find((node) => node.__data__.id === id)
const getLink = (wrapper, source, target, className = 'visible-link') =>
  Array.from(wrapper.getDOMNode().querySelectorAll(`line.${className}`)).find(
    (line) => line.__data__.source.id === source && line.__data__.target.id === target,
  )
const getAnimation = (wrapper) => wrapper.find(TimeAnimationControl).prop('animation')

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
const clickLink = (wrapper, source, target) => {
  act(() => {
    getLink(wrapper, source, target, 'hover-layer').dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  wrapper.update()
}

// Focus dims with its own attributes (playback fades with `opacity`), so both show in an exported PNG
// Escape with the pointer over the chart (jsdom has no hover, so the chart's svg says it's hovered)
const pressEscapeOnChart = (wrapper) => {
  const chart = wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz')
  chart.matches = (selector) => selector === ':hover' || Element.prototype.matches.call(chart, selector)
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  delete chart.matches
}
const isDimmed = (element) =>
  element.classList.contains('node')
    ? element.hasAttribute('fill-opacity') && Number(element.getAttribute('fill-opacity')) < 1
    : element.hasAttribute('stroke-opacity') && Number(element.getAttribute('stroke-opacity')) < 1

// The groups open now, by their dashed rings
const getOpenGroupIds = (wrapper) =>
  Array.from(wrapper.getDOMNode().querySelectorAll('circle.network-open-group-ring')).map((ring) => ring.__data__.group)

const getPanel = () => document.querySelector('.network-transfers-panel')
const getPanelRows = () => Array.from(document.querySelectorAll('.network-transfers-row'))
const clickPanelButton = (wrapper, label) => {
  const button = Array.from(getPanel().querySelectorAll('button, .react-autoql-btn')).find(
    (element) => element.textContent.trim() === label || element.getAttribute('aria-label') === label,
  )
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  wrapper.update()
}

describe('ChataNetworkGraph: focus', () => {
  test('B1 clicking a node focuses it: it, its links and its counterparties stay bright, the rest dims', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick })
    getNodes(wrapper).forEach((node) => expect(isDimmed(node)).toBe(false))

    await clickNode(wrapper, 'Alice')
    ;['Alice', 'Bob', 'Carol'].forEach((id) => expect(isDimmed(getNode(wrapper, id))).toBe(false))
    ;['Dan', 'Erin'].forEach((id) => expect(isDimmed(getNode(wrapper, id))).toBe(true))
    expect(isDimmed(getLink(wrapper, 'Alice', 'Bob'))).toBe(false)
    expect(isDimmed(getLink(wrapper, 'Alice', 'Carol'))).toBe(false)
    expect(isDimmed(getLink(wrapper, 'Bob', 'Carol'))).toBe(true)
    expect(isDimmed(getLink(wrapper, 'Dan', 'Erin'))).toBe(true)
    expect(onChartClick).not.toHaveBeenCalled()
  })

  test('B2 Escape elsewhere on the page (another chart, a modal) leaves focus alone', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    wrapper.update()
    expect(isDimmed(getNode(wrapper, 'Dan'))).toBe(true)
  })

  test('B2 Escape and a background click clear focus', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    expect(isDimmed(getNode(wrapper, 'Dan'))).toBe(true)
    pressEscapeOnChart(wrapper)
    wrapper.update()
    expect(isDimmed(getNode(wrapper, 'Dan'))).toBe(false)
    expect(getPanel()).toBeNull()

    await clickNode(wrapper, 'Alice')
    expect(isDimmed(getNode(wrapper, 'Dan'))).toBe(true)
    const background = wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz > rect')
    act(() => {
      background.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    wrapper.update()
    getNodes(wrapper).forEach((node) => expect(isDimmed(node)).toBe(false))
    expect(getPanel()).toBeNull()
  })

  test('B2 focus and playback fading combine, and each clears on its own', async () => {
    const wrapper = await setup(people)
    // January: Dan has nothing, so playback fades him
    act(() => getAnimation(wrapper).goToFrame(0))
    await wait(400)
    const dan = () => getNode(wrapper, 'Dan')
    expect(dan().getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)

    // Unfocused too: both dim
    await clickNode(wrapper, 'Alice')
    expect(isDimmed(dan())).toBe(true)
    expect(dan().getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)

    // Clearing focus leaves playback's fading
    pressEscapeOnChart(wrapper)
    expect(isDimmed(dan())).toBe(false)
    expect(dan().getAttribute('opacity')).toBe(`${REPLAY_FADED_NODE_OPACITY}`)

    // Closing the timeline leaves focus
    await clickNode(wrapper, 'Alice')
    act(() => getAnimation(wrapper).exit())
    await wait(400)
    wrapper.update()
    expect(Number(dan().getAttribute('opacity') ?? 1)).toBe(1)
    expect(isDimmed(dan())).toBe(true)
  })

  test('B7 clicking a link focuses its two ends and lists the transfers between them', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick })
    clickLink(wrapper, 'Alice', 'Bob')
    expect(isDimmed(getNode(wrapper, 'Alice'))).toBe(false)
    expect(isDimmed(getNode(wrapper, 'Bob'))).toBe(false)
    expect(isDimmed(getNode(wrapper, 'Carol'))).toBe(true)
    expect(isDimmed(getLink(wrapper, 'Alice', 'Bob'))).toBe(false)
    expect(isDimmed(getLink(wrapper, 'Alice', 'Carol'))).toBe(true)
    expect(onChartClick).not.toHaveBeenCalled()
    const rows = getPanelRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('Bob')
    expect(rows[0].textContent).toContain('10')
  })
})

describe('ChataNetworkGraph: groups', () => {
  test('B3 grouped, a group node has an outer ring and its member count; ungrouped nodes have neither', async () => {
    const wrapper = await setup(wallets)
    const svg = wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz')
    ORGS.forEach((org) => {
      const node = getNode(wrapper, org)
      const ring = Array.from(svg.querySelectorAll('circle.network-group-ring')).find((r) => r.__data__.id === org)
      expect(ring).toBeDefined()
      // In the node's own role color
      expect(['#28A8E0', '#DC3545', '#28A745']).toContain(ring.getAttribute('stroke'))
      expect(Number(ring.getAttribute('r'))).toBeGreaterThan(Number(node.getAttribute('r')))
      const count = Array.from(svg.querySelectorAll('text.network-group-count')).find((t) => t.__data__.id === org)
      expect(count.textContent).toBe(`${membership.members.get(org).size}`)
      // Themed: a fill attribute for the exported PNG, and a class the stylesheet keeps in step with the theme
      expect(count.getAttribute('fill')).toBeTruthy()
      // Drawn outside the zoomed group, at a fixed size, so it's the same size on screen at any zoom
      expect(count.closest('.network-group-counts').parentNode).toBe(svg)
      expect(count.getAttribute('font-size')).toBeTruthy()
    })

    const ungrouped = await setup({ ...wallets, initialChartControls: { networkGroupBy: null } })
    expect(ungrouped.getDOMNode().querySelectorAll('circle.network-group-ring')).toHaveLength(0)
    expect(ungrouped.getDOMNode().querySelectorAll('text.network-group-count')).toHaveLength(0)
  })

  test('B4 D2 one click on a group focuses and opens it, moving nothing else; closing puts it back', async () => {
    const wrapper = await setup(wallets)
    const positionsOf = () =>
      new Map(getNodes(wrapper).map((node) => [node.__data__.id, [node.getAttribute('cx'), node.getAttribute('cy')]]))

    // One click opens it, and focuses it. Positions are read off the nodes the moment it's clicked (the layout
    // stops there).
    const before = getNodes(wrapper).map((node) => node.__data__)
    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))
    expect(getPanel()).not.toBeNull()
    expect(getPanel().textContent).toContain('Acme')
    // No Collapse button: closing the panel (×) collapses the group it's for
    expect(getPanel().textContent).not.toContain('Collapse')
    const acmeMembers = membership.members.get('Acme')
    const opened = positionsOf()
    expect(opened.has('Acme')).toBe(false)
    acmeMembers.forEach((member) => expect(opened.has(member)).toBe(true))
    ;['Globex', 'Initech', 'Umbrella'].forEach((org) => {
      const old = before.find((d) => d.id === org)
      expect(opened.get(org)).toEqual([`${old.x}`, `${old.y}`])
    })
    // A member's links go to the groups its counterparties are drawn as
    const memberLinks = Array.from(wrapper.getDOMNode().querySelectorAll('line.visible-link')).filter((line) =>
      acmeMembers.has(line.__data__.source.id),
    )
    expect(memberLinks.length).toBeGreaterThan(0)
    memberLinks.forEach((line) => {
      const target = line.__data__.target.id
      expect(acmeMembers.has(target) || ORGS.includes(target)).toBe(true)
    })
    expect(wrapper.getDOMNode().querySelectorAll('circle.network-open-group-ring')).toHaveLength(1)

    // A click on one of its members focuses the member, and leaves the group open
    const member = Array.from(acmeMembers).find((id) => getNode(wrapper, id))
    await clickNode(wrapper, member)
    await wait(30)
    wrapper.update()
    expect(getNode(wrapper, 'Acme')).toBeUndefined()
    expect(getNode(wrapper, member)).toBeDefined()
    expect(getPanel().textContent).toContain(member)

    // Clicking its dashed ring closes it, back where it was
    const ringHit = wrapper.getDOMNode().querySelector('circle.network-open-group-hit')
    act(() => {
      ringHit.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitFor(wrapper, () => !!getNode(wrapper, 'Acme'))
    const closed = positionsOf()
    expect(closed.size).toBe(4)
    ORGS.forEach((org) => {
      const old = before.find((d) => d.id === org)
      expect(closed.get(org)).toEqual([`${old.x}`, `${old.y}`])
    })
    expect(wrapper.getDOMNode().querySelectorAll('circle.network-open-group-ring')).toHaveLength(0)
  })

  test('K1 opening a group closes any other open group, back where it was; nothing else moves', async () => {
    const wrapper = await setup(wallets)
    const before = new Map(getNodes(wrapper).map((node) => [node.__data__.id, node.__data__]))
    const placeOf = (id) => [getNode(wrapper, id).getAttribute('cx'), getNode(wrapper, id).getAttribute('cy')]
    const placeBefore = (id) => [`${before.get(id).x}`, `${before.get(id).y}`]
    await clickNode(wrapper, 'Globex')
    await waitFor(wrapper, () => !getNode(wrapper, 'Globex'))
    expect(getOpenGroupIds(wrapper)).toEqual(['Globex'])

    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme') && !!getNode(wrapper, 'Globex'))
    // Only Acme is open, Globex is back where it was, and nothing else has moved
    expect(getOpenGroupIds(wrapper)).toEqual(['Acme'])
    expect(placeOf('Globex')).toEqual(placeBefore('Globex'))
    ;['Initech', 'Umbrella'].forEach((org) => expect(placeOf(org)).toEqual(placeBefore(org)))
    const acmeMembers = membership.members.get('Acme')
    membership.members.get('Globex').forEach((id) => {
      if (!acmeMembers.has(id)) {
        expect(getNode(wrapper, id)).toBeUndefined()
      }
    })
    expect(getNodes(wrapper).some((node) => acmeMembers.has(node.__data__.id))).toBe(true)
    expect(getPanel().textContent).toContain('Acme')
  })

  test('K2 clicking a link between two groups opens both (closing others), focuses it and lists the transfers between their members', async () => {
    const wrapper = await setup(wallets)
    const before = new Map(getNodes(wrapper).map((node) => [node.__data__.id, node.__data__]))
    const placeOf = (id) => [getNode(wrapper, id).getAttribute('cx'), getNode(wrapper, id).getAttribute('cy')]
    const placeBefore = (id) => [`${before.get(id).x}`, `${before.get(id).y}`]
    await clickNode(wrapper, 'Initech')
    await waitFor(wrapper, () => !getNode(wrapper, 'Initech'))

    // A link between two other organizations
    const link = Array.from(wrapper.getDOMNode().querySelectorAll('line.hover-layer')).find((line) => {
      const { source, target } = line.__data__
      return (
        source.id !== target.id &&
        ['Acme', 'Globex', 'Umbrella'].includes(source.id) &&
        ['Acme', 'Globex', 'Umbrella'].includes(target.id)
      )
    })
    expect(link).toBeDefined()
    const source = link.__data__.source.id
    const target = link.__data__.target.id
    const other = ['Acme', 'Globex', 'Umbrella'].find((org) => org !== source && org !== target)
    clickLink(wrapper, source, target)
    await waitFor(
      wrapper,
      () => !getNode(wrapper, source) && !getNode(wrapper, target) && !!getNode(wrapper, 'Initech'),
    )

    // Both ends are open, Initech is closed back where it was, and the other organization hasn't moved
    expect(getOpenGroupIds(wrapper).sort()).toEqual([source, target].sort())
    expect(placeOf('Initech')).toEqual(placeBefore('Initech'))
    expect(placeOf(other)).toEqual(placeBefore(other))

    // The link stays focused: the panel lists the transfers from the one's members to the other's
    const expected = wallets.data.filter((row) => row[4] === source && row[7] === target)
    expect(expected.length).toBeGreaterThan(0)
    expect(document.querySelector('.network-transfers-title').textContent).toBe(`${source} → ${target}`)
    expect(document.querySelector('.network-transfers-subtitle').textContent).toContain(`${expected.length} transfer`)
    const rows = getPanelRows()
    expect(rows).toHaveLength(Math.min(expected.length, 200))
    const targetMembers = membership.members.get(target)
    rows.forEach((row) => {
      const counterparty = row.querySelector('.network-transfers-counterparty').textContent
      expect(counterparty.startsWith('→ ')).toBe(true)
      expect(targetMembers.has(counterparty.slice(2))).toBe(true)
    })
    // What's between them stays bright; the other organization dims
    expect(isDimmed(getNode(wrapper, other))).toBe(true)
    const between = Array.from(wrapper.getDOMNode().querySelectorAll('line.visible-link')).filter(
      (line) =>
        membership.members.get(source).has(line.__data__.source.id) && targetMembers.has(line.__data__.target.id),
    )
    expect(between.length).toBeGreaterThan(0)
    between.forEach((line) => expect(isDimmed(line)).toBe(false))

    // The panel's close collapses both, back where they were
    clickPanelButton(wrapper, 'Close')
    await waitFor(wrapper, () => !!getNode(wrapper, source) && !!getNode(wrapper, target))
    expect(getPanel()).toBeNull()
    expect(getOpenGroupIds(wrapper)).toEqual([])
    ;[source, target, 'Initech', other].forEach((org) => expect(placeOf(org)).toEqual(placeBefore(org)))
  })

  test("D3 an open group's ring draws no focus outline (a square border) when clicked, like the other elements", async () => {
    const wrapper = await setup(wallets)
    // However many clicks it takes to open
    for (let clicks = 0; clicks < 2 && getNode(wrapper, 'Acme'); clicks++) {
      await clickNode(wrapper, 'Acme')
      await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))
    }
    const ringHit = wrapper.getDOMNode().querySelector('circle.network-open-group-hit')
    expect(ringHit).not.toBeNull()
    expect(ringHit.style.outline).toBe('none')
  })

  test('B4 an open group closes from the panel too, and plays over time with beams on its members', async () => {
    const wrapper = await setup({ ...wallets, initialChartControls: { timeAnimation: { grouping: 'MONTH' } } })
    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))

    act(() => getAnimation(wrapper).play())
    wrapper.update()
    await wait(50)
    const beamKeys = Array.from(wrapper.getDOMNode().querySelectorAll('g.network-replay-beam')).map(
      (beam) => beam.__data__.key,
    )
    const acmeMembers = membership.members.get('Acme')
    expect(beamKeys.some((key) => acmeMembers.has(key.split('->')[0]))).toBe(true)
    act(() => getAnimation(wrapper).pause())

    // Closing the panel collapses the group it's for
    clickPanelButton(wrapper, 'Close')
    await waitFor(wrapper, () => !!getNode(wrapper, 'Acme'))
    expect(getNodes(wrapper)).toHaveLength(4)
  })
})

describe('ChataNetworkGraph: beams while something is focused', () => {
  const getBeamKeys = (wrapper) =>
    Array.from(wrapper.getDOMNode().querySelectorAll('g.network-replay-beam')).map((beam) => beam.__data__.key)

  test("K12 beams run only on the focused node's links, and on every link again once focus is cleared", async () => {
    // Played slowly (a period every 2.8s), so the period doesn't move on while it's checked
    const wrapper = await setup({
      ...people,
      initialChartControls: { timeAnimation: { grouping: 'MONTH', speed: 0.25 } },
    })
    // Played from February on into March: Bob → Carol and Dan → Erin
    act(() => getAnimation(wrapper).goToFrame(1))
    act(() => getAnimation(wrapper).play())
    for (let waited = 0; waited < 8000 && getAnimation(wrapper).frameIndex !== 2; waited += 25) {
      await wait()
      wrapper.update()
    }
    wrapper.update()
    await wait(50)
    expect(getAnimation(wrapper).frameIndex).toBe(2)
    expect(getBeamKeys(wrapper).sort()).toEqual(['Bob->Carol', 'Dan->Erin'])

    // Focusing Dan part way through the period: only his link keeps its beam, straight away
    await clickNode(wrapper, 'Dan')
    await wait(50)
    expect(getAnimation(wrapper).frameIndex).toBe(2)
    expect(getBeamKeys(wrapper)).toEqual(['Dan->Erin'])

    // Focus cleared: the other link's beam is back
    pressEscapeOnChart(wrapper)
    wrapper.update()
    await wait(50)
    expect(getAnimation(wrapper).frameIndex).toBe(2)
    expect(getBeamKeys(wrapper).sort()).toEqual(['Bob->Carol', 'Dan->Erin'])
    act(() => getAnimation(wrapper).pause())
  }, 30000)
})

describe('ChataNetworkGraph: transfers panel', () => {
  test("B5 lists the focused node's transfers, newest first", async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    expect(getPanel()).not.toBeNull()
    const rows = getPanelRows()
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('Carol')
    expect(rows[0].textContent).toContain('5')
    expect(rows[1].textContent).toContain('Bob')
    expect(rows[1].textContent).toContain('10')
    expect(getPanel().textContent).not.toContain('Showing')
  })

  test('B5 caps the list, saying how many there are', async () => {
    const data = Array.from({ length: 250 }, (_, i) => [
      'Hub',
      `Spoke ${i % 50}`,
      new Date(Date.UTC(2024, 0, 1 + (i % 28), i % 24)).toISOString(),
      i + 1,
    ])
    const wrapper = await setup({ ...people, data })
    await clickNode(wrapper, 'Hub')
    expect(getPanelRows()).toHaveLength(200)
    expect(getPanel().textContent).toContain('Showing 200 of 250')
  })

  test("B5 while a period is shown, lists only that period's transfers", async () => {
    const wrapper = await setup(people)
    act(() => getAnimation(wrapper).goToFrame(2))
    wrapper.update()
    await clickNode(wrapper, 'Bob')
    const rows = getPanelRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('Carol')
  })

  test('hovering a transfer lights up its link', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    const row = wrapper.find('.network-transfers-row').at(0)
    row.simulate('mouseenter')
    expect(getLink(wrapper, 'Alice', 'Carol').classList.contains('network-link-lit')).toBe(true)
    row.simulate('mouseleave')
    expect(getLink(wrapper, 'Alice', 'Carol').classList.contains('network-link-lit')).toBe(false)
  })
})

describe('ChataNetworkGraph: Drill down', () => {
  test('B6 a node drills down as a click used to: on its column, or either column for both roles', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick })
    await clickNode(wrapper, 'Alice')
    clickPanelButton(wrapper, 'Drill down')
    const row = [null, null, null, null]
    row[0] = 'Alice'
    expect(onChartClick).toHaveBeenLastCalledWith({
      row,
      columnIndex: 0,
      columns: people.columns,
      stringColumnIndex: 0,
      activeKey: 'node-Alice',
    })

    await clickNode(wrapper, 'Bob')
    clickPanelButton(wrapper, 'Drill down')
    expect(onChartClick).toHaveBeenLastCalledWith({
      stringColumnIndices: [0, 1],
      rows: [
        ['Bob', null, null, null],
        [null, 'Bob', null, null],
      ],
      columns: people.columns,
      activeKey: 'node-Bob',
      useOrLogic: true,
    })
  })

  test('B6 with drilldowns turned off, the panel has no Drill down button', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick, autoQLConfig: { enableDrilldowns: false } })
    await clickNode(wrapper, 'Alice')
    expect(getPanel()).not.toBeNull()
    expect(getPanel().textContent).not.toContain('Drill down')
  })

  // A drag still going when the chart goes (eg. a dashboard tile refreshed) leaves no listeners on the window
  test('B6 unmounting mid-drag removes the panel drag listeners', async () => {
    const removed = jest.spyOn(window, 'removeEventListener')
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    const header = getPanel().querySelector('.network-transfers-header')
    act(() => {
      header.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
    })
    removed.mockClear()
    act(() => wrapper.unmount())
    mounted.splice(mounted.indexOf(wrapper), 1)
    const removedTypes = removed.mock.calls.map(([type]) => type)
    removed.mockRestore()
    expect(removedTypes).toEqual(expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel']))
  })

  test('B6 a link drills down on its two ends, limited to the period shown', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick })
    clickLink(wrapper, 'Alice', 'Bob')
    clickPanelButton(wrapper, 'Drill down')
    expect(onChartClick).toHaveBeenLastCalledWith({
      stringColumnIndices: [0, 1],
      rows: [
        ['Alice', null, null, null],
        [null, 'Bob', null, null],
      ],
      columns: people.columns,
      extraFilters: undefined,
      activeKey: 'link-Alice-Bob',
    })

    act(() => getAnimation(wrapper).goToFrame(2))
    wrapper.update()
    clickLink(wrapper, 'Bob', 'Carol')
    clickPanelButton(wrapper, 'Drill down')
    expect(onChartClick).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stringColumnIndices: [0, 1],
        extraFilters: [expect.objectContaining({ name: 'tx.date', operator: 'between' })],
      }),
    )
  })

  test('B6 a group drills down on the group column, a member on the member column', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...wallets, onChartClick })
    // One click focuses and opens it; the panel still drills down on the group
    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))
    clickPanelButton(wrapper, 'Drill down')
    let call = onChartClick.mock.calls[onChartClick.mock.calls.length - 1][0]
    expect(call.stringColumnIndices).toEqual([4, 7])
    expect(call.rows[0][4]).toBe('Acme')
    expect(call.rows[1][7]).toBe('Acme')

    // Then a sender wallet in it: on the sender wallet column
    await clickNode(wrapper, 'S 0')
    clickPanelButton(wrapper, 'Drill down')
    call = onChartClick.mock.calls[onChartClick.mock.calls.length - 1][0]
    expect(call.stringColumnIndex).toBe(3)
    expect(call.row[3]).toBe('S 0')

    // A link from that wallet to an organization: the wallet's column and the organization's
    const link = Array.from(wrapper.getDOMNode().querySelectorAll('line.hover-layer')).find(
      (line) => line.__data__.source.id === 'S 0' && ORGS.includes(line.__data__.target.id),
    )
    act(() => {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    wrapper.update()
    clickPanelButton(wrapper, 'Drill down')
    call = onChartClick.mock.calls[onChartClick.mock.calls.length - 1][0]
    expect(call.stringColumnIndices).toEqual([3, 7])
    expect(call.rows[0][3]).toBe('S 0')
    expect(call.rows[1][7]).toBe(link.__data__.target.id)
  })
})

describe('ChataNetworkGraph: transfers panel buttons', () => {
  const getPanelButton = (label) =>
    Array.from(getPanel().querySelectorAll('button')).find(
      (button) => button.textContent.trim() === label || button.getAttribute('aria-label') === label,
    )
  const openGroupIds = (wrapper) =>
    Array.from(wrapper.getDOMNode().querySelectorAll('circle.network-open-group-ring')).map(
      (ring) => ring.__data__.group,
    )

  test('G1 the close button closes the panel and clears focus', async () => {
    const wrapper = await setup(people)
    await clickNode(wrapper, 'Alice')
    expect(getNodes(wrapper).some(isDimmed)).toBe(true)
    expect(getPanelButton('Close')).toBeDefined()
    clickPanelButton(wrapper, 'Close')
    await wait()
    expect(getPanel()).toBeNull()
    expect(getNodes(wrapper).some(isDimmed)).toBe(false)
  })

  test("G2 closing an open group's panel collapses it; a member's leaves it open", async () => {
    const wrapper = await setup(wallets)
    const before = getNodes(wrapper).map((node) => node.__data__)
    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))
    expect(openGroupIds(wrapper)).toEqual(['Acme'])

    // A member's panel: the group stays open
    const member = Array.from(membership.members.get('Acme')).find((id) => getNode(wrapper, id))
    await clickNode(wrapper, member)
    expect(getPanel().textContent).toContain(member)
    clickPanelButton(wrapper, 'Close')
    await wait(50)
    wrapper.update()
    expect(getPanel()).toBeNull()
    expect(getNode(wrapper, member)).toBeDefined()
    expect(openGroupIds(wrapper)).toEqual(['Acme'])

    // The open group's own panel: it collapses, back where it was (opening Initech closed Acme)
    await clickNode(wrapper, 'Initech')
    await waitFor(wrapper, () => !getNode(wrapper, 'Initech') && !!getNode(wrapper, 'Acme'))
    expect(openGroupIds(wrapper)).toEqual(['Initech'])
    clickPanelButton(wrapper, 'Close')
    await waitFor(wrapper, () => !!getNode(wrapper, 'Initech'))
    expect(getPanel()).toBeNull()
    const initech = before.find((d) => d.id === 'Initech')
    expect([getNode(wrapper, 'Initech').getAttribute('cx'), getNode(wrapper, 'Initech').getAttribute('cy')]).toEqual([
      `${initech.x}`,
      `${initech.y}`,
    ])
    membership.members.get('Initech').forEach((id) => expect(getNode(wrapper, id)).toBeUndefined())
    expect(openGroupIds(wrapper)).toEqual([])
    expect(getNodes(wrapper).some(isDimmed)).toBe(false)
  })

  test('K11 Drill down closes the panel, keeping the focus; a click on the node opens it again', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ ...people, onChartClick })
    await clickNode(wrapper, 'Alice')
    expect(getPanel()).not.toBeNull()
    clickPanelButton(wrapper, 'Drill down')
    await wait(50)
    wrapper.update()
    expect(onChartClick).toHaveBeenCalledTimes(1)
    // The drilldown opens with no panel over it
    expect(getPanel()).toBeNull()
    // Alice is still focused
    ;['Alice', 'Bob', 'Carol'].forEach((id) => expect(isDimmed(getNode(wrapper, id))).toBe(false))
    ;['Dan', 'Erin'].forEach((id) => expect(isDimmed(getNode(wrapper, id))).toBe(true))

    await clickNode(wrapper, 'Alice')
    expect(getPanel()).not.toBeNull()
    expect(getPanel().textContent).toContain('Alice')
  })

  test("G3 Drill down and Close are library Buttons (no Collapse), and a press on one doesn't start a drag", async () => {
    const wrapper = await setup({ ...wallets, onChartClick: jest.fn(), chartTooltipID: 'chart-tooltip' })
    await clickNode(wrapper, 'Acme')
    await waitFor(wrapper, () => !getNode(wrapper, 'Acme'))
    const drillDown = getPanelButton('Drill down')
    const close = getPanelButton('Close')
    expect(getPanelButton('Collapse')).toBeUndefined()
    ;[drillDown, close].forEach((button) => {
      expect(button.getAttribute('data-test')).toBe('react-autoql-btn')
      expect(button.classList.contains('react-autoql-btn-small')).toBe(true)
    })
    expect(drillDown.classList.contains('react-autoql-btn-primary')).toBe(true)
    // Icon only, named and with a tooltip
    expect(close.classList.contains('icon-only')).toBe(true)
    expect(close.getAttribute('aria-label')).toBe('Close')
    expect(close.getAttribute('data-tooltip-html')).toBe('Close')
    expect(close.querySelector('.react-autoql-icon, svg')).not.toBeNull()
    expect(close.textContent.trim()).toBe('')
    // A drag starts by taking the press (preventDefault); a press on a button leaves it alone
    const press = (target) =>
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    ;[drillDown, close, close.querySelector('svg') || close].forEach((target) => {
      let taken
      act(() => {
        taken = !press(target)
      })
      act(() => {
        window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
      })
      expect(taken).toBe(false)
    })
    let headerTaken
    act(() => {
      headerTaken = !press(getPanel().querySelector('.network-transfers-header'))
    })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    })
    expect(headerTaken).toBe(true)
  })

  test('G4 only the panel draws its outline: the popover around it has no border, shadow or background', async () => {
    // The real stylesheets, in the order the library loads them (the popover's, then the chart's)
    // (Compiled by the sass CLI: its API refuses to run in jsdom)
    const { execFileSync } = require('child_process')
    const path = require('path')
    const style = document.createElement('style')
    style.textContent = ['../../Popover/Popover.scss', './ChataNetworkGraph.scss']
      .map((file) =>
        execFileSync(
          process.execPath,
          [
            path.join(__dirname, '../../../../node_modules/sass/sass.js'),
            '--no-source-map',
            path.join(__dirname, file),
          ],
          {
            encoding: 'utf8',
          },
        ),
      )
      .join('\n')
    document.head.appendChild(style)
    try {
      const wrapper = await setup(people)
      await clickNode(wrapper, 'Alice')
      const panel = getPanel()
      const container = panel.closest('.react-tiny-popover-container')
      const content = panel.closest('.popover-container-content')
      ;[container, content].forEach((element) => {
        const computed = window.getComputedStyle(element)
        ;['Top', 'Right', 'Bottom', 'Left'].forEach((side) =>
          expect(['', 'none', 'hidden']).toContain(computed[`border${side}Style`]),
        )
        expect(['', 'none']).toContain(computed.boxShadow)
        expect(['', 'transparent', 'rgba(0, 0, 0, 0)']).toContain(computed.backgroundColor)
      })
      expect(window.getComputedStyle(panel).borderRadius).toBe('6px')
    } finally {
      style.remove()
    }
  })
})
