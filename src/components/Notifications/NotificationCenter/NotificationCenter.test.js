/* eslint-disable react/prop-types */
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import {
  fetchNotificationFeed,
  fetchNotification,
  fetchDataAlerts,
  dismissNotification,
  markNotificationAsUnread,
  dismissAllNotifications,
  deleteNotification,
  deleteMultipleNotifications,
  updateDataAlertStatus,
  initializeAlert,
} from 'autoql-fe-utils'

import { NotificationCenter } from './NotificationCenter'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchNotificationFeed: jest.fn(),
  fetchNotification: jest.fn(),
  fetchDataAlerts: jest.fn(),
  dismissNotification: jest.fn(),
  markNotificationAsUnread: jest.fn(),
  dismissAllNotifications: jest.fn(),
  deleteNotification: jest.fn(),
  deleteMultipleNotifications: jest.fn(),
  updateDataAlertStatus: jest.fn(),
  initializeAlert: jest.fn(),
}))

// The data view is NotificationFeed's own, unchanged; here we only check what it is given
jest.mock('../NotificationQueryResponse', () => ({
  NotificationQueryResponse: (props) => (
    <div
      data-test='query-response'
      data-currency={props.dataFormatting?.currencyCode}
      data-prefer-table={String(props.preferRegularTableInitialDisplayType)}
      data-csv={String(props.autoQLConfig?.enableCSVDownload)}
    >
      {props.queryResponse?.data?.data?.rows?.length ?? 0} rows
    </div>
  ),
}))

jest.mock('../Alerts/AlertModals', () => {
  const ReactActual = jest.requireActual('react')
  return ReactActual.forwardRef(function MockAlertModals(props, ref) {
    ReactActual.useImperativeHandle(ref, () => ({ openEditor: global.__openEditor }))
    return null
  })
})

const auth = { token: 't', domain: 'https://example.test', apiKey: 'k' }

const make = (id, overrides = {}) => ({
  id,
  title: `Alert ${id}`,
  message: `Message ${id}`,
  state: 'UNACKNOWLEDGED',
  created_at: 1717500000,
  project: { id: 'p1', name: 'Retail' },
  payload: { data_alert_id: `a-${id}`, data_alert_type: 'PROJECT', outcome: 'TRUE' },
  ...overrides,
})

const page = (items, total = items.length) => Promise.resolve({ items, pagination: { total_items: total } })

const rowTitles = () =>
  Array.from(
    document.querySelectorAll(
      '.react-autoql-notifications-row:not(.is-skeleton) .react-autoql-notifications-row-title',
    ),
  ).map((el) => el.textContent)

const row = (title) =>
  within(document.querySelector('.react-autoql-notifications-list')).getByText(title).closest('button')

const renderCenter = (props = {}) => render(<NotificationCenter authentication={auth} {...props} />)

const confirm = async (label) => {
  fireEvent.click(await screen.findByRole('button', { name: label }))
}

beforeEach(() => {
  jest.clearAllMocks()
  global.__openEditor = jest.fn()
  fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2', { state: 'DISMISSED' })]))
  fetchDataAlerts.mockResolvedValue({
    data: { custom_alerts: [], project_alerts: [{ id: 'a-1', status: 'ACTIVE', type: 'PROJECT' }] },
  })
  fetchNotification.mockResolvedValue({ payload: { query_result: { data: { rows: [[1], [2], [3]] } } } })
  dismissNotification.mockResolvedValue({})
  markNotificationAsUnread.mockResolvedValue({})
  dismissAllNotifications.mockResolvedValue({})
  deleteNotification.mockResolvedValue({})
  deleteMultipleNotifications.mockResolvedValue({})
  updateDataAlertStatus.mockResolvedValue({})
  initializeAlert.mockResolvedValue({})
})

describe('NotificationCenter list', () => {
  test('lists notifications with unread ones marked', async () => {
    fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2', { state: 'DISMISSED' }), make('3')]))
    renderCenter({ autoSelectFirst: false })
    await waitFor(() => expect(rowTitles()).toEqual(['Alert 1', 'Alert 2', 'Alert 3']))
    expect(within(row('Alert 1')).getByRole('img', { name: 'Unread' })).toBeInTheDocument()
    expect(within(row('Alert 2')).queryByRole('img', { name: 'Unread' })).toBeNull()
    expect(screen.getByText('Select a notification to see its data.')).toBeInTheDocument()
  })

  test('opens the newest notification on its own, which reads it', async () => {
    renderCenter()
    expect(await screen.findByRole('heading', { name: 'Alert 1' })).toBeInTheDocument()
    expect(row('Alert 1')).toHaveAttribute('aria-current', 'true')
    expect(dismissNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '1' }))
    expect(await screen.findByText('3 rows')).toBeInTheDocument()
  })

  test('deleting the open notification opens the next one', async () => {
    fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2'), make('3')]))
    renderCenter()
    await screen.findByRole('heading', { name: 'Alert 1' })
    fireEvent.click(screen.getByRole('button', { name: 'Delete notification' }))
    await confirm('Delete')
    expect(await screen.findByRole('heading', { name: 'Alert 2' })).toBeInTheDocument()
    expect(rowTitles()).toEqual(['Alert 2', 'Alert 3'])
  })

  test('shows the project name only when asked', async () => {
    const { unmount } = renderCenter({ displayProjectName: true })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(within(row('Alert 1')).getByText('Retail')).toBeInTheDocument()
    unmount()

    renderCenter({ displayProjectName: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(within(row('Alert 1')).queryByText('Retail')).toBeNull()
  })

  test('filters on the server by project and by search, encoding the search', async () => {
    const { rerender } = renderCenter({ enableFetchAllNotificationFeedAcrossProjects: true, selectedProjectId: 'all' })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(fetchNotificationFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedProjectId: 'all', notificationTitle: '', offset: 0 }),
    )

    rerender(
      <NotificationCenter authentication={auth} enableFetchAllNotificationFeedAcrossProjects selectedProjectId='p9' />,
    )
    await waitFor(() =>
      expect(fetchNotificationFeed).toHaveBeenLastCalledWith(expect.objectContaining({ selectedProjectId: 'p9' })),
    )

    fireEvent.change(screen.getByLabelText('Search notifications by title'), { target: { value: 'R&D sales' } })
    await waitFor(() =>
      expect(fetchNotificationFeed).toHaveBeenLastCalledWith(
        expect.objectContaining({ notificationTitle: 'R%26D%20sales', selectedProjectId: 'p9' }),
      ),
    )
  })

  test('a refresh keeps the search', async () => {
    const ref = React.createRef()
    render(<NotificationCenter ref={ref} authentication={auth} enableFetchAllNotificationFeedAcrossProjects />)
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.change(screen.getByLabelText('Search notifications by title'), { target: { value: 'stock' } })
    await waitFor(() =>
      expect(fetchNotificationFeed).toHaveBeenLastCalledWith(expect.objectContaining({ notificationTitle: 'stock' })),
    )

    await act(() => ref.current.refreshNotifications())
    expect(fetchNotificationFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ notificationTitle: 'stock', offset: 0 }),
    )
  })

  test('says when nothing matches, and offers a retry after a failure', async () => {
    fetchNotificationFeed.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    const onErrorCallback = jest.fn()
    renderCenter({ onErrorCallback })
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(onErrorCallback).toHaveBeenCalled()

    fetchNotificationFeed.mockImplementation(() => page([]))
    fireEvent.change(screen.getByLabelText('Search notifications by title'), { target: { value: 'zzz' } })
    expect(await screen.findByText('No notification titles match “zzz”')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Notification' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByLabelText('Search notifications by title')).toHaveValue('')
    await waitFor(() =>
      expect(fetchNotificationFeed).toHaveBeenLastCalledWith(expect.objectContaining({ notificationTitle: '' })),
    )
  })

  test('with no notifications at all, says so', async () => {
    fetchNotificationFeed.mockImplementation(() => page([]))
    renderCenter()
    expect(await screen.findByRole('heading', { name: 'No notifications yet' })).toBeInTheDocument()
  })
})

describe('NotificationCenter keyboard and scrolling', () => {
  test('arrow keys move through the list and open each notification', async () => {
    fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2'), make('3')]))
    renderCenter()
    await screen.findByRole('heading', { name: 'Alert 1' })

    row('Alert 1').focus()
    fireEvent.keyDown(row('Alert 1'), { key: 'ArrowDown' })
    expect(row('Alert 2')).toHaveFocus()
    expect(await screen.findByRole('heading', { name: 'Alert 2' })).toBeInTheDocument()

    fireEvent.keyDown(row('Alert 2'), { key: 'End' })
    expect(await screen.findByRole('heading', { name: 'Alert 3' })).toBeInTheDocument()
    fireEvent.keyDown(row('Alert 3'), { key: 'ArrowUp' })
    expect(row('Alert 2')).toHaveFocus()
  })

  test('in select mode the arrows only move focus', async () => {
    fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2')]))
    renderCenter({ autoSelectFirst: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    const first = screen.getByRole('button', { name: 'Select Alert 1' })
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: 'Select Alert 2' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Select Alert 2' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  describe('with a laid-out list', () => {
    const sizes = { clientHeight: 400, scrollHeight: 1200 }
    const originals = {}
    beforeAll(() => {
      Object.keys(sizes).forEach((key) => {
        originals[key] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
        // Own property on HTMLElement shadows Element's getter; deleting it restores that
        Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => sizes[key] })
      })
    })
    afterAll(() => {
      Object.keys(sizes).forEach((key) => {
        if (originals[key]) {
          Object.defineProperty(HTMLElement.prototype, key, originals[key])
        } else {
          delete HTMLElement.prototype[key]
        }
      })
    })

    test('scrolling near the bottom loads the next page', async () => {
      const first = Array.from({ length: 30 }, (_, i) => make(String(i + 1)))
      const second = [make('31'), make('32')]
      fetchNotificationFeed.mockImplementation(({ offset }) => (offset === 0 ? page(first, 32) : page(second, 32)))
      renderCenter({ autoSelectFirst: false })
      await waitFor(() => expect(rowTitles()).toHaveLength(30))
      expect(fetchNotificationFeed).toHaveBeenCalledTimes(1)

      const list = document.querySelector('.react-autoql-notifications-list')
      list.scrollTop = 700
      fireEvent.scroll(list)
      await waitFor(() => expect(rowTitles()).toHaveLength(32))
      expect(fetchNotificationFeed).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 30 }))
    })

    test('a page with nothing new stops the loading instead of asking forever', async () => {
      const first = [make('1'), make('2')]
      fetchNotificationFeed.mockImplementation(() => page(first, 10))
      renderCenter({ autoSelectFirst: false })
      await waitFor(() => expect(rowTitles()).toHaveLength(2))
      const list = document.querySelector('.react-autoql-notifications-list')
      list.scrollTop = 800
      fireEvent.scroll(list)
      await waitFor(() => expect(fetchNotificationFeed).toHaveBeenCalledTimes(2))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(fetchNotificationFeed).toHaveBeenCalledTimes(2)
    })
  })
})

describe('NotificationCenter detail', () => {
  test('opening a notification loads its data once, marks it read and passes the host settings through', async () => {
    const onChange = jest.fn()
    renderCenter({
      onChange,
      dataFormatting: { currencyCode: 'CAD' },
      preferRegularTableInitialDisplayType: true,
    })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))

    fireEvent.click(row('Alert 1'))
    const output = await screen.findByText('3 rows')
    expect(output).toHaveAttribute('data-currency', 'CAD')
    expect(output).toHaveAttribute('data-prefer-table', 'true')
    expect(output).toHaveAttribute('data-csv', 'false')
    expect(screen.getByRole('heading', { name: 'Alert 1' })).toBeInTheDocument()
    expect(dismissNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '1' }))
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(within(row('Alert 1')).queryByRole('img', { name: 'Unread' })).toBeNull()

    fireEvent.click(row('Alert 2'))
    fireEvent.click(row('Alert 1'))
    await screen.findByText('3 rows')
    expect(fetchNotification).toHaveBeenCalledTimes(2)
    expect(fetchNotification).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })

  test('a notification that already carries its result is not fetched again', async () => {
    fetchNotificationFeed.mockImplementation(() =>
      page([make('1', { payload: { query_result: { data: { rows: [[1]] } } } })]),
    )
    renderCenter()
    await waitFor(() => expect(rowTitles()).toHaveLength(1))
    fireEvent.click(row('Alert 1'))
    expect(await screen.findByText('1 rows')).toBeInTheDocument()
    expect(fetchNotification).not.toHaveBeenCalled()
  })

  test('mark as unread, then delete after confirming', async () => {
    const onChange = jest.fn()
    renderCenter({ onChange })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 2'))

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as unread' }))
    expect(markNotificationAsUnread).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '2' }))
    expect(within(row('Alert 2')).getByRole('img', { name: 'Unread' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete notification' }))
    expect(await screen.findByText('Delete this notification?')).toBeInTheDocument()
    expect(deleteNotification).not.toHaveBeenCalled()
    await confirm('Delete')
    await waitFor(() => expect(rowTitles()).toEqual(['Alert 1']))
    expect(deleteNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '2' }))
  })

  test('a failed mark-as-read puts the unread dot back', async () => {
    dismissNotification.mockRejectedValueOnce(new Error('nope'))
    const onErrorCallback = jest.fn()
    renderCenter({ onErrorCallback, autoSelectFirst: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 1'))
    await waitFor(() => expect(onErrorCallback).toHaveBeenCalled())
    expect(within(row('Alert 1')).getByRole('img', { name: 'Unread' })).toBeInTheDocument()
  })

  test('turns the Alert off from the menu', async () => {
    const onSuccessCallback = jest.fn()
    const onDataAlertChange = jest.fn()
    renderCenter({ onSuccessCallback, onDataAlertChange })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 1'))

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Alert 1' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Turn off Alert/ }))
    await waitFor(() =>
      expect(updateDataAlertStatus).toHaveBeenCalledWith(
        expect.objectContaining({ dataAlertId: 'a-1', type: 'PROJECT', status: 'INACTIVE' }),
      ),
    )
    await waitFor(() =>
      expect(onSuccessCallback).toHaveBeenCalledWith('You will no longer receive notifications like this.'),
    )
    expect(onDataAlertChange).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Alert 1' }))
    expect(await screen.findByRole('menuitem', { name: /Turn on Alert/ })).toBeInTheDocument()
  })

  test('Alert settings only when enabled, and it opens the editor', async () => {
    const { unmount } = renderCenter({ enableSettingsMenu: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Alert 1' }))
    expect(screen.queryByRole('menuitem', { name: /Alert settings/ })).toBeNull()
    unmount()

    renderCenter({ enableSettingsMenu: true })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Alert 1' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Alert settings/ }))
    expect(global.__openEditor).toHaveBeenCalledWith(expect.objectContaining({ id: 'a-1' }), null)
  })

  test('an error notification offers Restart Alert when its Alert is in error', async () => {
    fetchNotificationFeed.mockImplementation(() =>
      page([make('1', { payload: { data_alert_id: 'a-1', outcome: 'ERROR' } })]),
    )
    fetchDataAlerts.mockResolvedValue({
      data: { custom_alerts: [], project_alerts: [{ id: 'a-1', status: 'GENERAL_ERROR' }] },
    })
    const onSuccessCallback = jest.fn()
    renderCenter({ onSuccessCallback })
    await waitFor(() => expect(rowTitles()).toEqual(['Data Alert Error']))
    fireEvent.click(row('Data Alert Error'))

    fireEvent.click(await screen.findByRole('button', { name: /Restart Alert/ }))
    await waitFor(() => expect(initializeAlert).toHaveBeenCalledWith(expect.objectContaining({ id: 'a-1' })))
    expect(await screen.findByRole('button', { name: /Restarted/ })).toBeInTheDocument()
    expect(onSuccessCallback).toHaveBeenCalledWith('Restart successful! Your Data Alert is now active.')
    expect(fetchNotification).not.toHaveBeenCalled()
  })
})

describe('NotificationCenter narrow layout', () => {
  test('on a narrow screen the list and the detail take turns, and the host is told', async () => {
    const rect = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 500 })
    const onLayoutChange = jest.fn()
    renderCenter({ onLayoutChange })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    // Nothing opens by itself when the detail would cover the list
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()

    fireEvent.click(row('Alert 1'))
    expect(await screen.findByRole('heading', { name: 'Alert 1' })).toBeInTheDocument()
    expect(document.querySelector('.react-autoql-notifications-list')).toBeNull()
    expect(onLayoutChange).toHaveBeenLastCalledWith({ isNarrow: true, isShowingDetail: true })

    fireEvent.click(screen.getByRole('button', { name: /Notifications/ }))
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(onLayoutChange).toHaveBeenLastCalledWith({ isNarrow: true, isShowingDetail: false })
    rect.mockRestore()
  })
})

describe('NotificationCenter unread badge', () => {
  test('reading or deleting a never-seen notification tells the host; a seen one does not', async () => {
    fetchNotificationFeed.mockImplementation(() => page([make('1'), make('2', { state: 'ACKNOWLEDGED' }), make('3')]))
    const onUnacknowledgedCleared = jest.fn()
    renderCenter({ onUnacknowledgedCleared, autoSelectFirst: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(3))

    fireEvent.click(row('Alert 1'))
    await waitFor(() => expect(onUnacknowledgedCleared).toHaveBeenCalledWith({ count: 1 }))

    onUnacknowledgedCleared.mockClear()
    fireEvent.click(row('Alert 2'))
    await waitFor(() => expect(dismissNotification).toHaveBeenCalledTimes(2))
    expect(onUnacknowledgedCleared).not.toHaveBeenCalled()

    fireEvent.click(row('Alert 3'))
    await waitFor(() => expect(onUnacknowledgedCleared).toHaveBeenCalledTimes(1))
  })

  test('mark all as read clears it all', async () => {
    const onUnacknowledgedCleared = jest.fn()
    renderCenter({ onUnacknowledgedCleared, autoSelectFirst: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }))
    await confirm('Yes')
    await waitFor(() => expect(onUnacknowledgedCleared).toHaveBeenCalledWith({ all: true }))
  })

  test('a failed read does not lower the badge', async () => {
    dismissNotification.mockRejectedValueOnce(new Error('nope'))
    const onUnacknowledgedCleared = jest.fn()
    renderCenter({ onUnacknowledgedCleared, autoSelectFirst: false, onErrorCallback: jest.fn() })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(row('Alert 1'))
    await waitFor(() => expect(dismissNotification).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(onUnacknowledgedCleared).not.toHaveBeenCalled()
  })
})

describe('NotificationCenter bulk actions', () => {
  test('mark all as read after confirming', async () => {
    const onChange = jest.fn()
    renderCenter({ onChange })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }))
    await confirm('Yes')
    await waitFor(() => expect(dismissAllNotifications).toHaveBeenCalled())
    expect(screen.queryByRole('img', { name: 'Unread' })).toBeNull()
    expect(onChange).toHaveBeenCalled()
  })

  test('there is no Delete all button', async () => {
    renderCenter({ enableFetchAllNotificationFeedAcrossProjects: true })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(screen.queryByRole('button', { name: 'Delete all' })).toBeNull()
  })

  test('select with shift-click ranges, then delete the selection', async () => {
    fetchNotificationFeed.mockImplementation(() => page(['1', '2', '3', '4'].map((id) => make(id))))
    const onSuccessCallback = jest.fn()
    renderCenter({ onSuccessCallback })
    await waitFor(() => expect(rowTitles()).toHaveLength(4))

    const readsBefore = dismissNotification.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select Alert 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select Alert 3' }), { shiftKey: true })
    expect(screen.getByRole('button', { name: 'Select Alert 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Select Alert 4' })).toHaveAttribute('aria-pressed', 'false')
    expect(dismissNotification).toHaveBeenCalledTimes(readsBefore)

    fireEvent.click(screen.getByRole('button', { name: 'Delete (3)' }))
    expect(await screen.findByText('Delete 3 notifications?')).toBeInTheDocument()
    await confirm('Delete')
    await waitFor(() =>
      expect(deleteMultipleNotifications).toHaveBeenCalledWith(
        expect.objectContaining({ notificationList: ['1', '2', '3'] }),
      ),
    )
    await waitFor(() => expect(rowTitles()).toEqual(['Alert 4']))
    expect(onSuccessCallback).toHaveBeenCalledWith('The notifications have been deleted successfully.')
    expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument()
  })

  test('select everything, across all projects, deletes every notification', async () => {
    const first = ['1', '2'].map((id) => make(id))
    const all = ['1', '2', '3', '4', '5'].map((id) => make(id))
    fetchNotificationFeed.mockImplementation(({ limit, offset }) =>
      limit === 500 ? page(all.slice(offset), 5) : page(first, 5),
    )
    const onConfirmCallback = jest.fn()
    renderCenter({ enableFetchAllNotificationFeedAcrossProjects: true, selectedProjectId: 'all', onConfirmCallback })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all 5 notifications' }))
    expect(screen.getByText(/All 5 notifications are selected/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete (5)' }))
    expect(await screen.findByText('Delete all 5 notifications?')).toBeInTheDocument()
    await confirm('Delete')
    await waitFor(() =>
      expect(deleteMultipleNotifications).toHaveBeenCalledWith(
        expect.objectContaining({ notificationList: ['1', '2', '3', '4', '5'] }),
      ),
    )
    expect(onConfirmCallback).toHaveBeenCalled()
  })

  test('Select, Mark all as read are hidden when the host turns them off', async () => {
    renderCenter({ showSelectNotificationsButton: false })
    await waitFor(() => expect(rowTitles()).toHaveLength(2))
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull()
  })
})

describe('NotificationCenter grouped by Alert', () => {
  const DAY = 86400
  const nowSeconds = Math.floor(Date.now() / 1000)
  const grouped = [
    make('1', { title: 'Low stock', created_at: nowSeconds - 3600, payload: { data_alert_id: 'a-1' } }),
    make('2', {
      title: 'Low stock',
      created_at: nowSeconds - DAY,
      state: 'DISMISSED',
      payload: { data_alert_id: 'a-1' },
    }),
    make('3', {
      title: 'Revenue down',
      created_at: nowSeconds - 20 * DAY,
      state: 'DISMISSED',
      payload: { data_alert_id: 'a-3' },
    }),
  ]

  beforeEach(() => {
    fetchNotificationFeed.mockImplementation(({ limit, offset }) =>
      limit === 500 ? page(offset ? [] : grouped, 3) : page([make('1'), make('2', { state: 'DISMISSED' })]),
    )
  })

  const switchToGrouped = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Grouped by Alert' }))
    await screen.findByRole('list', { name: 'Alerts' })
  }

  test('single view pages by 50; grouped fetches the latest 500 and groups by Alert', async () => {
    renderCenter({ autoSelectFirst: false })
    await waitFor(() => expect(fetchNotificationFeed).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 })))
    await switchToGrouped()

    expect(fetchNotificationFeed).toHaveBeenCalledWith(expect.objectContaining({ offset: 0, limit: 500 }))
    const groups = within(screen.getByRole('list', { name: 'Alerts' })).getAllByRole('button')
    expect(groups.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Low stock, 2 notifications, 1 unread',
      'Revenue down, 1 notification',
    ])
    expect(screen.getByText(/3 notifications from 2 Alerts ·/)).toBeInTheDocument()
    // All 3 are loaded, so there is nothing older to fetch
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull()
    // Selection belongs to the single view
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull()
  })

  test('opens the newest Alert with stats that fit how often it triggered', async () => {
    const onViewModeChange = jest.fn()
    renderCenter({ onViewModeChange })
    await switchToGrouped()
    expect(onViewModeChange).toHaveBeenCalledWith('grouped')

    expect(await screen.findByRole('heading', { name: 'Low stock' })).toBeInTheDocument()
    expect(screen.getByText('Twice')).toBeInTheDocument()
    expect(screen.getByText('Time between')).toBeInTheDocument()
    // Two triggers draw as dots, not a chart of mostly empty bars
    expect(screen.getByText('When it triggered')).toBeInTheDocument()
  })

  test("shows the Alert's message once, and repeats only a different one in the history", async () => {
    renderCenter()
    await switchToGrouped()
    await screen.findByRole('heading', { name: 'Low stock' })

    expect(document.querySelector('.react-autoql-notifications-group-message')).toHaveTextContent('Message 1')
    const entries = Array.from(document.querySelectorAll('.react-autoql-notifications-timeline-message')).map(
      (el) => el.textContent,
    )
    // Notification 1 has the Alert's current message; notification 2 was sent before it changed
    expect(entries).toEqual(['', 'Message 2'])
  })

  test('a renamed Alert stays one group and shows its current title and message', async () => {
    fetchDataAlerts.mockResolvedValue({
      data: {
        custom_alerts: [],
        project_alerts: [
          { id: 'a-1', status: 'ACTIVE', type: 'PROJECT', title: 'Stock running low', message: 'New text' },
        ],
      },
    })
    renderCenter()
    await switchToGrouped()

    expect(await screen.findByRole('heading', { name: 'Stock running low' })).toBeInTheDocument()
    expect(document.querySelector('.react-autoql-notifications-group-message')).toHaveTextContent('New text')
    // Both notifications were sent with older wording, so each shows its own
    const entries = Array.from(document.querySelectorAll('.react-autoql-notifications-timeline-message')).map(
      (el) => el.textContent,
    )
    expect(entries).toEqual(['Message 1', 'Message 2'])
  })

  test('Load older asks for the next 500 and extends the history', async () => {
    const older = make('4', {
      title: 'Revenue down',
      created_at: nowSeconds - 60 * DAY,
      payload: { data_alert_id: 'a-3' },
    })
    fetchNotificationFeed.mockImplementation(({ limit, offset }) =>
      limit === 500 ? page(offset ? [older] : grouped, 4) : page([make('1')]),
    )
    renderCenter({ autoSelectFirst: false })
    await switchToGrouped()

    fireEvent.click(await screen.findByRole('button', { name: 'Load older' }))
    await screen.findByText(/4 notifications from 2 Alerts/)
    expect(fetchNotificationFeed).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 3, limit: 500 }))
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull()
  })

  test('opening a notification from the history shows its data and reads it; back returns to the Alert', async () => {
    const onUnacknowledgedCleared = jest.fn()
    renderCenter({ onUnacknowledgedCleared })
    await switchToGrouped()
    await screen.findByRole('heading', { name: 'Low stock' })
    dismissNotification.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Mark 1 as read' }))
    await waitFor(() =>
      expect(dismissNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '1' })),
    )
    await waitFor(() => expect(onUnacknowledgedCleared).toHaveBeenCalledWith({ count: 1 }))
    expect(screen.queryByRole('button', { name: 'Mark 1 as read' })).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: /View data/ })[0])
    expect((await screen.findByTestId) ? await screen.findByText('3 rows') : null).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Low stock' }))
    expect(await screen.findByText('Recent notifications')).toBeInTheDocument()
  })
})
