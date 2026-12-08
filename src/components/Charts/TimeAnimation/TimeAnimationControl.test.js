import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import TimeAnimationControl from './TimeAnimationControl'

const columns = [{ name: 'sale_date', display_name: 'Sale Date', type: 'DATE' }]

const getAnimation = (overrides = {}) => ({
  isAvailable: true,
  isPlaying: false,
  settings: { columnIndex: 0, grouping: 'MONTH', speed: 1, loop: true, cumulative: false },
  columnOptionIndices: [0],
  includeNumberColumns: false,
  groupingOptions: ['MONTH'],
  togglePlay: jest.fn(),
  updateSettings: jest.fn(),
  ...overrides,
})

let container
const mounted = []
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  container.remove()
})

// Two charts, as on a dashboard, each with its own control
const setup = (animations) => {
  const wrapper = mount(
    <div>
      {animations.map((animation, i) => (
        <svg key={i} className={`chart-${i}`}>
          <TimeAnimationControl animation={animation} columns={columns} x={0} y={0} />
        </svg>
      ))}
    </div>,
    { attachTo: container },
  )
  mounted.push(wrapper)
  return wrapper
}

const getPlayButton = (index = 0) => container.querySelectorAll('rect.time-animation-play-button-rect')[index]

const pressKey = (key, options = {}, target = document.activeElement || document.body) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))
  })
}

describe('TimeAnimationControl keys', () => {
  test('the space bar plays and pauses the chart with focus, and no other chart', () => {
    const first = getAnimation()
    const second = getAnimation()
    setup([first, second])
    getPlayButton(1).focus()
    pressKey(' ')
    expect(second.togglePlay).toHaveBeenCalledTimes(1)
    expect(first.togglePlay).not.toHaveBeenCalled()
  })

  test('the space bar does nothing when no chart has focus or the pointer', () => {
    const animation = getAnimation()
    setup([animation])
    pressKey(' ', {}, document.body)
    expect(animation.togglePlay).not.toHaveBeenCalled()
  })

  test('the space bar plays the chart under the pointer', () => {
    const animation = getAnimation()
    setup([animation])
    const svg = container.querySelector('svg')
    svg.matches = (selector) => selector === ':hover'
    pressKey(' ', {}, document.body)
    expect(animation.togglePlay).toHaveBeenCalledTimes(1)
  })

  test('a held space bar toggles once, and space with a modifier does nothing', () => {
    const animation = getAnimation()
    setup([animation])
    getPlayButton().focus()
    pressKey(' ')
    pressKey(' ', { repeat: true })
    pressKey(' ', { shiftKey: true })
    pressKey(' ', { metaKey: true })
    expect(animation.togglePlay).toHaveBeenCalledTimes(1)
  })

  test('space typed in a field or pressed on a button is left to it', () => {
    const animation = getAnimation()
    setup([animation])
    const svg = container.querySelector('svg')
    svg.matches = (selector) => selector === ':hover'
    const input = document.createElement('input')
    const button = document.createElement('button')
    container.append(input, button)
    pressKey(' ', {}, input)
    pressKey(' ', {}, button)
    expect(animation.togglePlay).not.toHaveBeenCalled()
  })

  test('space on a custom control or editable text is left to it', () => {
    const animation = getAnimation()
    setup([animation])
    const svg = container.querySelector('svg')
    svg.matches = (selector) => selector === ':hover'
    const roleButton = document.createElement('div')
    roleButton.setAttribute('role', 'button')
    const focusable = document.createElement('div')
    focusable.setAttribute('tabindex', '0')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'plaintext-only')
    container.append(roleButton, focusable, editable)
    pressKey(' ', {}, roleButton)
    pressKey(' ', {}, focusable)
    pressKey(' ', {}, editable)
    expect(animation.togglePlay).not.toHaveBeenCalled()
  })

  test('space on a focused container holding the chart (eg. a dashboard tile) still plays it', () => {
    const animation = getAnimation()
    setup([animation])
    const svg = container.querySelector('svg')
    svg.matches = (selector) => selector === ':hover'
    container.setAttribute('tabindex', '0')
    pressKey(' ', {}, container)
    container.removeAttribute('tabindex')
    expect(animation.togglePlay).toHaveBeenCalledTimes(1)
  })

  test('Enter on the focused play button plays', () => {
    const animation = getAnimation()
    setup([animation])
    getPlayButton().focus()
    pressKey('Enter')
    expect(animation.togglePlay).toHaveBeenCalledTimes(1)
  })

  test('with nothing to play, keys do nothing', () => {
    const animation = getAnimation({ isAvailable: false })
    setup([animation])
    getPlayButton().focus()
    pressKey(' ')
    pressKey('Enter')
    expect(animation.togglePlay).not.toHaveBeenCalled()
  })

  // A chart with nothing to play leaves space to scroll the page, even with the pointer over it
  test('with nothing to play, space scrolls the page as usual', () => {
    const pressSpaceOverChart = (animation) => {
      setup([animation])
      const svg = container.querySelector('svg')
      svg.matches = (selector) => selector === ':hover'
      const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
      act(() => {
        document.body.dispatchEvent(event)
      })
      mounted.splice(0).forEach((wrapper) => wrapper.unmount())
      return event
    }
    const unavailable = getAnimation({ isAvailable: false })
    expect(pressSpaceOverChart(unavailable).defaultPrevented).toBe(false)
    expect(unavailable.togglePlay).not.toHaveBeenCalled()
    // With something to play, space plays it instead of scrolling
    const available = getAnimation()
    expect(pressSpaceOverChart(available).defaultPrevented).toBe(true)
    expect(available.togglePlay).toHaveBeenCalledTimes(1)
  })

  test('the play button can be reached with the keyboard and says what it does', () => {
    setup([getAnimation()])
    expect(getPlayButton().getAttribute('tabindex')).toBe('0')
    expect(getPlayButton().getAttribute('role')).toBe('button')
    expect(getPlayButton().getAttribute('aria-label')).toBe('Play over time by Sale Date')
  })

  test('offers five speeds', () => {
    const animation = getAnimation()
    const wrapper = setup([animation])
    act(() => {
      wrapper.find('rect.time-animation-settings-button-rect').simulate('click')
    })
    const speeds = Array.from(document.querySelectorAll('.time-animation-segment')).map(
      (segment) => segment.textContent,
    )
    expect(speeds).toEqual(expect.arrayContaining(['0.25×', '0.5×', '1×', '2×', '4×']))
  })
})
