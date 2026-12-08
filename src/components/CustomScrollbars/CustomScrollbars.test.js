import React from 'react'
import { shallow } from 'enzyme'
import PerfectScrollbar from 'react-perfect-scrollbar'
import PerfectScrollbarCore from 'perfect-scrollbar'

import CustomScrollbars from './CustomScrollbars'
import { SELECT_MENU_SCROLLBAR_OPTIONS } from '../Select/Select'

describe('CustomScrollbars', () => {
  // Hiding the rail with CSS isn't enough: perfect-scrollbar still scrolls a suppressed axis on wheel
  // and trackpad gestures unless it's told not to
  test('tells perfect-scrollbar which axes are suppressed', () => {
    const wrapper = shallow(
      <CustomScrollbars suppressScrollX options={{ wheelSpeed: 2 }}>
        <div />
      </CustomScrollbars>,
    )
    expect(wrapper.find(PerfectScrollbar).prop('options')).toEqual(
      expect.objectContaining({ suppressScrollX: true, wheelSpeed: 2 }),
    )
  })

  test('leaves both axes scrollable by default', () => {
    const wrapper = shallow(
      <CustomScrollbars>
        <div />
      </CustomScrollbars>,
    )
    const options = wrapper.find(PerfectScrollbar).prop('options')
    expect(options.suppressScrollX).toBeFalsy()
    expect(options.suppressScrollY).toBeFalsy()
  })
})

// perfect-scrollbar rounds a box's height down but the content's to the nearest pixel, so a menu 193.5px tall
// with nothing to scroll reads as 193px holding 194px. Runs perfect-scrollbar itself on such a box.
describe('a box with a fractional height and nothing to scroll', () => {
  const isScrollbarShown = (options) => {
    const element = document.createElement('div')
    document.body.appendChild(element)
    element.getBoundingClientRect = () => ({ width: 200, height: 193.5, top: 0, left: 0, right: 200, bottom: 193.5 })
    Object.defineProperty(element, 'scrollHeight', { value: 194 })
    Object.defineProperty(element, 'scrollWidth', { value: 200 })
    const scrollbar = new PerfectScrollbarCore(element, options)
    const isShown = element.classList.contains('ps--active-y')
    scrollbar.destroy()
    element.remove()
    return isShown
  }

  test('gets a scrollbar from perfect-scrollbar on its own', () => {
    expect(isScrollbarShown({})).toBe(true)
  })

  // Only a dropdown's menu gets the margin: elsewhere, content a pixel too big still scrolls that pixel
  test('gets no scrollbar with the margin a dropdown menu passes CustomScrollbars', () => {
    const wrapper = shallow(
      <CustomScrollbars options={SELECT_MENU_SCROLLBAR_OPTIONS}>
        <div />
      </CustomScrollbars>,
    )
    expect(isScrollbarShown(wrapper.find(PerfectScrollbar).prop('options'))).toBe(false)
  })

  test('still gets a scrollbar through CustomScrollbars without that margin', () => {
    const wrapper = shallow(
      <CustomScrollbars>
        <div />
      </CustomScrollbars>,
    )
    expect(isScrollbarShown(wrapper.find(PerfectScrollbar).prop('options'))).toBe(true)
  })
})
