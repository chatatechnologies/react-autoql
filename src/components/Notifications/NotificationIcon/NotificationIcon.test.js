import React from 'react'
import { shallow } from 'enzyme'

import { findByTestAttr } from '../../../../test/testUtils'
import { testAuthentication } from '../../../../test/testData'
import { render, waitFor, act } from '@testing-library/react'
import { fetchNotificationCount } from 'autoql-fe-utils'
import NotificationIcon from './NotificationIcon'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchNotificationCount: jest.fn(() => Promise.resolve({ data: { data: { unacknowledged: 0 } } })),
}))

const defaultProps = {
  authentication: testAuthentication,
}

const setup = (props = {}, state = null) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<NotificationIcon {...setupProps} />).dive()
  if (state) {
    wrapper.setState(state)
  }
  return wrapper
}

describe('renders correctly', () => {
  test('renders correctly with required props', () => {
    const wrapper = setup()
    const notificationButtonComponent = findByTestAttr(wrapper, 'notification-button')
    expect(notificationButtonComponent.exists()).toBe(true)
  })
})

describe('count from the server', () => {
  test('a count of 0 clears the badge, without announcing a new notification', async () => {
    const fetchCount = fetchNotificationCount
    fetchCount.mockResolvedValue({ data: { data: { unacknowledged: 2 } } })
    const onCount = jest.fn()
    const onNewNotification = jest.fn()
    const ref = React.createRef()
    const { unmount } = render(
      <NotificationIcon
        ref={ref}
        authentication={testAuthentication}
        onCount={onCount}
        onNewNotification={onNewNotification}
      />,
    )
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(2))

    fetchCount.mockResolvedValue({ data: { data: { unacknowledged: 0 } } })
    onNewNotification.mockClear()
    await act(() => ref.current.getNotificationCount())
    expect(onCount).toHaveBeenLastCalledWith(0)
    expect(onNewNotification).not.toHaveBeenCalled()
    unmount()
  })
})
