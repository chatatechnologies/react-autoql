import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import TimeAnimationTimeline, { getTimelineLayout, getTimelineMinHeight } from './TimeAnimationTimeline'

const frames = [{ label: 'Jan' }, { label: 'Feb' }, { label: 'Mar' }]
const series = [
  { key: 'revenue', label: 'Revenue', values: [10, 20, 15], color: '#00f', formatValue: (value) => `$${value}` },
  { key: 'units', label: 'Units', values: [3, 1, 2], color: '#0f0', formatValue: (value) => `${value}` },
]

const setup = (props = {}) =>
  mount(
    <svg>
      <TimeAnimationTimeline
        x={0}
        y={0}
        width={400}
        height={200}
        frames={frames}
        series={series}
        frameIndex={1}
        onSeek={() => {}}
        {...props}
      />
    </svg>,
  )

const getLineYs = (wrapper) =>
  wrapper.find('path.time-animation-timeline-line').map((path) =>
    path
      .prop('d')
      .match(/[\d.]+,[\d.]+/g)
      .map((point) => Number(point.split(',')[1])),
  )

describe('TimeAnimationTimeline', () => {
  test('one line chart: every line shares it, each on its own vertical scale', () => {
    // Under the title (22) and a legend row per series (2 x 15), 6px down: the chart runs from 58 to 186
    const [revenueYs, unitsYs] = getLineYs(setup())
    // Each line's highest value reaches the top, even though Revenue is ~10x Units
    expect(Math.min(...revenueYs)).toBeCloseTo(58)
    expect(Math.min(...unitsYs)).toBeCloseTo(58)
  })

  test('the legend shows each series in its color', () => {
    const swatches = setup().find('g.time-animation-timeline-legend-row rect')
    expect(swatches.map((swatch) => swatch.prop('fill'))).toEqual(['#00f', '#0f0'])
  })

  test('the lines are drawn without filled areas', () => {
    expect(setup().find('path.time-animation-timeline-area')).toHaveLength(0)
  })

  test('one area covers the whole chart for picking a period', () => {
    const onSeek = jest.fn()
    const hits = setup({ onSeek }).find('rect.time-animation-timeline-hit')
    expect(hits).toHaveLength(1)
    expect(hits.prop('height')).toBe(186 - 58)
    hits.simulate('pointerdown')
    expect(onSeek).toHaveBeenCalledWith(0)
  })

  test('the legend shows each name and its value in the current period', () => {
    const wrapper = setup()
    expect(wrapper.find('text.time-animation-timeline-label').map((text) => text.text())).toEqual(['Revenue', 'Units'])
    expect(wrapper.find('text.time-animation-timeline-value').map((text) => text.text())).toEqual(['$20', '1'])
  })

  test('one marker runs across the chart, with a dot on each line', () => {
    const wrapper = setup()
    expect(wrapper.find('g.time-animation-timeline-marker line')).toHaveLength(1)
    expect(wrapper.find('circle.time-animation-timeline-dot')).toHaveLength(2)
  })

  test('the minimum height fits the legend and a readable chart', () => {
    expect(getTimelineMinHeight(1)).toBeLessThan(getTimelineMinHeight(4))
  })
})

describe('the marker', () => {
  // 400 wide less 6 padding each side: each of the three periods has a 388 / 3 slice, its point in the middle
  const SLICE = 388 / 3
  const Timeline = (props) => (
    <svg>
      <TimeAnimationTimeline
        x={0}
        y={0}
        width={400}
        height={200}
        frames={frames}
        series={series}
        onSeek={() => {}}
        {...props}
      />
    </svg>
  )
  const mountTimeline = (props) => mount(<Timeline frameIndex={0} {...props} />)
  const getMarkerX = (wrapper) =>
    Number(
      wrapper
        .getDOMNode()
        .querySelector('g.time-animation-timeline-marker')
        .getAttribute('transform')
        .match(/translate\(([\d.-]+)/)[1],
    )
  const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

  test("rests on the current period's point", () => {
    expect(getMarkerX(mountTimeline({ frameIndex: 1 }))).toBeCloseTo(6 + 1.5 * SLICE)
  })

  test("while playing, runs across the period's whole slice in the period's time", async () => {
    const wrapper = mountTimeline({ frameIndex: 1, periodDuration: 60 })
    expect(getMarkerX(wrapper)).toBeCloseTo(6 + SLICE)
    await wait(150)
    expect(getMarkerX(wrapper)).toBeCloseTo(6 + 2 * SLICE)
  })

  test('at the end of the last period, goes straight back to the start for the first', async () => {
    const wrapper = mountTimeline({ frameIndex: 2, periodDuration: 60 })
    await wait(150)
    expect(getMarkerX(wrapper)).toBeCloseTo(394)
    wrapper.setProps({ frameIndex: 0 })
    expect(getMarkerX(wrapper)).toBeCloseTo(6)
  })

  test('a pause holds it where it is', async () => {
    const wrapper = mountTimeline({ frameIndex: 1, periodDuration: 60 })
    await wait(150)
    wrapper.setProps({ periodDuration: 0, tweenDuration: 300 })
    await wait(50)
    expect(getMarkerX(wrapper)).toBeCloseTo(6 + 2 * SLICE)
  })

  test("clicking a point in a period's slice picks that period", () => {
    const onSeek = jest.fn()
    const wrapper = mountTimeline({ onSeek })
    const hit = wrapper.find('rect.time-animation-timeline-hit')
    hit.getDOMNode().getBoundingClientRect = () => ({ left: 6, width: 388 })
    // Just inside the last slice
    hit.simulate('pointerdown', { clientX: 6 + 2 * SLICE + 1, pointerId: 1 })
    expect(onSeek).toHaveBeenLastCalledWith(2)
    hit.simulate('pointerdown', { clientX: 6 + SLICE - 1, pointerId: 1 })
    expect(onSeek).toHaveBeenLastCalledWith(0)
  })
})

describe('the axis title', () => {
  const getAxisTitle = (wrapper) => wrapper.find('text.time-animation-timeline-axis-title')

  test("names what's being stepped through, between the first and last periods", () => {
    const title = getAxisTitle(setup({ axisLabel: 'Round' }))
    expect(title.text()).toBe('Round')
    expect(title.prop('textAnchor')).toBe('middle')
    expect(title.prop('x')).toBe(200)
  })

  test("isn't shown without a name, or when there's no room for it beside the period labels", () => {
    expect(getAxisTitle(setup()).exists()).toBe(false)
    expect(getAxisTitle(setup({ axisLabel: 'Round', width: 100 })).exists()).toBe(false)
  })
})

describe('getTimelineLayout', () => {
  test('goes beside a wide chart and under a narrow one', () => {
    expect(getTimelineLayout({ isActive: true, areaWidth: 800, areaHeight: 400, seriesCount: 1 }).placement).toBe(
      'beside',
    )
    expect(getTimelineLayout({ isActive: true, areaWidth: 400, areaHeight: 400, seriesCount: 1 }).placement).toBe(
      'below',
    )
  })

  test('can be kept under the chart however wide it is, leaving the chart the rest of the height', () => {
    const layout = getTimelineLayout({
      isActive: true,
      areaWidth: 800,
      areaHeight: 400,
      seriesCount: 1,
      alwaysBelow: true,
    })
    expect(layout.placement).toBe('below')
    expect(layout.width).toBe(800)
    expect(layout.plotWidth).toBe(800)
    expect(layout.plotHeight).toBe(400 - layout.height - 16)
  })

  test('takes no room when not playing', () => {
    expect(getTimelineLayout({ isActive: false, areaWidth: 800, areaHeight: 400, seriesCount: 1 })).toEqual(
      expect.objectContaining({ placement: null, plotWidth: 800, plotHeight: 400 }),
    )
  })
})
