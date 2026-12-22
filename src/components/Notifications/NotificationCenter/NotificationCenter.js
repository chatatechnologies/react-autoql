import React from 'react'
import PropTypes from 'prop-types'
import { v4 as uuid } from 'uuid'
import {
  GENERAL_ERROR,
  authenticationDefault,
  autoQLConfigDefault,
  dataFormattingDefault,
  getAuthentication,
  getAutoQLConfig,
  fetchNotificationFeed,
  fetchNotification,
  fetchDataAlerts,
  dismissNotification,
  markNotificationAsUnread,
  dismissAllNotifications,
  deleteNotification,
  deleteMultipleNotifications,
  updateDataAlertStatus,
} from 'autoql-fe-utils'

import { Icon } from '../../Icon'
import { Input } from '../../Input'
import { Button } from '../../Button'
import { Tooltip } from '../../Tooltip'
import { ConfirmPopover } from '../../ConfirmPopover'
import { ErrorBoundary } from '../../../containers/ErrorHOC'
import { withTheme } from '../../../theme'
import {
  authenticationType,
  autoQLConfigType,
  dataFormattingType,
  valueActionCallbacksType,
} from '../../../props/types'
import AlertModals from '../Alerts/AlertModals'
import { getAlertEditTarget } from '../Alerts/alertHelpers'
import NotificationList from './NotificationList'
import SelectCircle from './SelectCircle'
import NotificationDetail from './NotificationDetail'
import GroupedList from './GroupedList'
import GroupDetail from './GroupDetail'
import { formatLoadedSpan, groupNotifications, toUnix } from './groupStats'
import { mockSpreadTriggerDates } from './mockTriggerDates' // TEMPORARY
import { appendUnique, findDataAlert, isNotificationError, isNotificationUnread } from './notificationHelpers'

import './NotificationCenter.scss'

export const FETCH_LIMIT = 50
// Grouped view needs history for its stats; list items carry no query data, so pages can be large
export const GROUPED_FETCH_LIMIT = 500
const ID_FETCH_LIMIT = 500
const SEARCH_DEBOUNCE_MS = 300
// Below this width the list and the detail take turns instead of sitting side by side
export const NARROW_WIDTH = 760

const BULK_DELETE_SUCCESS = 'The notifications have been deleted successfully.'

// The Notifications page: a list on the left, the open notification's data on the right.
// Same API and actions as NotificationFeed, which stays as it is for existing apps.
export class NotificationCenter extends React.Component {
  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    // 'all' or a project id. Needs enableFetchAllNotificationFeedAcrossProjects to filter.
    selectedProjectId: PropTypes.string,
    enableFetchAllNotificationFeedAcrossProjects: PropTypes.bool,
    getAuthenticationForProject: PropTypes.func,
    showSelectNotificationsButton: PropTypes.bool,
    // Open the newest notification when the list loads, when list and detail sit side by side
    autoSelectFirst: PropTypes.bool,
    enableSettingsMenu: PropTypes.bool,
    enableNotificationsMenu: PropTypes.bool,
    displayProjectName: PropTypes.bool,
    autoChartAggregations: PropTypes.bool,
    enableCyclicalDates: PropTypes.bool,
    enableFilterBtn: PropTypes.bool,
    enableCustomColumns: PropTypes.bool,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    preferRegularTableInitialDisplayType: PropTypes.bool,
    tooltipID: PropTypes.string,
    chartTooltipID: PropTypes.string,
    popoverParentElement: PropTypes.any,
    isResizing: PropTypes.bool,
    onErrorCallback: PropTypes.func,
    onSuccessCallback: PropTypes.func,
    onChange: PropTypes.func,
    onDismissCallback: PropTypes.func,
    onUnreadCallback: PropTypes.func,
    onConfirmCallback: PropTypes.func,
    onDataAlertChange: PropTypes.func,
    // Never-seen (UNACKNOWLEDGED) notifications were read or deleted, so a host's unread badge
    // can drop: ({ count }) for that many, or ({ all: true }) after Mark all as read
    onUnacknowledgedCleared: PropTypes.func,
    // ({ isNarrow, isShowingDetail }): lets the host hide page chrome (a filter, say) while a
    // narrow screen shows one notification instead of the list
    onLayoutChange: PropTypes.func,
    // Offer a "Grouped by Alert" view next to the single list
    enableGroupedView: PropTypes.bool,
    // 'single' or 'grouped'
    defaultViewMode: PropTypes.oneOf(['single', 'grouped']),
    onViewModeChange: PropTypes.func,
    // TEMPORARY: fake spread-out trigger dates to preview grouped stats. Remove with mockTriggerDates.js
    mockSpreadTriggerDates: PropTypes.bool,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    selectedProjectId: 'all',
    enableFetchAllNotificationFeedAcrossProjects: false,
    getAuthenticationForProject: undefined,
    showSelectNotificationsButton: true,
    autoSelectFirst: true,
    enableSettingsMenu: true,
    enableNotificationsMenu: true,
    displayProjectName: true,
    autoChartAggregations: false,
    enableCyclicalDates: false,
    enableFilterBtn: true,
    enableCustomColumns: undefined,
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    valueActionCallbacks: undefined,
    preferRegularTableInitialDisplayType: undefined,
    tooltipID: undefined,
    chartTooltipID: undefined,
    popoverParentElement: undefined,
    isResizing: false,
    onErrorCallback: () => {},
    onSuccessCallback: () => {},
    onChange: () => {},
    onDismissCallback: () => {},
    onUnreadCallback: () => {},
    onConfirmCallback: () => {},
    onDataAlertChange: () => {},
    onUnacknowledgedCleared: () => {},
    onLayoutChange: () => {},
    enableGroupedView: true,
    defaultViewMode: 'single',
    onViewModeChange: () => {},
    mockSpreadTriggerDates: false,
  }

  constructor(props) {
    super(props)
    this.TOOLTIP_ID = `react-autoql-notifications-tooltip-${uuid()}`
    this.CHART_TOOLTIP_ID = `react-autoql-notifications-chart-tooltip-${uuid()}`
    this.requestId = 0
    this.groupedRequestId = 0
    this.detailRequests = {}

    this.state = {
      notifications: [],
      totalItems: 0,
      isLoading: true,
      isFetchingMore: false,
      loadError: false,
      dataAlerts: [],
      dataAlertStatuses: {},
      details: {},
      activeId: undefined,
      search: '',
      isSelecting: false,
      selectedIds: new Set(),
      everythingSelected: false,
      lastClickedIndex: undefined,
      isNarrow: false,
      isDeleting: false,
      viewMode: props.enableGroupedView ? props.defaultViewMode : 'single',
      grouped: [],
      groupedTotal: 0,
      groupedNow: undefined,
      isGroupedLoaded: false,
      isGroupedLoading: false,
      isLoadingOlder: false,
      groupedError: false,
      activeGroupKey: undefined,
      groupOpenId: undefined,
    }
  }

  componentDidMount = () => {
    this.mounted = true
    // Measure now, so the first load already knows whether the detail is visible
    const width = this.rootRef?.getBoundingClientRect?.().width
    if (width && width < NARROW_WIDTH) {
      this.state.isNarrow = true // eslint-disable-line react/no-direct-mutation-state
    }
    this.observeWidth()
    this.loadFirstPage()
    this.loadDataAlerts()
    if (this.state.viewMode === 'grouped') {
      this.loadGrouped()
    }
  }

  isShowingDetail = (state = this.state) =>
    state.isNarrow && (state.viewMode === 'grouped' ? !!state.activeGroupKey : !!state.activeId)

  componentDidUpdate = (prevProps, prevState) => {
    const isShowingDetail = this.isShowingDetail()
    const wasShowingDetail = this.isShowingDetail(prevState)
    if (this.state.isNarrow !== prevState.isNarrow || isShowingDetail !== wasShowingDetail) {
      this.props.onLayoutChange({ isNarrow: this.state.isNarrow, isShowingDetail })
    }

    if (
      prevProps.selectedProjectId !== this.props.selectedProjectId ||
      prevProps.authentication?.token !== this.props.authentication?.token
    ) {
      this.exitSelectMode()
      this.loadFirstPage()
      this.resetGrouped()
    }
  }

  componentWillUnmount = () => {
    this.mounted = false
    clearTimeout(this.searchTimer)
    this.resizeObserver?.disconnect()
  }

  safeSetState = (...args) => {
    if (this.mounted) {
      this.setState(...args)
    }
  }

  observeWidth = () => {
    if (!this.rootRef || typeof ResizeObserver === 'undefined') {
      return
    }
    this.resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width
      if (width) {
        const isNarrow = width < NARROW_WIDTH
        if (isNarrow !== this.state.isNarrow) {
          this.safeSetState({ isNarrow })
        }
      }
    })
    this.resizeObserver.observe(this.rootRef)
  }

  getAuth = () => getAuthentication(this.props.authentication)

  isCrossProject = () => !!this.props.enableFetchAllNotificationFeedAcrossProjects

  fetchPage = (offset, limit = FETCH_LIMIT) =>
    fetchNotificationFeed({
      ...this.getAuth(),
      offset,
      limit,
      enableFetchAllNotificationFeedAcrossProjects: this.isCrossProject(),
      selectedProjectId: this.props.selectedProjectId ?? 'all',
      notificationTitle: encodeURIComponent(this.state.search.trim()),
    })
      // TEMPORARY: see mockSpreadTriggerDates
      .then((data) =>
        this.props.mockSpreadTriggerDates && data?.items
          ? { ...data, items: mockSpreadTriggerDates(data.items) }
          : data,
      )

  // ---- Loading ----

  loadFirstPage = () => {
    const requestId = ++this.requestId
    this.setState({ isLoading: true, loadError: false, isFetchingMore: false })

    return this.fetchPage(0)
      .then((data) => {
        if (requestId !== this.requestId) {
          return
        }
        const notifications = data?.items ?? []
        this.safeSetState(
          (state) => ({
            notifications,
            totalItems: data?.pagination?.total_items ?? notifications.length,
            isLoading: false,
            activeId: notifications.some((n) => n.id === state.activeId) ? state.activeId : undefined,
          }),
          this.autoSelect,
        )
      })
      .catch((error) => {
        if (requestId !== this.requestId) {
          return
        }
        console.error(error)
        this.safeSetState({ isLoading: false, loadError: true })
        this.props.onErrorCallback(error)
      })
  }

  // Opening counts as reading it, exactly as a click would
  autoSelect = () => {
    const { notifications, activeId, isNarrow, isSelecting } = this.state
    if (this.props.autoSelectFirst && !activeId && !isNarrow && !isSelecting && notifications.length) {
      this.openNotification(notifications[0])
    }
  }

  isListEmpty = () =>
    this.state.viewMode === 'grouped'
      ? !this.state.isGroupedLoading && this.state.isGroupedLoaded && this.state.grouped.length === 0
      : !this.state.isLoading && this.state.notifications.length === 0

  hasMore = () => this.state.totalItems > this.state.notifications.length

  loadMore = () => {
    if (this.state.isFetchingMore || this.state.isLoading || !this.hasMore()) {
      return
    }

    const requestId = this.requestId
    this.setState({ isFetchingMore: true })
    this.fetchPage(this.state.notifications.length)
      .then((data) => {
        if (requestId !== this.requestId) {
          return
        }
        const items = data?.items ?? []
        this.safeSetState((state) => {
          const { list } = appendUnique(state.notifications, items)
          const addedNothing = list.length === state.notifications.length
          const selectedIds = new Set(state.selectedIds)
          if (state.everythingSelected) {
            list.forEach((n) => selectedIds.add(n.id))
          }
          return {
            notifications: list,
            selectedIds,
            // An empty page means the total was stale; stop asking for more
            // A page with nothing new means the total was stale; stop asking for more
            totalItems: addedNothing ? list.length : data?.pagination?.total_items ?? state.totalItems,
            isFetchingMore: false,
          }
        })
      })
      .catch((error) => {
        console.error(error)
        this.safeSetState({ isFetchingMore: false })
        this.props.onErrorCallback(error)
      })
  }

  loadDataAlerts = () =>
    fetchDataAlerts({ ...this.getAuth() })
      .then((response) => {
        const data = response?.data
        this.safeSetState({
          dataAlerts: [...(data?.custom_alerts ?? []), ...(data?.project_alerts ?? [])],
          dataAlertStatuses: {},
        })
      })
      .catch((error) => console.error(error))

  // ---- Grouped view ----

  resetGrouped = () => {
    this.groupedRequestId++
    this.setState({
      isGroupedLoaded: false,
      grouped: [],
      groupedTotal: 0,
      activeGroupKey: undefined,
      groupOpenId: undefined,
    })
    if (this.state.viewMode === 'grouped') {
      this.loadGrouped()
    }
  }

  // The latest GROUPED_FETCH_LIMIT notifications; the API pages by count, not by date
  loadGrouped = (limit = GROUPED_FETCH_LIMIT) => {
    const requestId = ++this.groupedRequestId
    this.setState({ isGroupedLoading: !this.state.isGroupedLoaded, groupedError: false })

    return this.fetchPage(0, limit)
      .then((data) => {
        if (requestId !== this.groupedRequestId) {
          return
        }
        const grouped = data?.items ?? []
        this.safeSetState(
          (state) => ({
            grouped,
            groupedTotal: data?.pagination?.total_items ?? grouped.length,
            groupedNow: Math.floor(Date.now() / 1000),
            isGroupedLoaded: true,
            isGroupedLoading: false,
            groupOpenId: grouped.some((n) => n.id === state.groupOpenId) ? state.groupOpenId : undefined,
          }),
          this.autoSelectGroup,
        )
      })
      .catch((error) => {
        if (requestId !== this.groupedRequestId) {
          return
        }
        console.error(error)
        this.safeSetState({ isGroupedLoading: false, groupedError: true })
        this.props.onErrorCallback(error)
      })
  }

  canLoadOlder = () => this.state.groupedTotal > this.state.grouped.length

  loadOlder = () => {
    if (this.state.isLoadingOlder || !this.canLoadOlder()) {
      return
    }
    const requestId = this.groupedRequestId
    this.setState({ isLoadingOlder: true })
    return this.fetchPage(this.state.grouped.length, GROUPED_FETCH_LIMIT)
      .then((data) => {
        if (requestId !== this.groupedRequestId) {
          return
        }
        const items = data?.items ?? []
        this.safeSetState((state) => {
          const { list } = appendUnique(state.grouped, items)
          return {
            grouped: list,
            groupedTotal:
              list.length === state.grouped.length ? list.length : data?.pagination?.total_items ?? state.groupedTotal,
            isLoadingOlder: false,
          }
        })
      })
      .catch((error) => {
        console.error(error)
        this.safeSetState({ isLoadingOlder: false })
        this.props.onErrorCallback(error)
      })
  }

  // Grouped by Alert id, so a rename keeps one group. The Alert's current title and message win
  // over the newest notification's, which predates any rename since it last triggered.
  getGroups = () =>
    groupNotifications(this.state.grouped).map((group) => {
      const dataAlert = group.dataAlertId ? findDataAlert(this.state.dataAlerts, group.notifications[0]) : undefined
      if (!dataAlert) {
        return group
      }
      return {
        ...group,
        title: dataAlert.title || group.title,
        message: dataAlert.message ?? group.message,
      }
    })

  getGroupedWindowStart = () => {
    const times = this.state.grouped.map((n) => toUnix(n.created_at)).filter((t) => t !== undefined)
    return times.length ? Math.min(...times) : undefined
  }

  autoSelectGroup = () => {
    const { activeGroupKey, isNarrow } = this.state
    const groups = this.getGroups()
    if (activeGroupKey && groups.some((g) => g.key === activeGroupKey)) {
      return
    }
    this.setState({ activeGroupKey: this.props.autoSelectFirst && !isNarrow ? groups[0]?.key : undefined })
  }

  setViewMode = (viewMode) => {
    if (viewMode === this.state.viewMode) {
      return
    }
    this.exitSelectMode()
    this.setState({ viewMode }, () => {
      if (viewMode === 'grouped' && !this.state.isGroupedLoaded) {
        this.loadGrouped()
      }
    })
    this.props.onViewModeChange(viewMode)
  }

  openGroup = (group) => this.setState({ activeGroupKey: group.key, groupOpenId: undefined })

  openFromGroup = (notification) => {
    this.setState({ groupOpenId: notification.id })
    if (!isNotificationError(notification)) {
      this.loadDetail(notification)
    }
    if (isNotificationUnread(notification)) {
      this.setNotificationState(notification, 'DISMISSED')
    }
  }

  // No endpoint takes a list of ids to mark read, so each unread one is dismissed on its own
  markGroupRead = (group) =>
    Promise.all(group.notifications.filter(isNotificationUnread).map((n) => this.setNotificationState(n, 'DISMISSED')))

  // Public: the host calls this when its unread count changes
  refreshNotifications = () => {
    this.loadDataAlerts()
    if (this.state.isGroupedLoaded) {
      this.loadGrouped(Math.max(GROUPED_FETCH_LIMIT, this.state.grouped.length))
    }
    if (this.state.isSelecting) {
      return
    }

    const requestId = ++this.requestId
    const limit = Math.max(FETCH_LIMIT, this.state.notifications.length)
    return this.fetchPage(0, limit)
      .then((data) => {
        if (requestId !== this.requestId) {
          return
        }
        const notifications = data?.items ?? []
        this.safeSetState((state) => ({
          notifications,
          totalItems: data?.pagination?.total_items ?? notifications.length,
          isLoading: false,
          loadError: false,
          activeId: notifications.some((n) => n.id === state.activeId) ? state.activeId : undefined,
        }))
      })
      .catch((error) => console.error(error))
  }

  loadDetail = (notification) => {
    if (this.state.details[notification.id] || this.detailRequests[notification.id]) {
      return
    }

    const queryResult = notification.payload?.query_result
    if (queryResult) {
      this.setState((state) => ({ details: { ...state.details, [notification.id]: { data: queryResult } } }))
      return
    }

    this.detailRequests[notification.id] = true
    fetchNotification({ ...this.getAuth(), id: notification.id })
      .then((result) => ({ data: result?.payload?.query_result ?? { message: GENERAL_ERROR } }))
      .catch((error) => ({ data: { message: error?.data?.message ?? GENERAL_ERROR } }))
      .then((queryResponse) => {
        delete this.detailRequests[notification.id]
        this.safeSetState((state) => ({ details: { ...state.details, [notification.id]: queryResponse } }))
      })
  }

  // ---- Single notification ----

  setNotificationState = (notification, newState) => {
    const previous = notification.state
    const isRead = newState === 'DISMISSED'
    // Always from the latest list: another update (a delete) may be queued in the same tick
    const update = (list, value) => list.map((n) => (n.id === notification.id ? { ...n, state: value } : n))
    const withState = (value) => (state) => ({
      notifications: update(state.notifications, value),
      grouped: update(state.grouped, value),
    })

    this.setState(withState(newState), () => {
      if (isRead) {
        this.props.onDismissCallback(this.state.notifications)
      } else {
        this.props.onUnreadCallback(this.state.notifications)
      }
    })

    const request = isRead ? dismissNotification : markNotificationAsUnread
    return request({ ...this.getAuth(), notificationId: notification.id })
      .then(() => {
        if (isRead && previous === 'UNACKNOWLEDGED') {
          this.props.onUnacknowledgedCleared({ count: 1 })
        }
        this.props.onChange(this.state.notifications)
      })
      .catch((error) => {
        console.error(error)
        this.safeSetState(withState(previous))
        this.props.onErrorCallback(error)
      })
  }

  openNotification = (notification) => {
    this.setState({ activeId: notification.id })
    // An error notification shows the error, not data, so there is nothing to fetch
    if (!isNotificationError(notification)) {
      this.loadDetail(notification)
    }
    if (isNotificationUnread(notification)) {
      this.setNotificationState(notification, 'DISMISSED')
    }
  }

  toggleRead = (notification) =>
    this.setNotificationState(notification, isNotificationUnread(notification) ? 'DISMISSED' : 'ACKNOWLEDGED')

  removeFromList = (ids) => {
    const idSet = new Set(ids)
    this.setState((state) => {
      const grouped = state.grouped.filter((n) => !idSet.has(n.id))
      return {
        notifications: state.notifications.filter((n) => !idSet.has(n.id)),
        totalItems: Math.max(0, state.totalItems - ids.length),
        activeId: idSet.has(state.activeId) ? undefined : state.activeId,
        grouped,
        groupedTotal: Math.max(0, state.groupedTotal - (state.grouped.length - grouped.length)),
        groupOpenId: idSet.has(state.groupOpenId) ? undefined : state.groupOpenId,
      }
    })
  }

  deleteOne = (notification) => {
    const snapshot = {
      notifications: this.state.notifications,
      totalItems: this.state.totalItems,
      grouped: this.state.grouped,
      groupedTotal: this.state.groupedTotal,
    }
    const index = this.state.notifications.findIndex((n) => n.id === notification.id)
    const next = this.state.notifications[index + 1] ?? this.state.notifications[index - 1]
    const wasActive = notification.id === this.state.activeId
    this.removeFromList([notification.id])
    // Deleting the open notification moves on to its neighbour, as a mail app does
    if (wasActive && next && !this.state.isNarrow) {
      this.openNotification(next)
    }

    return deleteNotification({ ...this.getAuth(), notificationId: notification.id })
      .then(() => {
        if (notification.state === 'UNACKNOWLEDGED') {
          this.props.onUnacknowledgedCleared({ count: 1 })
        }
        this.props.onChange(this.state.notifications)
        this.loadMore()
      })
      .catch((error) => {
        console.error(error)
        this.safeSetState(snapshot)
        this.props.onErrorCallback(error)
      })
  }

  changeDataAlertStatus = (notification, status) => {
    const dataAlertId = notification.payload?.data_alert_id
    return updateDataAlertStatus({
      ...this.getAuth(),
      dataAlertId,
      type: notification.payload?.data_alert_type,
      status,
    })
      .then(() => {
        this.safeSetState((state) => ({ dataAlertStatuses: { ...state.dataAlertStatuses, [dataAlertId]: status } }))
        this.props.onSuccessCallback(
          status === 'ACTIVE'
            ? 'Data Alert reactivated! You will start receiving notifications for this Data Alert again.'
            : 'You will no longer receive notifications like this.',
        )
        this.props.onDataAlertChange()
      })
      .catch((error) => {
        console.error(error)
        this.props.onErrorCallback(error)
      })
  }

  editDataAlert = (dataAlert) => this.modalsRef?.openEditor(dataAlert, getAlertEditTarget(dataAlert))

  // ---- Bulk actions ----

  markAllAsRead = () => {
    const previous = this.state.notifications
    const previousGrouped = this.state.grouped
    const notifications = previous.map((n) => ({ ...n, state: 'DISMISSED' }))
    this.setState({ notifications, grouped: previousGrouped.map((n) => ({ ...n, state: 'DISMISSED' })) })

    return dismissAllNotifications({ ...this.getAuth() })
      .then(() => {
        this.props.onUnacknowledgedCleared({ all: true })
        this.props.onDismissCallback(this.state.notifications)
        this.props.onChange(this.state.notifications)
      })
      .catch((error) => {
        console.error(error)
        this.safeSetState({ notifications: previous, grouped: previousGrouped })
        this.props.onErrorCallback(error)
      })
  }

  fetchAllNotificationIds = async (total) => {
    const ids = new Set()
    while (ids.size < total) {
      const data = await this.fetchPage(ids.size, ID_FETCH_LIMIT)
      const before = ids.size
      ;(data?.items ?? []).forEach((n) => ids.add(n.id))
      if (ids.size === before) {
        break
      }
    }
    return [...ids]
  }

  deleteSelected = async () => {
    const { everythingSelected, selectedIds, totalItems } = this.state
    const snapshot = { notifications: this.state.notifications, totalItems }
    // Only loaded rows are known; a select-everything delete may clear unseen ones beyond them
    const unacknowledged = this.state.notifications.filter(
      (n) => n.state === 'UNACKNOWLEDGED' && (everythingSelected || selectedIds.has(n.id)),
    ).length
    this.setState({ isDeleting: true })

    try {
      let ids
      if (everythingSelected) {
        this.props.onConfirmCallback()
        this.setState({ notifications: [], totalItems: 0, activeId: undefined })
        ids = await this.fetchAllNotificationIds(totalItems)
      } else {
        ids = [...selectedIds]
        this.removeFromList(ids)
      }

      await deleteMultipleNotifications({ ...this.getAuth(), notificationList: ids })
      this.exitSelectMode()
      if (unacknowledged) {
        this.props.onUnacknowledgedCleared({ count: unacknowledged })
      }
      this.props.onSuccessCallback(BULK_DELETE_SUCCESS)
      this.props.onChange(this.state.notifications)
      if (everythingSelected) {
        this.loadFirstPage()
      } else {
        this.loadMore()
      }
    } catch (error) {
      console.error(error)
      this.safeSetState(snapshot)
      this.props.onErrorCallback(error)
      if (everythingSelected) {
        this.loadFirstPage()
      }
    } finally {
      this.safeSetState({ isDeleting: false })
    }
  }

  // ---- Selection ----

  enterSelectMode = () =>
    this.setState({ isSelecting: true, selectedIds: new Set(), everythingSelected: false, lastClickedIndex: undefined })

  exitSelectMode = () =>
    this.safeSetState({
      isSelecting: false,
      selectedIds: new Set(),
      everythingSelected: false,
      lastClickedIndex: undefined,
    })

  onRowClick = (notification, index, event) => {
    if (!this.state.isSelecting) {
      this.openNotification(notification)
      return
    }

    // Read now: React 16 recycles the event before the updater below runs
    const shiftKey = !!event?.shiftKey
    this.setState((state) => {
      const selectedIds = new Set(state.selectedIds)
      const select = !selectedIds.has(notification.id)
      const hasAnchor = shiftKey && state.lastClickedIndex !== undefined
      const [from, to] = hasAnchor
        ? [Math.min(state.lastClickedIndex, index), Math.max(state.lastClickedIndex, index)]
        : [index, index]

      state.notifications.slice(from, to + 1).forEach((n) => {
        if (select) {
          selectedIds.add(n.id)
        } else {
          selectedIds.delete(n.id)
        }
      })

      return { selectedIds, lastClickedIndex: index, everythingSelected: select ? state.everythingSelected : false }
    })
  }

  allLoadedSelected = () =>
    this.state.notifications.length > 0 && this.state.notifications.every((n) => this.state.selectedIds.has(n.id))

  toggleSelectAllLoaded = () => {
    if (this.allLoadedSelected()) {
      this.setState({ selectedIds: new Set(), everythingSelected: false })
    } else {
      this.setState({ selectedIds: new Set(this.state.notifications.map((n) => n.id)) })
    }
  }

  getSelectedCount = () => (this.state.everythingSelected ? this.state.totalItems : this.state.selectedIds.size)

  // ---- Search ----

  onSearchChange = (e) => {
    const search = e.target.value
    this.setState({ search })
    clearTimeout(this.searchTimer)
    this.searchTimer = setTimeout(() => {
      this.exitSelectMode()
      this.loadFirstPage()
      this.resetGrouped()
    }, SEARCH_DEBOUNCE_MS)
  }

  // ---- Render ----

  renderToolbarActions = () => {
    const { showSelectNotificationsButton } = this.props
    const isGrouped = this.state.viewMode === 'grouped'
    const hasNotifications = (isGrouped ? this.state.grouped : this.state.notifications).length > 0
    if (!showSelectNotificationsButton) {
      return null
    }

    return (
      <div className='react-autoql-notifications-toolbar-actions'>
        {!isGrouped && (
          <button
            type='button'
            className='react-autoql-notifications-text-btn'
            disabled={!hasNotifications}
            onClick={this.enterSelectMode}
          >
            Select
          </button>
        )}
        <ConfirmPopover
          title='Mark all as read?'
          confirmText='Yes'
          backText='Cancel'
          popoverParentElement={this.props.popoverParentElement}
          positions={['bottom', 'left', 'top', 'right']}
          align='end'
          onConfirm={this.markAllAsRead}
        >
          <button type='button' className='react-autoql-notifications-text-btn' disabled={!hasNotifications}>
            Mark all as read
          </button>
        </ConfirmPopover>
      </div>
    )
  }

  renderSelectBar = () => {
    const count = this.getSelectedCount()
    const allLoaded = this.allLoadedSelected()
    const someSelected = this.state.selectedIds.size > 0

    return (
      <div className='react-autoql-notifications-select-bar'>
        <button
          type='button'
          role='checkbox'
          aria-checked={allLoaded ? 'true' : someSelected ? 'mixed' : 'false'}
          className='react-autoql-notifications-select-all'
          onClick={this.toggleSelectAllLoaded}
        >
          <SelectCircle checked={allLoaded} indeterminate={someSelected} />
          <span>Select all</span>
        </button>
        <div className='react-autoql-notifications-toolbar-actions'>
          <ConfirmPopover
            title={
              this.state.everythingSelected
                ? `Delete all ${count} notifications?`
                : `Delete ${count} notification${count === 1 ? '' : 's'}?`
            }
            confirmText='Delete'
            backText='Cancel'
            danger
            popoverParentElement={this.props.popoverParentElement}
            positions={['bottom', 'left', 'top', 'right']}
            align='end'
            onConfirm={this.deleteSelected}
            disable={!count}
          >
            <button
              type='button'
              className='react-autoql-notifications-text-btn is-danger'
              disabled={!count || this.state.isDeleting}
            >
              {count ? `Delete (${count})` : 'Delete'}
            </button>
          </ConfirmPopover>
          <button type='button' className='react-autoql-notifications-text-btn' onClick={this.exitSelectMode}>
            Cancel
          </button>
        </div>
      </div>
    )
  }

  renderSelectEverythingBanner = () => {
    const { notifications, totalItems, everythingSelected } = this.state
    if (!this.allLoadedSelected() || totalItems <= notifications.length) {
      return null
    }

    if (everythingSelected) {
      return (
        <div className='react-autoql-notifications-banner'>
          All {totalItems} notifications are selected.{' '}
          <button type='button' onClick={() => this.setState({ selectedIds: new Set(), everythingSelected: false })}>
            Clear selection
          </button>
        </div>
      )
    }

    return (
      <div className='react-autoql-notifications-banner'>
        All {notifications.length} loaded notifications are selected.{' '}
        <button type='button' onClick={() => this.setState({ everythingSelected: true })}>
          Select all {totalItems} notifications
        </button>
      </div>
    )
  }

  renderToolbar = () => (
    <div className='react-autoql-notifications-toolbar'>
      <Input
        className='react-autoql-notifications-search'
        icon='search'
        size='small'
        placeholder='Search by title'
        aria-label='Search notifications by title'
        value={this.state.search}
        onChange={this.onSearchChange}
      />
      {this.renderViewSwitch()}
      {this.renderToolbarActions()}
    </div>
  )

  renderViewSwitch = () => {
    if (!this.props.enableGroupedView || this.state.isSelecting) {
      return null
    }
    const options = [
      { mode: 'single', label: 'Single' },
      { mode: 'grouped', label: 'Grouped by Alert' },
    ]
    return (
      <div className='react-autoql-notifications-view-switch' role='group' aria-label='View'>
        {options.map(({ mode, label }) => (
          <button
            key={mode}
            type='button'
            aria-pressed={this.state.viewMode === mode}
            className={this.state.viewMode === mode ? 'is-selected' : undefined}
            onClick={() => this.setViewMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>
    )
  }

  renderGroupedSummary = () => {
    const { grouped, groupedTotal, groupedNow, isGroupedLoaded, isLoadingOlder } = this.state
    if (!isGroupedLoaded || !grouped.length) {
      return null
    }
    const groupCount = this.getGroups().length
    const windowStart = this.getGroupedWindowStart()
    return (
      <div className='react-autoql-notifications-grouped-summary'>
        <p>
          {grouped.length} notification{grouped.length === 1 ? '' : 's'} from {groupCount} Alert
          {groupCount === 1 ? '' : 's'}
          {windowStart !== undefined && ` · ${formatLoadedSpan(windowStart, groupedNow)}`}
        </p>
        {groupedTotal > grouped.length && (
          <button
            type='button'
            className='react-autoql-notifications-text-btn is-accent'
            disabled={isLoadingOlder}
            onClick={this.loadOlder}
          >
            <Icon type='caret-down' />
            {isLoadingOlder ? 'Loading older' : 'Load older'}
          </button>
        )}
      </div>
    )
  }

  clearSearch = () => this.onSearchChange({ target: { value: '' } })

  renderEmptyState = ({ icon, title, text, action, role }) => (
    <div className='react-autoql-notifications-empty' role={role}>
      <span className='react-autoql-notifications-empty-icon' aria-hidden='true'>
        <Icon type={icon} />
      </span>
      <h3 className='react-autoql-notifications-empty-title'>{title}</h3>
      {text && <p className='react-autoql-notifications-empty-text'>{text}</p>}
      {action}
    </div>
  )

  renderEmpty = () => {
    const isGrouped = this.state.viewMode === 'grouped'
    const loadError = isGrouped ? this.state.groupedError : this.state.loadError
    const search = this.state.search.trim()

    if (loadError) {
      return this.renderEmptyState({
        role: 'alert',
        icon: 'warning-triangle',
        title: 'Notifications couldn’t be loaded',
        text: 'Check your connection, then try again.',
        action: (
          <Button type='default' onClick={() => (isGrouped ? this.loadGrouped() : this.loadFirstPage())}>
            Try again
          </Button>
        ),
      })
    }

    if (search) {
      return this.renderEmptyState({
        icon: 'search',
        title: `No notification titles match “${search}”`,
        text: 'Search looks at notification titles only.',
        action: (
          <button type='button' className='react-autoql-notifications-text-btn' onClick={this.clearSearch}>
            Clear search
          </button>
        ),
      })
    }

    return this.renderEmptyState({
      icon: 'notification',
      title: 'No notifications yet',
      text: 'When one of your Alerts is triggered, its notification shows up here.',
    })
  }

  renderGroupedListPane = () => (
    <div className='react-autoql-notifications-list-pane'>
      {this.isListEmpty() ? (
        this.renderEmpty()
      ) : (
        <GroupedList
          groups={this.getGroups()}
          activeKey={this.state.activeGroupKey}
          windowStart={this.getGroupedWindowStart()}
          now={this.state.groupedNow}
          isLoading={this.state.isGroupedLoading || !this.state.isGroupedLoaded}
          showProjectName={this.props.displayProjectName}
          onGroupClick={this.openGroup}
        />
      )}
    </div>
  )

  renderGroupedDetailPane = () => {
    const group = this.getGroups().find((g) => g.key === this.state.activeGroupKey)
    if (!group) {
      return (
        <div className='react-autoql-notifications-detail-pane is-empty'>
          <span className='react-autoql-notifications-empty-icon is-quiet' aria-hidden='true'>
            <Icon type='notification' />
          </span>
          <p>Select an Alert to see when it triggered.</p>
        </div>
      )
    }

    const dataAlert = findDataAlert(this.state.dataAlerts, group.notifications[0])
    const opened = group.notifications.find((n) => n.id === this.state.groupOpenId)
    if (opened) {
      return this.renderNotificationDetail(opened, {
        showBackButton: true,
        backLabel: group.title,
        onBack: () => this.setState({ groupOpenId: undefined }),
      })
    }

    return (
      <div className='react-autoql-notifications-detail-pane'>
        <GroupDetail
          key={group.key}
          group={group}
          dataAlert={dataAlert}
          dataAlertStatus={this.state.dataAlertStatuses[group.dataAlertId]}
          windowStart={this.getGroupedWindowStart()}
          now={this.state.groupedNow}
          canLoadOlder={this.canLoadOlder()}
          isLoadingOlder={this.state.isLoadingOlder}
          showBackButton={this.state.isNarrow}
          enableSettingsMenu={this.props.enableSettingsMenu}
          enableNotificationsMenu={this.props.enableNotificationsMenu}
          tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
          onBack={() => this.setState({ activeGroupKey: undefined })}
          onLoadOlder={this.loadOlder}
          onMarkGroupRead={() => this.markGroupRead(group)}
          onOpenNotification={this.openFromGroup}
          onChangeDataAlertStatus={(status) => this.changeDataAlertStatus(group.notifications[0], status)}
          onEditDataAlert={this.editDataAlert}
        />
      </div>
    )
  }

  renderListPane = () => {
    const { notifications, isLoading, isFetchingMore, isSelecting, selectedIds, activeId } = this.state
    const isEmpty = !isLoading && notifications.length === 0

    return (
      <div className='react-autoql-notifications-list-pane'>
        {isSelecting && this.renderSelectBar()}
        {isSelecting && this.renderSelectEverythingBanner()}
        {isEmpty ? (
          this.renderEmpty()
        ) : (
          <NotificationList
            notifications={notifications}
            activeId={activeId}
            isLoading={isLoading}
            isFetchingMore={isFetchingMore}
            hasMore={this.hasMore()}
            isSelecting={isSelecting}
            selectedIds={selectedIds}
            showProjectName={this.props.displayProjectName}
            onRowClick={this.onRowClick}
            onLoadMore={this.loadMore}
          />
        )}
      </div>
    )
  }

  getQueryResponseProps = () => ({
    autoQLConfig: {
      ...getAutoQLConfig(this.props.autoQLConfig),
      enableColumnVisibilityManager: false,
      enableNotifications: false,
      enableCSVDownload: false,
      enableDrilldowns: false,
      enableReportProblem: false,
    },
    dataFormatting: this.props.dataFormatting,
    autoChartAggregations: this.props.autoChartAggregations,
    enableCyclicalDates: this.props.enableCyclicalDates,
    enableFilterBtn: this.props.enableFilterBtn,
    enableCustomColumns: this.props.enableCustomColumns,
    enableMagicWand: this.props.enableMagicWand,
    showMagicWandQuoteButton: this.props.showMagicWandQuoteButton,
    enableBillingGate: this.props.enableBillingGate,
    onQuotaExceeded: this.props.onQuotaExceeded,
    valueActionCallbacks: this.props.valueActionCallbacks,
    preferRegularTableInitialDisplayType: this.props.preferRegularTableInitialDisplayType,
    isResizing: this.props.isResizing,
    tooltipID: this.props.tooltipID ?? this.TOOLTIP_ID,
    chartTooltipID: this.props.chartTooltipID ?? this.CHART_TOOLTIP_ID,
    onSuccessCallback: this.props.onSuccessCallback,
    onErrorCallback: this.props.onErrorCallback,
  })

  renderDetailPane = () => {
    const notification = this.state.notifications.find((n) => n.id === this.state.activeId)
    if (!notification) {
      return (
        <div className='react-autoql-notifications-detail-pane is-empty'>
          <span className='react-autoql-notifications-empty-icon is-quiet' aria-hidden='true'>
            <Icon type='notification' />
          </span>
          <p>Select a notification to see its data.</p>
        </div>
      )
    }

    return this.renderNotificationDetail(notification, {
      showBackButton: this.state.isNarrow,
      onBack: () => this.setState({ activeId: undefined }),
    })
  }

  renderNotificationDetail = (notification, { showBackButton, backLabel, onBack }) => {
    const dataAlert = findDataAlert(this.state.dataAlerts, notification)
    return (
      <div className='react-autoql-notifications-detail-pane'>
        <NotificationDetail
          key={notification.id}
          notification={notification}
          dataAlert={dataAlert}
          dataAlertStatus={this.state.dataAlertStatuses[notification.payload?.data_alert_id]}
          queryResponse={this.state.details[notification.id]}
          authentication={this.props.authentication}
          queryResponseProps={this.getQueryResponseProps()}
          popoverParentElement={this.props.popoverParentElement}
          showBackButton={showBackButton}
          backLabel={backLabel}
          enableSettingsMenu={this.props.enableSettingsMenu}
          enableNotificationsMenu={this.props.enableNotificationsMenu}
          onBack={onBack}
          onToggleRead={() => this.toggleRead(notification)}
          onDelete={() => this.deleteOne(notification)}
          onChangeDataAlertStatus={(status) => this.changeDataAlertStatus(notification, status)}
          onEditDataAlert={this.editDataAlert}
          onSuccessCallback={this.props.onSuccessCallback}
          onErrorCallback={this.props.onErrorCallback}
          onDataAlertChange={this.props.onDataAlertChange}
        />
      </div>
    )
  }

  render = () => {
    const { isNarrow } = this.state
    const isGrouped = this.state.viewMode === 'grouped'
    const showDetailOnly = this.isShowingDetail()

    return (
      <ErrorBoundary>
        <div
          ref={(r) => (this.rootRef = r)}
          className={`react-autoql-notifications${isNarrow ? ' is-narrow' : ''}`}
          data-test='react-autoql-notifications'
        >
          {!this.props.tooltipID && <Tooltip tooltipId={this.TOOLTIP_ID} delayShow={500} />}
          {!this.props.chartTooltipID && (
            <Tooltip tooltipId={this.CHART_TOOLTIP_ID} className='react-autoql-chart-tooltip' delayShow={0} />
          )}
          {!showDetailOnly && this.renderToolbar()}
          {!showDetailOnly && isGrouped && this.renderGroupedSummary()}
          <div className={`react-autoql-notifications-panes${this.isListEmpty() ? ' is-empty' : ''}`}>
            {!showDetailOnly && (isGrouped ? this.renderGroupedListPane() : this.renderListPane())}
            {(!isNarrow || showDetailOnly) &&
              !this.isListEmpty() &&
              (isGrouped ? this.renderGroupedDetailPane() : this.renderDetailPane())}
          </div>
          <AlertModals
            ref={(r) => (this.modalsRef = r)}
            authentication={this.props.authentication}
            getAuthenticationForProject={this.props.getAuthenticationForProject}
            customAlerts={this.state.dataAlerts.filter((a) => a.type === 'CUSTOM')}
            tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
            onChange={() => {
              this.loadDataAlerts()
              this.props.onDataAlertChange()
            }}
            onDelete={() => {
              this.refreshNotifications()
              this.props.onDataAlertChange()
            }}
            onErrorCallback={this.props.onErrorCallback}
            onSuccessAlert={this.props.onSuccessCallback}
          />
        </div>
      </ErrorBoundary>
    )
  }
}

export default withTheme(NotificationCenter)
