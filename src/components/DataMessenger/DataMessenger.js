import React from 'react'
import PropTypes from 'prop-types'
import Drawer from 'rc-drawer'
import _isEmpty from 'lodash.isempty'
import { v4 as uuid } from 'uuid'
import { isBrowser, isMobile } from 'react-device-detect'
import {
  mergeSources,
  autoQLConfigDefault,
  dataFormattingDefault,
  getAutoQLConfig,
  CustomColumnTypes,
  normalizeString,
} from 'autoql-fe-utils'
import classNames from 'classnames'
// Components
import { Icon } from '../Icon'
import { ExploreQueries } from '../ExploreQueries'
import { NotificationIcon } from '../Notifications/NotificationIcon'
import { NotificationFeed } from '../Notifications/NotificationFeed'
import { ChatContent } from '../ChatContent'
import { ConfirmPopover } from '../ConfirmPopover'
import { AgentMessenger } from '../AgentMessenger'
import { Tooltip, ChartTooltip } from '../Tooltip'
import { FOLLOW_UPS_DOCS_URL } from '../Onboarding'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'
import ProjectSelect from './ProjectSelect'

// Utils
import { withTheme } from '../../theme'
import { authenticationType, autoQLConfigType, dataFormattingType, valueActionCallbacksType } from '../../props/types'
import { lang, setLanguage } from '../../js/Localization'

// Styles
import 'rc-drawer/assets/index.css'
import './DataMessenger.scss'

export class DataMessenger extends React.Component {
  constructor(props) {
    super(props)

    this.minWidth = 400
    this.minHeight = 400

    this.COMPONENT_KEY = uuid()
    this.HEADER_THICKNESS = 70
    this.SOURCE = mergeSources(props.source, 'data_messenger')
    this.TOOLTIP_ID = `react-autoql-data-messenger-tooltip-${this.COMPONENT_KEY}`
    this.CHART_TOOLTIP_ID = `react-autoql-dm-chart-tooltip-${this.COMPONENT_KEY}`

    // The header's clear-conversation trigger: a quiet text button, sized for a
    // thumb on mobile.
    this.popoverDeleteButtonClass = classNames({
      mobile: isMobile,
      'popover-delete-button': true,
    })

    // The one thing worth adding to the empty state beyond "ask a question": that a
    // thread is a conversation, so the next question can build on the last.
    this.emptyStateSubtitle = (
      <span>
        Get answers from your data in seconds.{' '}
        <a className='empty-state-follow-up-link' href={FOLLOW_UPS_DOCS_URL} target='_blank' rel='noopener noreferrer'>
          Follow up
        </a>{' '}
        to explore further.
      </span>
    )

    this.dprEmptyStateSubtitle = (
      <span>
        Get helpful information about trading and investing, simply by asking a question in your own words. Results are
        returned from content on{' '}
        <a href='https://www.investopedia.com/' target='_blank' rel='noopener noreferrer'>
          Investopedia®
        </a>
        , including applicable reference links.
      </span>
    )

    if (props.enableDataExplorerTab !== undefined) {
      console.warn(
        'enableDataExplorerTab is deprecated - the provided prop will be ignored. The Data Explorer page has been removed; its topic previews, sample queries and search are in Quick Topics.',
      )
    }

    if (props.enableAjaxTableData !== undefined) {
      console.warn(
        'enableAjaxtableData is deprecated - the provided prop will be ignored and the default value of "true" will be used instead.',
      )
    }

    this.state = {
      dataMessengerId: uuid(),
      // The Data Agent's own remount key. Its threads hold live backend sessions,
      // so they have to be dropped when the conversation is cleared or the project
      // changes underneath them - see clearMessages and componentDidUpdate.
      agentMessengerId: uuid(),
      hasError: false,
      activePage: this.getPage(props.defaultTab),
      width: isBrowser ? props.width : '100vw',
      height: props.height,
      isResizing: false,
      isWindowResizing: false,
      placement: this.getPlacementProp(props.placement),
      // Which side of the window the handle was dragged to and how far along it, and the
      // translate that puts it there - see onHandlePointerDown. Undefined until it's moved.
      handlePosition: undefined,
      handleTranslate: undefined,
      isOptionsDropdownOpen: false,
      selectedValueLabel: undefined,
      isSizeMaximum: false,
      // Whether the pointer is close to the drawer's outer edge while maximized,
      // which is what reveals the restore pill there.
      isNearRestoreEdge: false,
      // Whether the thread on screen has anything to clear. Reported by
      // ChatContent (per visible session tab), and all the header's
      // "Clear conversation" button goes on.
      hasClearableMessages: { 'data-messenger': false, dpr: false },
      // The lock itself lives in ChatContent now (see openFilterLockMenu), but
      // integrators read `dataMessengerRef.current.state.hasFilters` to drive
      // their own lock affordances, so it is mirrored back up here.
      hasFilters: false,
    }
  }

  static propTypes = {
    // Global
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,

    // UI
    placement: PropTypes.string,
    maskClosable: PropTypes.bool,
    width: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    height: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    showHandle: PropTypes.bool,
    handleImage: PropTypes.string,
    handleStyles: PropTypes.shape({}),
    enableHandleDrag: PropTypes.bool,
    shiftScreen: PropTypes.bool,
    userDisplayName: PropTypes.string,
    clearOnClose: PropTypes.bool,
    enableVoiceRecord: PropTypes.bool,
    title: PropTypes.string,
    maxMessages: PropTypes.number,
    // How much answer data is held in memory at once. Once an answer has been pushed
    // back past `keepHydratedMessages` other answers, its rows are dropped to a preview
    // and fetched again on request, so the history can be long without the data behind
    // it growing without bound. Answers smaller than `truncateMinRows` are left alone,
    // since fetching them again would cost more than holding them. Both are forwarded
    // to ChatContent, which holds the defaults.
    keepHydratedMessages: PropTypes.number,
    truncateMinRows: PropTypes.number,
    // Headline and supporting line for the centred message shown while the chat is
    // empty. Forwarded to ChatContent, which falls back to its own defaults.
    emptyStateTitle: PropTypes.node,
    emptyStateSubtitle: PropTypes.node,
    // Deprecated and ignored: the Data Explorer page has been removed. Its topic
    // previews, sample queries and search are in Quick Topics.
    enableDataExplorerTab: PropTypes.bool,
    // Deprecated: superseded by Quick Topics. Off by default; only enable it for
    // integrations that haven't migrated yet.
    enableExploreQueriesTab: PropTypes.bool,
    enableNotificationsTab: PropTypes.bool,
    resizable: PropTypes.bool,
    inputPlaceholder: PropTypes.string,
    enableDPRTab: PropTypes.bool,
    // Session-based agent page. defaultTab accepts 'agent' when this is enabled, and
    // openDataMessenger('agent') deep-links to it (including on mobile, where the tab
    // rail isn't rendered).
    enableAgentTab: PropTypes.bool,
    // A bookmark in the chat's input listing the viewer's saved queries, to ask one again with its settings. Only
    // with autoQLConfig.enableQuerySharing.
    enableSavedQueries: PropTypes.bool,
    agentInputPlaceholder: PropTypes.string,
    agentSuggestions: PropTypes.arrayOf(PropTypes.string),
    agentModels: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, label: PropTypes.string })),
    agentModelsEndpoint: PropTypes.string,
    agentDefaultModelId: PropTypes.string,
    // Development only: renders captured session payloads instead of calling the API.
    agentMockResponses: PropTypes.bool,
    // Shows the session id above each thread so it can be copied into a bug report.
    agentDebug: PropTypes.bool,
    dataPageSize: PropTypes.number,
    notificationCount: PropTypes.number,
    defaultOpen: PropTypes.bool,
    popoverParentElement: PropTypes.element,

    enableDynamicCharting: PropTypes.bool,
    defaultTab: PropTypes.string,
    autoChartAggregations: PropTypes.bool,
    enableFilterLocking: PropTypes.bool,
    enableQueryQuickStartTopics: PropTypes.bool,
    enableQueryInputTopics: PropTypes.bool,
    // Turns on query suggestions: the Quick Topics panel's sample queries and the
    // related-queries fallback that answers a failed query with a list of close
    // queries instead of an error. Off by default.
    enableQuerySuggestions: PropTypes.bool,
    // Chat-only related-queries fallback on error; follows enableQuerySuggestions when unset (false for LLM projects).
    enableQuerySuggestionsOnError: PropTypes.bool,
    disableColumnSelectionForDataExplorer: PropTypes.bool,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    enableCyclicalDates: PropTypes.bool,
    // Splits the Data Messenger chat into user sessions: a tab bar with a close
    // button per tab and a "+" for a new one. Each session gets its own UUID,
    // sent along with the queries the user types in it. Default false — no tabs
    // and no session UUID, exactly as before.
    enableSessions: PropTypes.bool,

    // Projects
    projectSelectList: PropTypes.arrayOf(
      PropTypes.shape({
        projectId: PropTypes.string.isRequired,
        displayName: PropTypes.string.isRequired,
      }),
    ),
    selectedProjectId: PropTypes.string,

    // Callbacks
    onNotificationExpandCallback: PropTypes.func,
    onNewNotification: PropTypes.func,
    onNotificationCount: PropTypes.func,
    onVisibleChange: PropTypes.func,
    onErrorCallback: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    onSuccessAlert: PropTypes.func,
    setMobileActivePage: PropTypes.func,
    onProjectSelectChange: PropTypes.func,
    onCreateQueryEvaluationItem: PropTypes.func,
    queryItemActionName: PropTypes.string,
  }

  static defaultProps = {
    // Global
    authentication: {},
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,

    // UI
    placement: 'right',
    maskClosable: true,
    isVisible: true,
    width: 800,
    height: 350,
    showHandle: true,
    handleImage: undefined,
    handleStyles: undefined,
    enableHandleDrag: true,
    shiftScreen: false,
    userDisplayName: 'there',
    clearOnClose: false,
    enableVoiceRecord: true,
    title: 'Data Messenger',
    // Raised from 20 now that the data behind older answers is dropped to a preview
    // once they fall out of the recent history (see ChatContent's keepHydratedMessages).
    // What a message costs to keep no longer scales with the size of its result, so the
    // limit can be about how far back it is useful to scroll instead.
    maxMessages: 50,
    emptyStateTitle: undefined,
    emptyStateSubtitle: undefined,
    enableExploreQueriesTab: false,
    enableNotificationsTab: false,
    resizable: true,
    inputPlaceholder: undefined,
    dataPageSize: undefined,
    notificationCount: undefined,
    defaultOpen: false,
    popoverParentElement: undefined,
    enableCyclicalDates: false,

    // Projects
    projectSelectList: undefined,
    selectedProjectId: undefined,

    enableDynamicCharting: true,
    defaultTab: 'data-messenger',
    autoChartAggregations: true,
    enableFilterLocking: false,
    enableQueryQuickStartTopics: true,
    enableQueryInputTopics: true,
    enableQuerySuggestions: false,
    enableDPRTab: false,
    enableAgentTab: false,
    enableSavedQueries: true,
    agentInputPlaceholder: undefined,
    agentSuggestions: undefined,
    agentModels: undefined,
    agentModelsEndpoint: undefined,
    agentDefaultModelId: undefined,
    agentMockResponses: false,
    agentDebug: false,
    mobileActivePage: 'data-messenger',
    disableColumnSelectionForDataExplorer: false,
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    enableSessions: false,
    setMobileActivePage: () => {},
    // Callbacks
    onNotificationExpandCallback: () => {},
    onNewNotification: () => {},
    onNotificationCount: () => {},
    onVisibleChange: () => {},
    onErrorCallback: () => {},
    valueActionCallbacks: undefined,
    onSuccessAlert: () => {},
    onProjectSelectChange: () => {},
    onCreateQueryEvaluationItem: undefined,
    queryItemActionName: 'Add Query Evaluation Item',
  }

  componentDidMount = () => {
    this._isMounted = true

    try {
      window.addEventListener('resize', this.onWindowResize)
    } catch (error) {
      console.error(error)
      this.setState({ hasError: true })
    }

    if (this.props.defaultOpen && !this.isOpen()) {
      this.openDataMessenger()
    }
  }

  componentDidUpdate = (prevProps, prevState) => {
    try {
      const nextState = {}

      if (this.props.placement !== prevProps.placement) {
        nextState.placement = this.getPlacementProp(this.props.placement)
        // A new placement moves the handle's resting spot, so it starts over from there
        nextState.handlePosition = undefined
        nextState.handleTranslate = undefined
      }
      if (this.state.isSizeMaximum !== prevState.isSizeMaximum) {
        this.forceUpdate()
      }

      if (
        typeof this.props.notificationCount === CustomColumnTypes.NUMBER &&
        this.props.notificationCount !== prevProps.notificationCount
      ) {
        this.refreshNotifications()
      }

      if (!this.state.isVisible && prevState.isVisible && this.props.clearOnClose) {
        this.setState({ dataMessengerId: uuid() })
      }

      // A project switch only calls clearMessages() for the page being looked at,
      // but an agent thread left over from the old project would resume its
      // session_id against the new project's credentials. So the agent is reset on
      // the change itself, whichever page is showing.
      if (this.props.selectedProjectId !== prevProps.selectedProjectId) {
        nextState.agentMessengerId = uuid()
      }

      if (this.state.activePage !== prevState.activePage) {
        nextState.selectedValueLabel = undefined
      }

      if (!_isEmpty(nextState)) {
        this.setState({
          ...nextState,
        })
      }
    } catch (error) {
      console.error(error)
      this.setState({ hasError: true })
    }
  }

  componentWillUnmount() {
    try {
      this._isMounted = false
      window.removeEventListener('resize', this.onWindowResize)
      this.stopResizingDrawer()
      this.stopTrackingPillPointer()
      this.stopDraggingHandle()

      clearTimeout(this.windowResizeTimer)
      clearTimeout(this.executeQueryTimeout)
    } catch (error) {}
  }
  onError = () => this.props.onErrorCallback('Something went wrong when creating this notification. Please try again.')

  onSave = () => {
    this.props.onSuccessAlert('Notification created!')
    this.setState({ isDataAlertModalVisible: false })
  }

  onClose = () => {
    this.setState({ isDataAlertModalVisible: false })
  }

  refreshNotifications = () => {
    this.notificationListRef?.refreshNotifications('dm')
  }

  // The drawer used to leave a sliver of the page uncovered for the old side
  // tabs. Those are gone, so maximizing now takes the full viewport.
  getMaxWidthAndHeightFromDocument = () => {
    const maxWidth = Math.max(document.documentElement.clientWidth, window.innerWidth || 0)
    const maxHeight = Math.max(document.documentElement.clientHeight, window.innerHeight || 0)
    return { maxWidth, maxHeight }
  }

  onWindowResize = () => {
    if (!this.state.isWindowResizing) {
      this.setState({
        isWindowResizing: true,
      })
    }

    clearTimeout(this.windowResizeTimer)
    this.windowResizeTimer = setTimeout(() => {
      this.setState({
        isWindowResizing: false,
      })
      this.placeHandle()
    }, 300)
  }

  // The page to show for a tab name. 'data-explorer' is still accepted from
  // integrations written before that page was removed, and lands on the chat.
  getPage = (tab) => (tab === 'data-explorer' ? 'data-messenger' : tab)

  openDataMessenger = (tab) => {
    const page = this.getPage(tab)

    if (isMobile) {
      if (this.state.isVisible) {
        this.setState({ activePage: page })
        return
      }
    }

    if (page) {
      this.setState({ activePage: page })
    } else if (isMobile && this.props.mobileActivePage === 'data-messenger') {
      this.setState({ activePage: 'data-messenger' })
    }

    if (!this.isOpen()) {
      this.dmRef.setState({ open: true })
    }
  }

  closeDataMessenger = () => {
    this.dmRef.setState({ open: false })
    this.setState({ isVisible: false })
  }

  openExploreQueries = (topic) => {
    this.setState({ activePage: 'explore-queries' }, () => {
      if (topic && this.exploreQueriesRef?.animateQITextAndSubmit) {
        this.exploreQueriesRef?.animateQITextAndSubmit(topic)
      }
    })
  }

  // Deprecated: the Data Explorer page has been removed (its topic previews, sample
  // queries and search are in Quick Topics). Kept, doing nothing, so host apps that
  // still call it don't break.
  openDataExplorer = () => {
    console.warn(
      'openDataExplorer is deprecated and does nothing - the Data Explorer page has been removed. Its topic previews, sample queries and search are in Quick Topics.',
    )
  }

  hasSavedQueries = () =>
    !!this.props.enableSavedQueries && !!getAutoQLConfig(this.props.autoQLConfig).enableQuerySharing

  // Opens the saved queries menu in the chat's input (the "View" link after a save)
  openSavedQueries = () => {
    this.setState({ activePage: 'data-messenger' })
    this.dataMessengerContentRef?.openSavedQueries?.()
  }

  // Asks a saved query in the chat with its added columns, filters and sorting, its answer shown the way it was saved
  // and its question saying what those settings are. For a host to hand Data Messenger a saved query, e.g. from a
  // link to a share.
  continueSavedQuery = (share) => {
    this.openDataMessenger('data-messenger')
    clearTimeout(this.executeQueryTimeout)
    // After the chat is open, so its input is there to ask it
    this.executeQueryTimeout = setTimeout(() => this.dataMessengerContentRef?.askSavedQuery?.(share), 500)
  }

  openNotificationFeed = () => {
    if (isMobile) {
      this.props.setMobileActivePage('notification-feed')
    }
    if (this.notificationBadgeRef) {
      this.notificationBadgeRef.resetCount()
    }
    this.setState({ activePage: 'notifications' })
  }

  // The drawer can end up filling the viewport without having been maximized -
  // shrinking the window below the drawer's size makes `getDrawerWidth/Height`
  // clamp it to the edge. That reads as maximized to the user, so the controls
  // have to treat it as maximized too.
  isEffectivelyMaximized = () => {
    if (this.state.isSizeMaximum) {
      return true
    }

    const { maxWidth, maxHeight } = this.getMaxWidthAndHeightFromDocument()
    const placement = this.state.placement

    if (placement === 'top' || placement === 'bottom') {
      return this.state.height >= maxHeight
    }

    return this.state.width >= maxWidth
  }

  // Restoring goes back to the size the drawer had before maximizing, falling
  // back to the configured width/height. Either one can still be as large as
  // the viewport (a shrunken window, or a configured size bigger than the
  // screen), so the result is clamped down to leave the drawer visibly smaller
  // than the window - otherwise "restore" would appear to do nothing.
  getRestoreSize = (preMaximizeSize, propSize, maxSize, minSize) => {
    const size = preMaximizeSize ?? propSize

    // Non-numeric sizes ('80vw', '500px') can't be compared to the viewport, so
    // they're passed through untouched
    if (!Number(size) || size < maxSize) {
      return size
    }

    return Math.max(Math.min(Math.round(maxSize * 0.75), maxSize - 50), Math.min(minSize, maxSize))
  }

  // `isSizeMaximum` is the source of truth for the maximized state - comparing
  // the stored width against the viewport breaks as soon as the window is
  // resized - but the drawer can also be pinned to the viewport edge without it
  // (see `isEffectivelyMaximized`), which restores the same way.
  toggleFullScreen = (isFullScreen, maxWidth, maxHeight) => {
    const nextState = isFullScreen
      ? {
          width: this.getRestoreSize(this.state.preMaximizeWidth, this.props.width, maxWidth, this.minWidth),
          height: this.getRestoreSize(this.state.preMaximizeHeight, this.props.height, maxHeight, this.minHeight),
          isSizeMaximum: false,
        }
      : {
          preMaximizeWidth: this.state.width,
          preMaximizeHeight: this.state.height,
          width: maxWidth,
          height: maxHeight,
          isSizeMaximum: true,
        }

    this.setState({ ...nextState, isResizing: true }, () => {
      this.setState({ isResizing: false })
    })
  }

  getHandleProp = () => {
    if (this.props.customHandle !== undefined) {
      return this.props.customHandle
    } else if (this.props.showHandle) {
      return (
        <div
          ref={(r) => (this.drawerHandle = r)}
          className={`drawer-handle
            ${this.state.isVisible ? ' hide' : ''}
            ${this.props.handleImage ? '' : ' default-logo'}
            ${this.props.enableHandleDrag ? ' draggable' : ''}`}
          style={
            // Only a dragged handle sets translate, so the host's own handleStyles stand until then
            this.props.enableHandleDrag && this.state.handleTranslate
              ? { ...this.props.handleStyles, translate: this.getHandleTranslateStyle(this.state.handleTranslate) }
              : this.props.handleStyles
          }
          onPointerDown={this.props.enableHandleDrag ? this.onHandlePointerDown : undefined}
          onClickCapture={this.onHandleClickCapture}
          data-test='data-messenger-handle'
        >
          {this.props.handleImage ? (
            <img src={this.props.handleImage} height='22px' width='22px' draggable='false' />
          ) : (
            // The product mark, matching the drawer's own header - the bubbles
            // were a second, unrelated logo for the same thing.
            <Icon type='react-autoql-logo' size={24} />
          )}
        </div>
      )
    }
    return false
  }

  // The handle can be dragged out of the way of whatever the host page has under it.
  // It moves freely while held, and on release snaps to the nearest side of the window
  // with a small bounce. Only the handle moves - the drawer still opens from its own
  // placement. Where it was put lasts until the page reloads.
  HANDLE_DRAG_THRESHOLD = 4
  HANDLE_EDGE_MARGIN = 8
  HANDLE_BOUNCE_PX = 6
  HANDLE_BOUNCE_DURATION = 420

  getHandleTranslateStyle = (translate) => (translate ? `${translate.x}px ${translate.y}px` : undefined)

  // The handle element itself. rc-drawer replaces the handle's ref with its own, so it's
  // found through the drawer's id instead.
  getHandleElement = () =>
    document.querySelector?.(`#react-autoql-drawer-${this.COMPONENT_KEY} .drawer-handle`) ?? undefined

  getViewportSize = () => ({
    width: document.documentElement.clientWidth || window.innerWidth,
    height: document.documentElement.clientHeight || window.innerHeight,
  })

  // Where the handle sits with no translate
  getHandleRestingRect = (el, translate) => {
    const rect = el.getBoundingClientRect()
    return {
      left: rect.left - translate.x,
      right: rect.right - translate.x,
      top: rect.top - translate.y,
      bottom: rect.bottom - translate.y,
    }
  }

  // How far in from the drawer's edge the handle rests, so it sits the same distance in
  // from whichever side it's snapped to
  getHandleInset = (resting) => {
    const { width, height } = this.getViewportSize()
    switch (this.getPlacementProp()) {
      case 'left':
        return resting.left
      case 'top':
        return resting.top
      case 'bottom':
        return height - resting.bottom
      default:
        return width - resting.right
    }
  }

  // The translate that puts the handle on `side`, `along` px from that side's start (its
  // top, or its left for the top and bottom sides), kept inside the window
  getHandleTranslateFor = ({ side, along }, resting) => {
    const { width, height } = this.getViewportSize()
    const handleWidth = resting.right - resting.left
    const handleHeight = resting.bottom - resting.top
    const inset = Math.max(this.getHandleInset(resting), 0)
    const margin = this.HANDLE_EDGE_MARGIN
    const clamp = (value, max) => Math.min(Math.max(value, margin), max - margin)

    let left
    let top
    if (side === 'left' || side === 'right') {
      top = clamp(along, height - handleHeight)
      left = side === 'left' ? inset : width - inset - handleWidth
    } else {
      left = clamp(along, width - handleWidth)
      top = side === 'top' ? inset : height - inset - handleHeight
    }

    return { x: Math.round(left - resting.left), y: Math.round(top - resting.top) }
  }

  // Re-fits a moved handle to the window. Skipped while the drawer is open, since the
  // handle travels with the drawer's edge then - see onDrawerAfterVisibleChange.
  placeHandle = () => {
    const { handlePosition, handleTranslate } = this.state
    if (!handlePosition || this.isOpen()) {
      return
    }

    const el = this.getHandleElement()
    if (!el) {
      return
    }

    const resting = this.getHandleRestingRect(el, handleTranslate ?? { x: 0, y: 0 })
    const translate = this.getHandleTranslateFor(handlePosition, resting)
    if (translate.x !== handleTranslate?.x || translate.y !== handleTranslate?.y) {
      this.setState({ handleTranslate: translate })
    }
  }

  onDrawerAfterVisibleChange = (isOpen) => {
    if (!isOpen) {
      this.placeHandle()
    }
  }

  onHandlePointerDown = (e) => {
    // Only the main button drags - a right or middle press is left to the browser
    if (e.button !== 0) {
      return
    }

    // Caught mid-bounce, it carries on from where it was going to land
    this.handleBounce?.cancel()

    const el = e.currentTarget
    const current = this.state.handleTranslate ?? { x: 0, y: 0 }
    const resting = this.getHandleRestingRect(el, current)
    const { width, height } = this.getViewportSize()
    const margin = this.HANDLE_EDGE_MARGIN

    this.didDragHandle = false
    this.handleDrag = {
      el,
      startX: e.clientX,
      startY: e.clientY,
      current,
      resting,
      bounds: {
        minX: margin - resting.left,
        maxX: width - margin - resting.right,
        minY: margin - resting.top,
        maxY: height - margin - resting.bottom,
      },
      isDragging: false,
    }

    // Captured, so the page still hears the release when it happens over an iframe or
    // outside the window. If the capture is lost anyway, the drag ends there.
    el.setPointerCapture?.(e.pointerId)
    el.addEventListener('lostpointercapture', this.stopDraggingHandle)
    document.addEventListener('pointermove', this.onHandlePointerMove)
    document.addEventListener('pointerup', this.stopDraggingHandle)
    document.addEventListener('pointercancel', this.stopDraggingHandle)
  }

  onHandlePointerMove = (e) => {
    const drag = this.handleDrag
    if (!drag) {
      return
    }

    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY

    // A press only becomes a drag once the pointer moves a few px, so a slightly shaky
    // click still opens the drawer
    if (!drag.isDragging) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= this.HANDLE_DRAG_THRESHOLD) {
        return
      }
      drag.isDragging = true
      this.didDragHandle = true
      drag.el.classList.add('dragging')
    }

    const { bounds } = drag
    drag.x = Math.min(Math.max(drag.current.x + dx, bounds.minX), bounds.maxX)
    drag.y = Math.min(Math.max(drag.current.y + dy, bounds.minY), bounds.maxY)
    drag.el.style.translate = this.getHandleTranslateStyle(drag)
  }

  stopDraggingHandle = () => {
    document.removeEventListener('pointermove', this.onHandlePointerMove)
    document.removeEventListener('pointerup', this.stopDraggingHandle)
    document.removeEventListener('pointercancel', this.stopDraggingHandle)

    const drag = this.handleDrag
    this.handleDrag = undefined
    drag?.el.removeEventListener('lostpointercapture', this.stopDraggingHandle)
    if (!drag?.isDragging) {
      return
    }

    // Snaps to whichever side of the window its centre is closest to
    const { el, resting, x, y } = drag
    const { width, height } = this.getViewportSize()
    const centerX = (resting.left + resting.right) / 2 + x
    const centerY = (resting.top + resting.bottom) / 2 + y
    const distances = { left: centerX, right: width - centerX, top: centerY, bottom: height - centerY }
    const side = Object.keys(distances).reduce((closest, s) => (distances[s] < distances[closest] ? s : closest))
    const along = side === 'left' || side === 'right' ? resting.top + y : resting.left + x

    const handlePosition = { side, along }
    const translate = this.getHandleTranslateFor(handlePosition, resting)

    el.classList.remove('dragging')
    el.style.translate = this.getHandleTranslateStyle(translate)
    this.bounceHandle(el, { x, y }, translate, side)

    if (this._isMounted) {
      this.setState({ handlePosition, handleTranslate: translate })
    }
  }

  // Slides onto the side, runs a few px into it, and settles back. A fixed overshoot
  // rather than an overshooting easing, which would scale with how far it travels.
  bounceHandle = (el, from, to, side) => {
    if (!el.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    const bounce = this.HANDLE_BOUNCE_PX
    const past = {
      left: { x: to.x - bounce, y: to.y },
      right: { x: to.x + bounce, y: to.y },
      top: { x: to.x, y: to.y - bounce },
      bottom: { x: to.x, y: to.y + bounce },
    }[side]

    this.handleBounce = el.animate(
      [
        { translate: this.getHandleTranslateStyle(from), easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
        { translate: this.getHandleTranslateStyle(past), offset: 0.6, easing: 'ease-out' },
        { translate: this.getHandleTranslateStyle(to) },
      ],
      { duration: this.HANDLE_BOUNCE_DURATION },
    )
  }

  // The click that ends a drag isn't a click on the handle. It's stopped before it
  // reaches rc-drawer's own onClick, which is what toggles the drawer.
  onHandleClickCapture = (e) => {
    if (this.didDragHandle) {
      this.didDragHandle = false
      e.stopPropagation()
      e.preventDefault()
    }
  }

  getDrawerHeight = () => {
    if (this.state.placement === 'right' || this.state.placement === 'left') {
      return isMobile ? 'calc(100% - 50px)' : '100vh'
    }

    const { maxHeight } = this.getMaxWidthAndHeightFromDocument()

    if (this.state.isSizeMaximum || this.state.height > maxHeight) {
      return maxHeight
    }

    return this.state.height
  }

  getDrawerWidth = () => {
    if (this.state.placement === 'top' || this.state.placement === 'bottom') {
      return '100vw'
    }

    const { maxWidth } = this.getMaxWidthAndHeightFromDocument()

    if (this.state.isSizeMaximum || this.state.width > maxWidth) {
      return maxWidth
    }

    return this.state.width
  }

  getPlacementProp = () => {
    const { placement } = this.props
    let formattedPlacement
    if (typeof placement === 'string') {
      formattedPlacement = normalizeString(placement)
      if (
        formattedPlacement === 'right' ||
        formattedPlacement === 'left' ||
        formattedPlacement === 'bottom' ||
        formattedPlacement === 'top'
      ) {
        return formattedPlacement
      }
    }
    return 'right'
  }

  onDrawerChange = (isOpen) => {
    if (!isOpen) {
      this.setState({
        selectedValueLabel: undefined,
        isVisible: false,
      })
    } else {
      this.setState({ isVisible: true })
    }
  }

  onTopicClick = (...params) => {
    this.dataMessengerContentRef?.animateInputTextAndSubmit(...params)
  }

  getCustomToolbarOptions = () => {
    const customToolbarOptions = [...(this.props.customToolbarOptions || [])]
    if (!this.props.onCreateQueryEvaluationItem) {
      return customToolbarOptions
    }

    return [
      ...customToolbarOptions,
      {
        name: this.props.queryItemActionName || 'Add Query Evaluation Item',
        icon: 'plus',
        callback: async (queryToolbarPayload) => {
          try {
            await this.props.onCreateQueryEvaluationItem(queryToolbarPayload)
            this.props.onSuccessAlert?.(`${this.props.queryItemActionName || 'Add Query Evaluation Item'} succeeded.`)
          } catch (error) {
            console.error(error)
            this.props.onErrorCallback?.(
              error?.response?.data?.data || error?.message || 'Failed to create Query Evaluation Item.',
            )
          }
        },
      },
    ]
  }

  handleClearQueriesDropdown = () => {
    if (!this.clearQueriesDropdown) {
      return
    }

    if (this.clearQueriesDropdown.style.display === 'block') {
      this.clearQueriesDropdown.style.display = 'none'
    } else {
      this.clearQueriesDropdown.style.display = 'block'
    }
  }

  clearMessages = () => {
    if (this.state.activePage === 'data-messenger') {
      this.dataMessengerContentRef?.clearMessages()
    } else if (this.state.activePage === 'dpr') {
      this.dprMessengerContentRef?.clearMessages()
    } else if (this.state.activePage === 'agent') {
      // The agent has no clearMessages of its own to call: a thread is a live
      // backend session, so clearing it means starting over with fresh ones -
      // hence the remount. Without this branch the header's clear, the project
      // select and a consumer's dataMessengerRef.current.clearMessages() all did
      // nothing at all on this page.
      this.setState({ agentMessengerId: uuid() })
    }
    this.setState({ isOptionsDropdownOpen: false })
  }

  // The page switcher lives inline in the header as a row of icon buttons rather than on a
  // rail outside the drawer, so the drawer's left edge belongs entirely to the resize handle.
  renderHeaderNav = () => {
    const enableNotifications =
      this.props.enableNotificationsTab && getAutoQLConfig(this.props.autoQLConfig).enableNotifications

    if (
      !this.props.enableExploreQueriesTab &&
      !enableNotifications &&
      !this.props.enableDPRTab &&
      !this.props.enableAgentTab
    ) {
      return null
    }

    const page = this.state.activePage
    const navBtnClass = (forPage) => `react-autoql-header-nav-btn${page === forPage ? ' active' : ''}`

    return (
      <>
        <span className='react-autoql-header-divider' />
        <div className='react-autoql-header-nav'>
          <button
            className={navBtnClass('data-messenger')}
            onClick={() => this.setState({ activePage: 'data-messenger' })}
            data-tooltip-content='Home'
            data-tooltip-id={this.TOOLTIP_ID}
          >
            <Icon type='react-autoql-bubbles-outlined' />
          </button>
          {/* Deprecated — Quick Topics replaces this page. */}
          {this.props.enableExploreQueriesTab && (
            <button
              className={`${navBtnClass('explore-queries')} react-autoql-explore-queries`}
              onClick={() => this.setState({ activePage: 'explore-queries' })}
              data-tooltip-content={lang.exploreQueries}
              data-tooltip-id={this.TOOLTIP_ID}
            >
              <Icon type='light-bulb' />
            </button>
          )}
          {enableNotifications && (
            <button
              className={`${navBtnClass('notifications')} react-autoql-notifications`}
              onClick={() => {
                if (this.notificationBadgeRef) {
                  this.notificationBadgeRef.resetCount()
                }
                this.setState({ activePage: 'notifications' })
              }}
              data-tooltip-content='Notifications'
              data-tooltip-id={this.TOOLTIP_ID}
            >
              <div className='data-messenger-notification-btn'>
                <NotificationIcon
                  ref={(r) => (this.notificationBadgeRef = r)}
                  authentication={this.props.authentication}
                  clearCountOnClick={false}
                  overflowCount={9}
                  count={this.props.notificationCount}
                  useDot
                  onCount={this.props.onNotificationCount}
                  onErrorCallback={this.props.onErrorCallback}
                  onNewNotification={(count) => {
                    this.props.onNewNotification(count)
                  }}
                />
              </div>
            </button>
          )}
          {this.props.enableAgentTab && (
            <button
              className={`${navBtnClass('agent')} react-autoql-agent`}
              data-test='data-messenger-agent-tab'
              onClick={() => this.setState({ activePage: 'agent' })}
              data-tooltip-content={lang.agent}
              data-tooltip-id={this.TOOLTIP_ID}
            >
              <Icon type='sparkles' />
            </button>
          )}
          {this.props.enableDPRTab && (
            <button
              className={`${navBtnClass('dpr')} react-autoql-dpr`}
              onClick={() => this.setState({ activePage: 'dpr' })}
              data-tooltip-content='Education'
              data-tooltip-id={this.TOOLTIP_ID}
            >
              <Icon type='grad-cap' />
            </button>
          )}
        </div>
      </>
    )
  }

  // The filter lock moved into ChatContent (it sits at the head of the query
  // input now rather than in this header), but these stay part of this
  // component's public surface: hosts drive the lock through the Data Messenger
  // ref - opening it from their own mobile chrome, and reading `hasFilters` to
  // badge their lock button.
  openFilterLockMenu = () => {
    this.dataMessengerContentRef?.openFilterLockMenu()
  }

  closeFilterLockMenu = () => {
    this.dataMessengerContentRef?.closeFilterLockMenu()
  }

  onFilterLockChange = (filters) => {
    const hasFilters = !!filters?.length
    if (hasFilters !== this.state.hasFilters) {
      this.setState({ hasFilters })
    }
  }

  setHasClearableMessages = (page, hasContent) => {
    this.setState((state) => {
      if (state.hasClearableMessages[page] === hasContent) {
        return null
      }

      return { hasClearableMessages: { ...state.hasClearableMessages, [page]: hasContent } }
    })
  }

  // Clearing lives in the header rather than over the thread: it's always in the
  // same place, it costs the conversation no room, and clearMessages sends it to
  // the page you're actually looking at. Only rendered once there is something to
  // clear, and only on a page where closing the thread is otherwise impossible:
  // with sessions on, the chat's tab bar already closes a thread (and the Data
  // Agent's always does), so a second way to do the same thing just crowds the
  // header. The DPR tab never gets a tab bar (see renderDPRContent), so it keeps
  // the button even with sessions enabled. The filter lock moved out of the
  // header the other way: it scopes the next query, so it belongs at the head of
  // the input rather than beside the window controls (see
  // renderDataMessengerContent).
  renderRightHeaderContent = () => {
    const { activePage } = this.state

    if (!this.state.hasClearableMessages[activePage]) {
      return null
    }

    if (activePage === 'agent' || (activePage === 'data-messenger' && this.props.enableSessions)) {
      return null
    }

    return (
      <ConfirmPopover
        className='react-autoql-drawer-header-btn clear-all'
        popoverParentElement={this.messengerDrawerRef}
        title={lang.clearDataResponses}
        onConfirm={this.clearMessages}
        confirmText='Clear'
        backText='Cancel'
        positions={['bottom', 'left', 'top', 'right']}
        align='end'
      >
        <button
          data-tooltip-content={lang.clearQueriesTooltip}
          data-tooltip-id={this.TOOLTIP_ID}
          className={this.popoverDeleteButtonClass}
        >
          Clear conversation
        </button>
      </ConfirmPopover>
    )
  }

  hasProjectSelect = () => {
    return !!this.props?.autoQLConfig?.enableProjectSelect && this.props?.projectSelectList?.length > 0
  }

  // The project switcher sits with the right-hand controls instead of taking the
  // title's place, so the page name stays put whichever project is active.
  renderProjectSelect = () => {
    if (!this.hasProjectSelect()) {
      return null
    }

    return (
      <ProjectSelect
        projects={this.props.projectSelectList}
        value={this.props.selectedProjectId}
        popoverParentElement={this.messengerDrawerRef}
        tooltipID={this.TOOLTIP_ID}
        onChange={(projectId) => {
          this.clearMessages()
          this.props.onProjectSelectChange(projectId)
        }}
      />
    )
  }

  getPageTitle = (page) => {
    switch (page) {
      case 'data-messenger':
        return this.props.title
      case 'explore-queries':
        return lang.exploreQueries
      case 'notifications':
        return lang.notifications
      case 'dpr':
        return lang.education
      case 'agent':
        return lang.agent
      default:
        return ''
    }
  }

  // The pages the header nav can switch to
  getHeaderPages = () => {
    const enableNotifications =
      this.props.enableNotificationsTab && getAutoQLConfig(this.props.autoQLConfig).enableNotifications
    return [
      'data-messenger',
      this.props.enableExploreQueriesTab && 'explore-queries',
      enableNotifications && 'notifications',
      this.props.enableAgentTab && 'agent',
      this.props.enableDPRTab && 'dpr',
    ].filter(Boolean)
  }

  // The tab buttons sit right after the title, so the title keeps the width of the longest one: every page's title
  // is in the same grid cell, the others hidden. Switching tabs then doesn't move the buttons.
  renderHeaderTitle = () => {
    const { activePage } = this.state
    const otherTitles = this.getHeaderPages()
      .filter((page) => page !== activePage)
      .map(this.getPageTitle)
      .filter(Boolean)

    return (
      <div className='header-title-stack'>
        <div className='header-title'>{this.getPageTitle(activePage)}</div>
        {otherTitles.map((title) => (
          <div key={title} className='header-title-sizer' aria-hidden={true}>
            {title}
          </div>
        ))}
      </div>
    )
  }

  isOpen = () => {
    return !!this.dmRef?.state?.open
  }

  shouldRenderPage = (page) => {
    return this.state.activePage === page && this.isOpen()
  }

  // Whether the page occupies layout, independent of whether the drawer is open. The closed drawer is
  // hidden by its own transform/opacity, so the active page can stay laid out with real dimensions -
  // that is what lets Tabulator keep its measurements instead of remounting on every open.
  isActivePage = (page) => {
    return this.state.activePage === page
  }

  renderHeaderContent = () => {
    return (
      <>
        <div className={`react-autoql-header-left-container ${isMobile ? 'mobile-hidden' : ''}`}>
          <Icon type='react-autoql-logo' className='react-autoql-header-logo' />
          {!isMobile && <div className='react-autoql-header-center-container'>{this.renderHeaderTitle()}</div>}
          {isBrowser ? this.renderHeaderNav() : null}
        </div>
        <div className={`react-autoql-header-right-container ${isMobile ? 'mobile-hidden' : ''}`}>
          {this.renderProjectSelect()}
          {this.renderRightHeaderContent()}
          {isBrowser ? (
            <>
              {/* No full screen controls here: maximizing and restoring are both
                  pills on the drawer's outer edge (renderMaximizeHandle and
                  renderRestoreHandle). */}
              <button
                onClick={this.closeDataMessenger}
                className={'react-autoql-drawer-header-btn'}
                data-tooltip-content={lang.closeDataMessenger}
                data-tooltip-id={this.TOOLTIP_ID}
              >
                <Icon type='close' />
              </button>
            </>
          ) : null}
        </div>
      </>
    )
  }

  renderBodyContent = () => {
    return (
      <>
        {this.renderDataMessengerContent()}
        {this.renderExploreQueriesContent()}
        {this.renderNotificationsContent()}
        {this.renderDPRContent()}
        {this.renderAgentContent()}
      </>
    )
  }

  renderAgentContent = () => {
    if (!this.props.enableAgentTab) {
      return null
    }

    return (
      <ErrorBoundary>
        <AgentMessenger
          data-test='data-messenger-agent-content'
          key={`${this.state.dataMessengerId}-${this.state.agentMessengerId}`}
          shouldRender={this.shouldRenderPage('agent')}
          isActivePage={this.isActivePage('agent')}
          authentication={this.props.authentication}
          dataFormatting={this.props.dataFormatting}
          isResizing={this.state.isResizing || this.state.isWindowResizing}
          placeholder={this.props.agentInputPlaceholder}
          suggestions={this.props.agentSuggestions}
          models={this.props.agentModels}
          modelsEndpoint={this.props.agentModelsEndpoint}
          defaultModelId={this.props.agentDefaultModelId}
          enableMockResponses={this.props.agentMockResponses}
          debug={this.props.agentDebug}
          enableVoiceRecord={this.props.enableVoiceRecord}
          tooltipID={this.TOOLTIP_ID}
          onErrorCallback={this.props.onErrorCallback}
        />
      </ErrorBoundary>
    )
  }

  renderDataMessengerContent = () => {
    return (
      <ErrorBoundary>
        <ChatContent
          {...this.props}
          data-test='data-messenger-chat-content'
          shouldRender={this.shouldRenderPage('data-messenger')}
          isActivePage={this.isActivePage('data-messenger')}
          key={this.state.dataMessengerId}
          ref={(r) => (this.dataMessengerContentRef = r)}
          authentication={this.props.authentication}
          autoQLConfig={this.props.autoQLConfig}
          isResizing={this.state.isResizing || this.state.isWindowResizing}
          source={this.SOURCE}
          // Follow-ups, and the onboarding that points them out, only exist with session
          // tabs: a session is what carries one question's context into the next.
          // Without them the intro falls back to ChatContent's default subtitle.
          emptyStateSubtitle={
            this.props.emptyStateSubtitle ?? (this.props.enableSessions ? this.emptyStateSubtitle : undefined)
          }
          enableOnboarding={!!this.props.enableSessions}
          inputPlaceholder={this.props.inputPlaceholder ?? lang.queryPrompt}
          autoChartAggregations={this.props.autoChartAggregations}
          executeQuery={(queryRequestParams) => {
            this.dataMessengerContentRef?.animateInputTextAndSubmit({
              ...queryRequestParams,
              source: ['query_suggestions'],
            })
          }}
          popoverParentElement={this.messengerDrawerRef}
          dataPageSize={this.props.dataPageSize}
          createDataAlertCallback={this.closeDataMessenger}
          onViewSavedQueries={this.hasSavedQueries() ? this.openSavedQueries : undefined}
          showSavedQueries={this.hasSavedQueries()}
          tooltipID={this.TOOLTIP_ID}
          chartTooltipID={this.CHART_TOOLTIP_ID}
          scope={this.props.scope}
          customToolbarOptions={this.getCustomToolbarOptions()}
          enableCustomColumns={this.props.enableCustomColumns}
          disableAggregationMenu={this.props.disableAggregationMenu}
          allowCustomColumnsOnDrilldown={this.props.allowCustomColumnsOnDrilldown}
          enableQueryInputTopics={this.props.enableQueryInputTopics}
          enableQuerySuggestions={this.props.enableQuerySuggestionsOnError ?? this.props.enableQuerySuggestions}
          // The Quick Topics panel's sample queries follow the main setting, as the
          // Data Explorer's did - not the error-fallback override above.
          enableTopicSampleQueries={this.props.enableQuerySuggestions}
          // With sessions on, this ChatContent hosts the tab bar and one thread
          // per session. "Clear messages" and animateInputTextAndSubmit reach
          // the visible session through the same ref, so nothing here changes.
          enableSessions={this.props.enableSessions}
          onContentChange={(hasContent) => this.setHasClearableMessages('data-messenger', hasContent)}
          onFilterLockChange={this.onFilterLockChange}
        />
      </ErrorBoundary>
    )
  }

  renderDPRContent = () => {
    if (!this.props.enableDPRTab) {
      return null
    }

    return (
      <ErrorBoundary>
        <ChatContent
          {...this.props}
          shouldRender={this.shouldRenderPage('dpr')}
          isActivePage={this.isActivePage('dpr')}
          key={this.state.dataMessengerId}
          ref={(r) => (this.dprMessengerContentRef = r)}
          authentication={{
            dprKey: this.props.authentication?.dprKey,
            dprDomain: this.props.authentication?.dprDomain,
          }}
          isResizing={this.state.isResizing || this.state.isWindowResizing}
          source={this.SOURCE}
          emptyStateTitle='Ask questions, get answers.'
          emptyStateSubtitle={this.dprEmptyStateSubtitle}
          disableMaxMessageHeight={true}
          inputPlaceholder='Type your questions here'
          // Sessions are a Data Messenger chat feature — the DPR tab talks to a
          // different service and already has its own session id below, so keep
          // the tab bar out of it even when the integrator turns sessions on.
          enableSessions={false}
          // The DPR service has no related-queries endpoint behind it, so the
          // suggestion fallback never applies here regardless of the prop.
          enableQuerySuggestions={false}
          sessionId={this.COMPONENT_KEY}
          autoQLConfig={{
            enableAutocomplete: false,
            enableQueryValidation: false,
            enableQuerySuggestions: false,
            enableColumnVisibilityManager: false,
            enableQueryInterpretation: false,
            enableDrilldowns: false,
            enableReportProblem: false,
          }}
          createDataAlertCallback={this.closeDataMessenger}
          tooltipID={this.TOOLTIP_ID}
          preferRegularTableInitialDisplayType={this.props.preferRegularTableInitialDisplayType}
          onContentChange={(hasContent) => this.setHasClearableMessages('dpr', hasContent)}
        />
      </ErrorBoundary>
    )
  }

  renderExploreQueriesContent = () => {
    if (!this.props.enableExploreQueriesTab) {
      return null
    }
    return (
      <ErrorBoundary>
        <ExploreQueries
          ref={(r) => (this.exploreQueriesRef = r)}
          authentication={this.props.authentication}
          shouldRender={this.shouldRenderPage('explore-queries')}
          tooltipID={this.TOOLTIP_ID}
          executeQuery={(query) => {
            this.setState({ activePage: 'data-messenger' })
            clearTimeout(this.executeQueryTimeout)
            this.executeQueryTimeout = setTimeout(() => {
              this.dataMessengerContentRef?.animateInputTextAndSubmit({
                query,
                source: ['explore_queries'],
              })
            }, 500)
          }}
        />
      </ErrorBoundary>
    )
  }

  onDataAlertModalOpen = () => {
    this.closeDataMessenger()
    this.shouldOpenDataMessengerFromDA = true
  }

  onDataAlertModalClose = () => {
    if (this.shouldOpenDataMessengerFromDA) {
      this.shouldOpenDataMessengerFromDA = false
      this.openDataMessenger()
    }
  }

  renderNotificationsContent = () => {
    if (!this.props.enableNotificationsTab) {
      return null
    }

    return (
      <ErrorBoundary>
        <NotificationFeed
          ref={(ref) => (this.notificationListRef = ref)}
          authentication={this.props.authentication}
          onExpandCallback={this.props.onNotificationExpandCallback}
          onCollapseCallback={this.props.onNotificationCollapseCallback}
          onErrorCallback={this.props.onErrorCallback}
          onSuccessCallback={this.props.onSuccessAlert}
          onModalOpen={this.onDataAlertModalOpen}
          onModalClose={this.onDataAlertModalClose}
          shouldRender={this.isOpen() && this.state.activePage === 'notifications'}
          tooltipID={this.TOOLTIP_ID}
          chartTooltipID={this.CHART_TOOLTIP_ID}
          isResizing={this.state.isResizing || this.state.isWindowResizing}
          popoverParentElement={this.props.popoverParentElement}
          enableCustomColumns={this.props.enableCustomColumns}
          enableCyclicalDates={this.props.enableCyclicalDates}
          valueActionCallbacks={this.props.valueActionCallbacks}
          enableMagicWand={this.props.enableMagicWand}
          showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
          enableBillingGate={this.props.enableBillingGate}
          onQuotaExceeded={this.props.onQuotaExceeded}
        />
      </ErrorBoundary>
    )
  }

  resizeDrawer = (e) => {
    // buttons===0 means mouseup fired outside the document; stop resizing so the listener doesn't run forever.
    if (e.buttons === 0) {
      this.stopResizingDrawer()
      return
    }

    this.latestResizePageX = e.pageX
    this.latestResizePageY = e.pageY

    if (this.resizeAnimationFrame) {
      return
    }

    this.resizeAnimationFrame = window.requestAnimationFrame(() => {
      this.resizeAnimationFrame = undefined
      this.performResizeDrawer(this.latestResizePageX, this.latestResizePageY)
    })
  }

  performResizeDrawer = (pageX, pageY) => {
    const { placement } = this.state
    const { maxWidth, maxHeight } = this.getMaxWidthAndHeightFromDocument()

    if (placement === 'right') {
      const offset = (this.state.startingResizePosition?.x ?? 0) - pageX
      let newWidth = (this.state.startingResizePosition?.width ?? 0) + offset
      if (newWidth > maxWidth) {
        newWidth = maxWidth
      }
      if (newWidth < this.minWidth) {
        newWidth = this.minWidth
      }
      if (Number(newWidth)) {
        this.setState({
          width: newWidth,
          isSizeMaximum: false,
        })
      }
    } else if (placement === 'left') {
      const offset = pageX - (this.state.startingResizePosition?.x ?? 0)
      let newWidth = (this.state.startingResizePosition?.width ?? 0) + offset
      if (newWidth > maxWidth) {
        newWidth = maxWidth
      }
      if (newWidth < this.minWidth) {
        newWidth = this.minWidth
      }
      if (Number(newWidth)) {
        this.setState({
          width: newWidth,
          isSizeMaximum: false,
        })
      }
    } else if (placement === 'bottom') {
      const offset = (this.state.startingResizePosition?.y ?? 0) - pageY
      let newHeight = (this.state.startingResizePosition?.height ?? 0) + offset
      if (newHeight > maxHeight) {
        newHeight = maxHeight
      }
      if (newHeight < this.minHeight) {
        newHeight = this.minHeight
      }
      if (Number(newHeight)) {
        this.setState({
          height: newHeight,
          isSizeMaximum: false,
        })
      }
    } else if (placement === 'top') {
      const offset = pageY - (this.state.startingResizePosition?.y ?? 0)
      let newHeight = (this.state.startingResizePosition?.height ?? 0) + offset
      if (newHeight > maxHeight) {
        newHeight = maxHeight
      }
      if (newHeight < this.minHeight) {
        newHeight = this.minHeight
      }
      if (Number(newHeight)) {
        this.setState({
          height: newHeight,
          isSizeMaximum: false,
        })
      }
    }
  }

  stopResizingDrawer = () => {
    if (this.resizeAnimationFrame) {
      window.cancelAnimationFrame(this.resizeAnimationFrame)
      this.resizeAnimationFrame = undefined
    }

    if (this._isMounted && this.state.isResizing) {
      this.setState({
        isResizing: false,
      })
    }

    document.removeEventListener('mousemove', this.resizeDrawer)
    document.removeEventListener('mouseup', this.stopResizingDrawer)
    document.removeEventListener('mouseleave', this.stopResizingDrawer)
  }

  startResizingDrawer = ({ pageX, pageY }) => {
    this.setState({
      isResizing: true,
      startingResizePosition: {
        x: pageX,
        y: pageY,
        width: this.getDrawerWidth(),
        height: this.getDrawerHeight(),
      },
    })
    document.addEventListener('mousemove', this.resizeDrawer)
    document.addEventListener('mouseup', this.stopResizingDrawer)
    document.addEventListener('mouseleave', this.stopResizingDrawer)
  }

  renderResizeHandle = () => {
    if (this.state.isVisible) {
      const placement = this.getPlacementProp()
      return (
        <div
          className={`react-autoql-drawer-resize-handle ${placement}`}
          onMouseDown={(e) => {
            // Only the main button resizes - a right or middle drag shouldn't
            if (e.button === 0) {
              this.startResizingDrawer(e)
            }
          }}
        />
      )
    }
    return null
  }

  // The maximize and restore pills sit on the resize edge, so dragging one resizes the
  // drawer like the edge does. A press only becomes a drag once the pointer moves a few
  // px - a plain click still toggles full screen without a resize in between.
  PILL_DRAG_THRESHOLD = 3

  onPillMouseDown = (e) => {
    // Only the main button drags - a right or middle press shouldn't resize the drawer
    if (e.button !== 0) {
      return
    }

    this.pillPointerDown = { pageX: e.pageX, pageY: e.pageY }
    this.didDragPill = false
    document.addEventListener('mousemove', this.onPillPointerMove)
    document.addEventListener('mouseup', this.stopTrackingPillPointer)
  }

  onPillPointerMove = (e) => {
    const start = this.pillPointerDown
    if (!start) {
      return
    }

    const distance = Math.max(Math.abs(e.pageX - start.pageX), Math.abs(e.pageY - start.pageY))
    if (distance > this.PILL_DRAG_THRESHOLD) {
      this.didDragPill = true
      this.stopTrackingPillPointer()
      // Measured from where the pill was pressed, so the drawer doesn't jump by the threshold
      this.startResizingDrawer(start)
      this.resizeDrawer(e)
    }
  }

  stopTrackingPillPointer = () => {
    document.removeEventListener('mousemove', this.onPillPointerMove)
    document.removeEventListener('mouseup', this.stopTrackingPillPointer)
  }

  // The click that ends a drag isn't a click on the pill
  onPillClick = (toggle) => {
    if (this.didDragPill) {
      this.didDragPill = false
      return
    }

    toggle()
  }

  // A small pill straddling the drawer's outer edge that expands it to full
  // screen. It replaces the header's maximize button, and disappears once
  // maximized — at that point renderRestoreHandle's pill is the way back.
  renderMaximizeHandle = () => {
    const { maxWidth, maxHeight } = this.getMaxWidthAndHeightFromDocument()

    if (this.isEffectivelyMaximized() || !this.state.isVisible) {
      return null
    }

    return (
      <button
        className={`react-autoql-drawer-maximize-handle ${this.getPlacementProp()}`}
        onMouseDown={this.onPillMouseDown}
        onClick={() => this.onPillClick(() => this.toggleFullScreen(false, maxWidth, maxHeight))}
        data-tooltip-content={lang.maximizeDataMessenger}
        data-tooltip-id={this.TOOLTIP_ID}
      >
        <Icon type='caret-left' />
      </button>
    )
  }

  // How close the pointer has to come to the maximized drawer's outer edge for the
  // restore pill to show: the outer quarter of the drawer, and never less than 30px.
  // Near rather than on the edge: that edge is the edge of the screen, and nobody
  // aims for the last pixel of it.
  RESTORE_EDGE_FRACTION = 0.25
  RESTORE_EDGE_MIN_DISTANCE = 30

  getRestoreEdgeDistance = (rect) => {
    const placement = this.getPlacementProp()
    const size = placement === 'top' || placement === 'bottom' ? rect.bottom - rect.top : rect.right - rect.left
    return Math.max(this.RESTORE_EDGE_MIN_DISTANCE, size * this.RESTORE_EDGE_FRACTION)
  }

  getDistanceFromOuterEdge = (e, rect) => {
    switch (this.getPlacementProp()) {
      case 'left':
        return rect.right - e.clientX
      case 'top':
        return rect.bottom - e.clientY
      case 'bottom':
        return e.clientY - rect.top
      default:
        return e.clientX - rect.left
    }
  }

  onDrawerMouseMove = (e) => {
    if (!isBrowser || !this.isEffectivelyMaximized()) {
      return
    }

    // The pill reaches a little past the reveal distance, so being on it counts as
    // near - otherwise it would vanish from under the pointer on its inner half.
    // Read once per move: it forces a layout, and every mouse move over the drawer lands here
    const rect = this.messengerDrawerRef?.getBoundingClientRect()
    const isNearEdge = !!rect && this.getDistanceFromOuterEdge(e, rect) <= this.getRestoreEdgeDistance(rect)
    const isNearRestoreEdge = isNearEdge || !!this.restoreHandleRef?.contains(e.target)

    // Every mouse move lands here, so only re-render when the answer changes.
    if (isNearRestoreEdge !== this.state.isNearRestoreEdge) {
      this.setState({ isNearRestoreEdge })
    }
  }

  onDrawerMouseLeave = () => {
    if (this.state.isNearRestoreEdge) {
      this.setState({ isNearRestoreEdge: false })
    }
  }

  // The maximize pill's counterpart. Maximized, the outer edge is the edge of the
  // screen, so this pill sits just inside it instead of straddling it, and stays
  // out of the way until the pointer comes near. It replaced a header button
  // customers weren't finding.
  renderRestoreHandle = () => {
    const { maxWidth, maxHeight } = this.getMaxWidthAndHeightFromDocument()

    if (!this.isEffectivelyMaximized() || !this.state.isVisible) {
      return null
    }

    return (
      <button
        ref={(r) => (this.restoreHandleRef = r)}
        className={`react-autoql-drawer-restore-handle ${this.getPlacementProp()}${
          this.state.isNearRestoreEdge ? ' visible' : ''
        }`}
        onMouseDown={this.onPillMouseDown}
        onClick={() =>
          this.onPillClick(() => {
            this.setState({ isNearRestoreEdge: false })
            this.toggleFullScreen(true, maxWidth, maxHeight)
          })
        }
        aria-label={lang.minimizeDataMessenger}
        data-tooltip-content={lang.minimizeDataMessenger}
        data-tooltip-id={this.TOOLTIP_ID}
        data-test='data-messenger-restore-handle'
      >
        <Icon type='caret-right' />
      </button>
    )
  }

  renderTooltips = () => {
    return (
      <>
        <Tooltip tooltipId={this.TOOLTIP_ID} />
        <ChartTooltip tooltipId={this.CHART_TOOLTIP_ID} />
      </>
    )
  }

  render = () => {
    if (this.state.hasError) {
      return null
    }
    return (
      <ErrorBoundary>
        {setLanguage()}
        <Drawer
          ref={(ref) => (this.dmRef = ref)}
          id={`react-autoql-drawer-${this.COMPONENT_KEY}`}
          data-test='react-autoql-drawer-test'
          className={`react-autoql-drawer
              ${this.state.isResizing ? ' disable-selection' : ''}
              ${this.state.isVisible ? ' open' : ' closed'}
              ${`drawer-${this.state.placement}`}`}
          showMask={this.props.showMask}
          placement={this.getPlacementProp()}
          width={this.getDrawerWidth()}
          height={this.getDrawerHeight()}
          onChange={this.onDrawerChange}
          afterVisibleChange={this.onDrawerAfterVisibleChange}
          maskClosable={true}
          handler={this.getHandleProp()}
          level={this.props.shiftScreen ? 'all' : null}
          keyboard={false}
          style={isMobile ? { top: '50px', boxShadow: 'unset' } : null}
        >
          {this.props.resizable && isBrowser && this.renderResizeHandle()}
          {isBrowser && this.renderMaximizeHandle()}
          <div
            ref={(r) => (this.messengerDrawerRef = r)}
            className={`react-autoql-drawer-content-container ${this.state.activePage}${isMobile ? ' mobile' : ''}`}
            onMouseMove={this.onDrawerMouseMove}
            onMouseLeave={this.onDrawerMouseLeave}
          >
            {isBrowser && this.renderRestoreHandle()}
            <div
              className={`chat-header-container ${isMobile ? 'mobile-hidden' : ''}`}
              id={isMobile ? 'mobile-version' : null}
            >
              {this.renderHeaderContent()}
            </div>
            {this.renderBodyContent()}
          </div>
        </Drawer>
        {this.renderTooltips()}
      </ErrorBoundary>
    )
  }
}

export default withTheme(DataMessenger)
