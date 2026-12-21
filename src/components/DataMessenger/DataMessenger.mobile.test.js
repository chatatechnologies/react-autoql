import React from 'react'
import { shallow } from 'enzyme'
import { DataMessenger } from './DataMessenger'

// A phone: Data Messenger's own header is hidden, and the host draws its own
jest.mock('react-device-detect', () => ({
  ...jest.requireActual('react-device-detect'),
  isMobile: true,
  isBrowser: false,
}))
jest.mock('react-tooltip', () => ({ Tooltip: () => null, __esModule: true }))

describe('Data Messenger on a phone', () => {
  // The pages under the header leave room for it (--react-autoql-dm-header-height); with the header hidden, the
  // content container's `mobile` class sets that to 0 so they don't leave a gap
  test('marks its content as mobile, where the hidden header takes no room', () => {
    const wrapper = shallow(<DataMessenger {...DataMessenger.defaultProps} />).dive()
    expect(wrapper.find('.chat-header-container').hasClass('mobile-hidden')).toBe(true)
    expect(wrapper.find('.react-autoql-drawer-content-container').hasClass('mobile')).toBe(true)
  })
})
