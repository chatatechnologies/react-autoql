import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import ChataNetworkGraph from './ChataNetworkGraph'
import { TimeAnimationControl, TimeAnimationTimeline } from '../TimeAnimation'
import { REPLAY_FADE_DURATION, REPLAY_FADED_NODE_OPACITY, REPLAY_FADED_OPACITY } from './networkReplay'

const sender = { name: 'tx.sender', display_name: 'Sender', type: 'STRING', is_visible: true }
const receiver = { name: 'tx.receiver', display_name: 'Receiver', type: 'STRING', is_visible: true }
const date = { name: 'tx.date', display_name: 'Date', type: 'DATE', precision: 'DAY', is_visible: true }
const amount = { name: 'tx.amount', display_name: 'Amount', type: 'DOLLAR_AMT', is_visible: true }
const columns = [sender, receiver, date, amount]

// January: Alice → Bob 10, Alice → Carol 5. February: nothing. March: Bob → Carol 7, Dan → Erin 2.
const data = [
  ['Alice', 'Bob', '2024-01-10T00:00:00.000Z', 10],
  ['Alice', 'Carol', '2024-01-20T00:00:00.000Z', 5],
  ['Bob', 'Carol', '2024-03-02T00:00:00.000Z', 7],
  ['Dan', 'Erin', '2024-03-05T00:00:00.000Z', 2],
]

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
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.matchMedia
})

// The graph is drawn on an animation frame after mounting
const setup = async (props = {}) => {
  let wrapper
  await act(async () => {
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
          initialChartControls={{ timeAnimation: { grouping: 'MONTH' } }}
          chartTooltipID='chart-tooltip'
          {...props}
        />
      </svg>,
    )
    // Until the graph is drawn, which can take longer while other tests are running
    for (let waited = 0; waited < 2000 && !wrapper.getDOMNode().querySelector('circle.node'); waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  })
  wrapper.update()
  mounted.push(wrapper)
  return wrapper
}

const getAnimation = (wrapper) => wrapper.find(TimeAnimationControl).prop('animation')

const act$ = (wrapper, callback) => {
  act(() => {
    callback(getAnimation(wrapper))
  })
  wrapper.update()
}

const getNode = (wrapper, name) =>
  Array.from(wrapper.getDOMNode().querySelectorAll('circle.node')).find((node) => node.__data__.id === name)
const getLink = (wrapper, source, target, className = 'visible-link') =>
  Array.from(wrapper.getDOMNode().querySelectorAll(`line.${className}`)).find(
    (line) => line.__data__.source.id === source && line.__data__.target.id === target,
  )
// A click on a link focuses it; its transfers panel drills down
const focusLinkAndDrillDown = (wrapper, source, target) => {
  act(() => {
    getLink(wrapper, source, target, 'hover-layer').dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const button = Array.from(document.querySelectorAll('.network-transfers-panel .react-autoql-btn')).find(
    (element) => element.textContent.trim() === 'Drill down',
  )
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
// Links and nodes fade in and out over a moment
const waitForFade = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, REPLAY_FADE_DURATION + 100))
  })
}
const showPeriod = async (wrapper, frameIndex) => {
  act$(wrapper, (animation) => animation.goToFrame(frameIndex))
  await waitForFade()
}

// Nodes fade a little less than links
const isFaded = (element) =>
  element.getAttribute('opacity') ===
  `${element.classList.contains('node') ? REPLAY_FADED_NODE_OPACITY : REPLAY_FADED_OPACITY}`

describe('ChataNetworkGraph time animation', () => {
  test('with a date column, can be played over time, opening on all of the data', async () => {
    const wrapper = await setup()
    const animation = getAnimation(wrapper)
    expect(animation.columnOptionIndices).toEqual([2])
    expect(animation.settings.columnIndex).toBe(2)
    expect(animation.isAvailable).toBe(true)
    expect(animation.isActive).toBe(false)
    expect(wrapper.find(TimeAnimationTimeline).exists()).toBe(false)
    expect(isFaded(getLink(wrapper, 'Dan', 'Erin'))).toBe(false)
  })

  test('a date string column is not offered, so there is no play control', async () => {
    const month = { ...date, type: 'DATE_STRING', precision: 'MONTH_NAME' }
    const wrapper = await setup({
      columns: [sender, receiver, month, amount],
      data: data.map((row, i) => [row[0], row[1], ['January', 'March'][i % 2], row[3]]),
    })
    expect(getAnimation(wrapper).columnOptionIndices).toEqual([])
    expect(wrapper.find('g.time-animation-control').exists()).toBe(false)
  })

  test('with only a number column to step through, play is off until it is picked', async () => {
    const round = { name: 'tx.round', display_name: 'Round', type: 'QUANTITY', is_visible: true }
    const wrapper = await setup({
      columns: [sender, receiver, round, amount],
      data: data.map((row, i) => [row[0], row[1], (i % 2) + 1, row[3]]),
    })
    expect(getAnimation(wrapper).columnOptionIndices).toEqual([2])
    expect(getAnimation(wrapper).isAvailable).toBe(false)

    act$(wrapper, (animation) => animation.updateSettings({ columnIndex: 2 }))
    expect(getAnimation(wrapper).isAvailable).toBe(true)
  })

  test("the nodes and weight aren't offered as the time to play over", async () => {
    const units = { name: 'tx.units', display_name: 'Units', type: 'QUANTITY', is_visible: true }
    const wrapper = await setup({ columns: [...columns, units], data: data.map((row) => [...row, 1]) })
    expect(getAnimation(wrapper).columnOptionIndices).toEqual([2, 4])
  })

  test('a period draws its own links and nodes in full and fades the rest, without rebuilding the graph', async () => {
    const wrapper = await setup()
    const aliceBefore = getNode(wrapper, 'Alice')

    await showPeriod(wrapper, 0)
    expect(wrapper.find(TimeAnimationTimeline).prop('frameIndex')).toBe(0)
    expect(isFaded(getLink(wrapper, 'Alice', 'Bob'))).toBe(false)
    expect(isFaded(getLink(wrapper, 'Alice', 'Carol'))).toBe(false)
    expect(isFaded(getLink(wrapper, 'Bob', 'Carol'))).toBe(true)
    expect(isFaded(getLink(wrapper, 'Dan', 'Erin'))).toBe(true)
    expect(isFaded(getNode(wrapper, 'Alice'))).toBe(false)
    expect(isFaded(getNode(wrapper, 'Dan'))).toBe(true)

    // February has nothing in it
    await showPeriod(wrapper, 1)
    expect(Array.from(wrapper.getDOMNode().querySelectorAll('line.visible-link')).every(isFaded)).toBe(true)

    await showPeriod(wrapper, 2)
    expect(isFaded(getLink(wrapper, 'Alice', 'Bob'))).toBe(true)
    expect(isFaded(getLink(wrapper, 'Bob', 'Carol'))).toBe(false)
    expect(isFaded(getNode(wrapper, 'Alice'))).toBe(true)
    expect(isFaded(getNode(wrapper, 'Erin'))).toBe(false)

    // Restyled in place: the same elements, not a new graph
    expect(getNode(wrapper, 'Alice')).toBe(aliceBefore)

    act(() => {
      wrapper.find(TimeAnimationTimeline).prop('onClose')()
    })
    wrapper.update()
    await waitForFade()
    expect(Array.from(wrapper.getDOMNode().querySelectorAll('circle.node, line.visible-link')).some(isFaded)).toBe(
      false,
    )
  })

  // Only Fit to screen moves the graph once it's drawn
  test('playing, stepping through and closing the timeline leave the graph where it is', async () => {
    const wrapper = await setup()
    // While the layout first settles, the graph zooms itself to keep everything in view. That's part of
    // drawing it, not playback, so it's switched off here the way the graph does once someone pans or zooms.
    window.initialZooming = false
    const getPosition = () =>
      wrapper.getDOMNode().querySelector('svg.react-autoql-network-viz > g').getAttribute('transform')
    const position = getPosition()

    act$(wrapper, (animation) => animation.play())
    expect(getPosition()).toBe(position)
    await showPeriod(wrapper, 2)
    expect(getPosition()).toBe(position)
    act$(wrapper, (animation) => animation.pause())
    act(() => {
      wrapper.find(TimeAnimationTimeline).prop('onClose')()
    })
    wrapper.update()
    expect(getPosition()).toBe(position)
  })

  test('links and nodes fade in and out smoothly rather than jumping', async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    // Dan is on his way out, not there at once
    const dan = getNode(wrapper, 'Dan')
    expect(Number(dan.getAttribute('opacity'))).toBe(1)
    expect(Object.keys(dan.__transition || {})).toHaveLength(1)
    await waitForFade()
    expect(isFaded(dan)).toBe(true)
  })

  test('with reduced motion, links and nodes change at once', async () => {
    window.matchMedia = (query) => ({ matches: query.includes('reduce') })
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(isFaded(getNode(wrapper, 'Dan'))).toBe(true)
  })

  test('a running total keeps earlier periods in full and fades only what is still to come', async () => {
    const wrapper = await setup({
      initialChartControls: { timeAnimation: { grouping: 'MONTH', cumulative: true } },
    })
    await showPeriod(wrapper, 1)
    expect(isFaded(getLink(wrapper, 'Alice', 'Bob'))).toBe(false)
    expect(isFaded(getLink(wrapper, 'Bob', 'Carol'))).toBe(true)
    expect(wrapper.find(TimeAnimationTimeline).prop('series')[0].values).toEqual([15, 15, 24])
  })

  // Written when the pointer arrives, as react-tooltip reads it then
  const hover = (element) => {
    act(() => {
      element.dispatchEvent(new Event('pointerenter'))
    })
    return element.getAttribute('data-tooltip-html')
  }

  test('tooltips are written when the pointer reaches a node or link, not for all of them up front', async () => {
    const wrapper = await setup()
    const link = getLink(wrapper, 'Alice', 'Bob', 'hover-layer')
    expect(link.hasAttribute('data-tooltip-html')).toBe(false)
    expect(getNode(wrapper, 'Dan').hasAttribute('data-tooltip-html')).toBe(false)
    expect(hover(link)).toContain('Alice → Bob')
    expect(hover(getNode(wrapper, 'Dan'))).toContain('<strong>Dan</strong>')
  })

  // Playing on, each running total is the one before plus the new period, not every row so far counted again
  test('a running total played period by period adds up the same as counting every row so far', async () => {
    const wrapper = await setup({
      initialChartControls: { timeAnimation: { grouping: 'MONTH', cumulative: true } },
      data: [...data, ['Alice', 'Bob', '2024-03-09T00:00:00.000Z', 4]],
    })
    act$(wrapper, (animation) => animation.goToFrame(0))
    act$(wrapper, (animation) => animation.goToFrame(1))
    act$(wrapper, (animation) => animation.goToFrame(2))
    // Alice → Bob: 10 in January and 4 in March
    expect(hover(getLink(wrapper, 'Alice', 'Bob', 'hover-layer'))).toContain('$14.00')
    expect(hover(getNode(wrapper, 'Carol'))).toContain('Total Records: 2')
  })

  test('when hundreds of links and nodes change at once, they change straight away rather than fading', async () => {
    // 300 pairs in January and nothing in February: 900 links and nodes fade out at once
    const pairs = Array.from({ length: 300 }, (_, i) => [`From ${i}`, `To ${i}`, '2024-01-10T00:00:00.000Z', 1])
    // Every node shown: more than the 500 largest shown by default
    const wrapper = await setup({
      data: [...pairs, ['Zed', 'Yan', '2024-02-10T00:00:00.000Z', 1]],
      initialChartControls: { timeAnimation: { grouping: 'MONTH' }, networkMaxNodes: null },
    })
    act$(wrapper, (animation) => animation.goToFrame(0))
    act$(wrapper, (animation) => animation.goToFrame(1))
    const from = getNode(wrapper, 'From 0')
    expect(isFaded(from)).toBe(true)
    expect(Object.keys(from.__transition || {})).toHaveLength(0)
  })

  test("tooltips give the period's numbers while a period is shown", async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    const linkTooltip = hover(getLink(wrapper, 'Alice', 'Bob', 'hover-layer'))
    expect(linkTooltip).toContain('<strong>January 2024</strong>')
    expect(linkTooltip).toContain('$10.00')
    expect(hover(getNode(wrapper, 'Dan'))).toContain('Total Records: 0')
  })

  test('the tooltip showing changes with the period', async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    const node = getNode(wrapper, 'Dan')
    expect(hover(node)).toContain('Total Records: 0')
    act$(wrapper, (animation) => animation.goToFrame(2))
    expect(node.getAttribute('data-tooltip-html')).toContain('March 2024')
    expect(node.getAttribute('data-tooltip-html')).toContain('Total Records: 1')
  })

  test('only links and nodes that change between periods are faded', async () => {
    const wrapper = await setup()
    await showPeriod(wrapper, 0)
    // Dan is faded in January and stays faded in February, so no fade is started on him; Alice fades out
    act$(wrapper, (animation) => animation.goToFrame(1))
    const isFading = (element) => Object.keys(element.__transition || {}).length > 0
    expect(isFading(getNode(wrapper, 'Dan'))).toBe(false)
    expect(isFading(getNode(wrapper, 'Alice'))).toBe(true)
    await waitForFade()
    expect(isFaded(getNode(wrapper, 'Dan'))).toBe(true)
    expect(isFaded(getNode(wrapper, 'Alice'))).toBe(true)
  })

  // Without restyling every link each time the zoom changes
  test("the links' hover area stays the same width on screen at any zoom", async () => {
    const wrapper = await setup()
    expect(getLink(wrapper, 'Alice', 'Bob', 'hover-layer').getAttribute('vector-effect')).toBe('non-scaling-stroke')
  })

  // On a chart wide enough for the rose's timeline to go beside it
  test('the timeline runs along the bottom, clear of the buttons, however wide the chart', async () => {
    const wrapper = await setup({ width: 1200, height: 500 })
    act$(wrapper, (animation) => animation.goToFrame(0))
    const timeline = wrapper.find(TimeAnimationTimeline)
    expect(timeline.prop('x')).toBe(0)
    expect(timeline.prop('y') + timeline.prop('height')).toBe(500)
    // Up to the button column, 37px in from the right
    expect(timeline.prop('width')).toBe(1200 - 37 - 10)
  })

  test('the graph fades out under the timeline, with no box edge, and stays clickable there', async () => {
    const wrapper = await setup({ width: 1200, height: 500 })
    act$(wrapper, (animation) => animation.goToFrame(0))
    const scrim = wrapper.getDOMNode().querySelector('rect.network-replay-timeline-scrim')
    const gradient = wrapper.getDOMNode().querySelector(scrim.getAttribute('fill').slice(4, -1))
    const opacities = Array.from(gradient.querySelectorAll('stop')).map((stop) =>
      Number(stop.getAttribute('stop-opacity')),
    )
    expect(opacities[0]).toBe(0)
    expect(opacities[opacities.length - 1]).toBeGreaterThan(0.9)
    // Starts above the timeline and runs to the bottom, across the whole chart
    const timeline = wrapper.find(TimeAnimationTimeline)
    expect(Number(scrim.getAttribute('y'))).toBeLessThan(timeline.prop('y'))
    // Past the bottom edge, so no sliver of graph shows below it
    expect(Number(scrim.getAttribute('y')) + Number(scrim.getAttribute('height'))).toBeGreaterThan(500)
    expect(scrim.getAttribute('width')).toBe('1200')
    expect(scrim.style.pointerEvents).toBe('none')
  })

  test("the timeline's axis is titled with what's being stepped through", async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    expect(wrapper.find('text.time-animation-timeline-axis-title').text()).toBe('Date')
  })

  test("the timeline shows each period's total weight", async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.goToFrame(0))
    const [series] = wrapper.find(TimeAnimationTimeline).prop('series')
    expect(series.label).toBe('Amount')
    expect(series.values).toEqual([15, 0, 9])
  })

  const getBeams = (wrapper) => wrapper.getDOMNode().querySelectorAll('g.network-replay-beam')

  // Each step is checked well inside the first period's 700ms, so playback doesn't move on underneath it
  test('while playing, a beam of light runs along each link in the period', async () => {
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.play())
    const beams = getBeams(wrapper)
    expect(Array.from(beams).map((beam) => beam.__data__.key)).toEqual(['Alice->Bob', 'Alice->Carol'])
    // Left out of exported PNGs, which don't get the stylesheet that shows them
    expect(beams[0].getAttribute('opacity')).toBe('0')
    // A halo, a core and a glowing head, the lines shaded by the beam's own gradient
    const [beam] = beams
    expect(beam.querySelector('.network-replay-beam-halo')).not.toBeNull()
    expect(beam.querySelector('.network-replay-beam-head')).not.toBeNull()
    const gradientUrl = beam.querySelector('.network-replay-beam-core').getAttribute('stroke')
    expect(wrapper.getDOMNode().querySelector(`linearGradient${gradientUrl.slice(4, -1)}`)).not.toBeNull()

    // Pausing holds them; another period takes them off
    act$(wrapper, (animation) => animation.pause())
    expect(getBeams(wrapper)).toHaveLength(2)
    act$(wrapper, (animation) => animation.goToFrame(2))
    expect(getBeams(wrapper)).toHaveLength(0)
  })

  test("a beam's gradients are unique to its chart, so charts on a dashboard don't share them", async () => {
    const first = await setup()
    const second = await setup()
    act$(first, (animation) => animation.play())
    act$(second, (animation) => animation.play())
    const getStroke = (wrapper) => getBeams(wrapper)[0].querySelector('line').getAttribute('stroke')
    expect(getStroke(first)).not.toBe(getStroke(second))
  })

  test('with reduced motion, there are no beams', async () => {
    window.matchMedia = (query) => ({ matches: query.includes('reduce') })
    const wrapper = await setup()
    act$(wrapper, (animation) => animation.play())
    expect(getAnimation(wrapper).isActive).toBe(true)
    expect(getBeams(wrapper)).toHaveLength(0)
  })

  test('a link drilled into while a period is shown drills down into that period', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick })
    act$(wrapper, (animation) => animation.goToFrame(2))
    focusLinkAndDrillDown(wrapper, 'Bob', 'Carol')
    expect(onChartClick).toHaveBeenCalledWith(
      expect.objectContaining({
        stringColumnIndices: [0, 1],
        extraFilters: [expect.objectContaining({ name: 'tx.date', operator: 'between' })],
      }),
    )
  })

  test('a link drilled into while showing all of the data drills down into all of it', async () => {
    const onChartClick = jest.fn()
    const wrapper = await setup({ onChartClick })
    focusLinkAndDrillDown(wrapper, 'Bob', 'Carol')
    expect(onChartClick).toHaveBeenCalledWith(expect.objectContaining({ extraFilters: undefined }))
  })
})
