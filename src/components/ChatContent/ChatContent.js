import React from 'react'
import PropTypes from 'prop-types'
import { v4 as uuid } from 'uuid'
import _has from 'lodash.has'
import _isEqual from 'lodash.isequal'
import { isMobile } from 'react-device-detect'
import {
  REQUEST_CANCELLED_ERROR,
  UNAUTHENTICATED_ERROR,
  GENERAL_QUERY_ERROR,
  dataFormattingDefault,
  getAuthentication,
  removeQueryFromSessionContext,
} from 'autoql-fe-utils'

import { authenticationType, autoQLConfigType, dataFormattingType, valueActionCallbacksType } from '../../props/types'
import { lang } from '../../js/Localization'
import { fetchSubjectListCached } from '../../js/subjectListService'
import { fetchQueryTitle } from '../../js/queryTitleService'
import { isScreenSize, subscribeToScreenSize } from '../../js/breakpoints'
import { isShallowEqual } from '../../js/propsEqual'
import { KEEP_HYDRATED_MESSAGES, TRUNCATE_MIN_ROWS, truncateOldMessageData } from '../../js/messageTruncation'
import { NEW_THREAD_TITLE, getUntitledTitle } from '../AgentMessenger/threadsReducer'

// Components
import { Icon } from '../Icon'
import { QueryInput } from '../QueryInput'
import { ChatMessage } from '../ChatMessage'
import { FilterLockPopover } from '../FilterLockPopover'
import { CustomScrollbars } from '../CustomScrollbars'
import { SessionTabs } from '../SessionTabs'
import { LoadingDots } from '../LoadingDots'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'
import { Tooltip } from '../Tooltip'
import { WhatsNew } from '../Onboarding'

// Styles
import './ChatContent.scss'

const MESSAGE_TOP_SCROLL_PADDING = 10 // Gap left above a message's toolbars when scrolling it into view
const MIN_TOOLBAR_ROOM = 40 // Toolbars hang this far above the message box
const SESSION_CONTEXT_REMOVAL_MAX_WAIT_MS = 3000 // Longest a new question waits on a deleted message's removal

// How long after the last wheel event a thread scroll is still considered "in
// progress". Long enough to bridge the gaps between wheel events in one flick,
// short enough that a deliberate pause hands the wheel back to the table.
const THREAD_WHEEL_IDLE_MS = 250

// Scrollers nested inside a message that would otherwise capture the wheel.
const NESTED_SCROLLER_SELECTOR = '.tabulator-tableholder, .react-autoql-custom-scrollbars'

// Px per line, for browsers that report wheel deltas in lines rather than pixels.
const WHEEL_LINE_HEIGHT = 16

// Same ceiling the Data Agent puts on threads: past this the tab bar is all scroll
// and no context.
const MAX_SESSIONS = 8

export default class ChatContent extends React.Component {
  constructor(props) {
    super(props)

    this.TOOLTIP_ID = `react-autoql-chat-content-tooltip-${uuid()}`
    this.messageRefs = {}
    this.csvProgressLog = {}
    this.keepLoading = false
    this.scrollTimeout = null
    this.lastScrollMessageId = null
    this.lastScrollTime = 0
    this.pendingSessionContextRemovals = new Set()

    // Sessions: when enableSessions is set, this instance becomes a "host" — it
    // renders the tab bar and one ChatContent per session (each with
    // isSessionTab, so they render a normal single thread). A session is a whole
    // ChatContent instance rather than a swapped-out message array so that
    // switching tabs keeps every response's own state (table config, chart type,
    // expanded rows) intact — only the active tab is laid out.
    this.sessionRefs = {}

    // Not isSessionHost()/createSessionObject() — those are class properties, so
    // reading props directly here keeps this independent of field-init order.
    const isSessionHost = !!props.enableSessions && !props.isSessionTab
    const initialSession = isSessionHost ? { id: uuid(), title: NEW_THREAD_TITLE } : null

    this.state = {
      sessions: initialSession ? [initialSession] : [],
      activeSessionId: initialSession?.id ?? null,
      messages: [],
      subjects: [],
      isQueryRunning: false,
      isDrilldownRunning: false,
      isInputDisabled: false,
      isGeneratingSummary: false,
      // The latest status line an Auto Analyze run streamed ({ text, runId }), shown by the dots.
      summaryStatus: null,
      isAtBottom: true,
      // Filter lock (see ownsFilterLock). lockedFilters/hasFilters are populated
      // by onFilterChange once FilterLockPopover fetches on mount.
      isFilterLockMenuOpen: false,
      lockedFilters: [],
      hasFilters: false,
      // Whether lockedFilters has been filled in by a fetch yet. Until it has,
      // a mounting popover has to fetch; after it has, it is seeded from here
      // instead (see renderFilterLockPopover).
      hasFetchedFilters: false,
      // Phone-sized screens swap the session strip for a dropdown. Deliberately
      // the screen and not the drawer width: a narrow drawer on a desktop still
      // has a pointer, hover and a real scrollbar, which is what the strip needs.
      isSmallScreen: isScreenSize('sm'),
    }
  }

  static propTypes = {
    authentication: authenticationType.isRequired,
    autoQLConfig: autoQLConfigType.isRequired,
    dataFormatting: dataFormattingType,
    enableVoiceRecord: PropTypes.bool.isRequired,
    maxMessages: PropTypes.number.isRequired,
    // How many data-bearing answers stay fully in memory. Older ones keep a preview of
    // their rows and fetch the rest back on request. Set to 0 to keep everything.
    keepHydratedMessages: PropTypes.number,
    // Answers smaller than this are never truncated - the round trip to fetch them
    // again would cost more than holding them.
    truncateMinRows: PropTypes.number,
    inputPlaceholder: PropTypes.string.isRequired,
    enableDynamicCharting: PropTypes.bool.isRequired,
    autoChartAggregations: PropTypes.bool.isRequired,
    enableFilterLocking: PropTypes.bool.isRequired,
    // Forces the filter-lock control on when `autoQLConfig.enableFilterLocking`
    // is not set. The lock normally follows that config flag — this is for a
    // consumer that wants the control without it.
    showFilterLockButton: PropTypes.bool,
    // Tooltip for the filter-lock button (e.g. the filter category the data uses,
    // like "Household"). Defaults to the generic "Manage Filters".
    filterLockButtonLabel: PropTypes.string,
    // Called with the full lock list whenever it changes, for a parent that
    // holds this thread and needs to reflect the lock state (see DataMessenger).
    onFilterLockChange: PropTypes.func,
    onErrorCallback: PropTypes.func.isRequired,
    valueActionCallbacks: valueActionCallbacksType,
    onSuccessAlert: PropTypes.func.isRequired,
    onRTValueLabelClick: PropTypes.func,
    disableMaxMessageHeight: PropTypes.bool,
    dataPageSize: PropTypes.number,
    sessionId: PropTypes.string,
    isResizing: PropTypes.bool,
    source: PropTypes.oneOfType([PropTypes.arrayOf(PropTypes.string), PropTypes.string]),
    scope: PropTypes.string,
    shouldRender: PropTypes.bool,
    // Whether this page occupies layout. Separate from shouldRender, which gates re-renders: a closed
    // DM keeps its active page laid out (so Tabulator keeps its measurements) while updates stay off.
    // Defaults to shouldRender when not provided.
    isActivePage: PropTypes.bool,
    hideChatBarAfterInitialResponse: PropTypes.bool,
    executeQuery: PropTypes.func,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    // Whether a failed query may fall back to related queries. When a query comes
    // back with a "no results for this phrasing" or 5xx reference id, the backend
    // is asked for queries close to what was typed and the answer is replaced by
    // that list. Off unless the integrator asks for it. Default false.
    enableQuerySuggestions: PropTypes.bool,
    // Sample queries in the Quick Topics panel, under the same rule the Data
    // Explorer had (see QueryInput). Default false.
    enableTopicSampleQueries: PropTypes.bool,
    // Headline and supporting line for the centred message shown while the
    // thread has no messages. Fall back to the defaults in Localization.
    emptyStateTitle: PropTypes.node,
    emptyStateSubtitle: PropTypes.node,
    // One-time onboarding: the "New" banner above the input and the "check the
    // interpretation" coach mark on the first answer. Each stays
    // closed in this browser once dismissed. Default false.
    enableOnboarding: PropTypes.bool,
    // When false, no message offers the "Delete data response" button. For
    // integrators whose chat is a durable record rather than a scratchpad —
    // removing an answer from the thread is meaningless there, and the button
    // is the only destructive control in the toolbar. Default true.
    enableMessageDelete: PropTypes.bool,
    // When true, the chat is split into user sessions: a tab bar across the top
    // with a close button per tab and a "+" to start a new one. Each session
    // gets its own UUID, sent to the query endpoint with the queries the user
    // types (see QueryInput's querySessionId). Default false — no tabs, no
    // session UUID, and no session header on any request.
    enableSessions: PropTypes.bool,
    // Internal. Set on the per-session children a session host renders, so they
    // render a plain single thread instead of recursing into another tab bar.
    isSessionTab: PropTypes.bool,
    // The session a thread belongs to. Set by the host on its children; a
    // consumer can also pass its own id when it manages sessions itself.
    querySessionId: PropTypes.string,
    // Internal. How a session tab reports the name fetched for it from the query
    // title endpoint back to its host.
    onSessionTitleChange: PropTypes.func,
    // Internal. The host's filter lock, handed to the visible session only: it is
    // one element with one ref and one set of locked filters, so mounting a copy in
    // every tab would have them fighting over it. Tabs never render their own.
    filterLockElement: PropTypes.node,
    // Rendered at the head of the query input pill, in place of the filter lock. With
    // sessions on, only the tab on screen mounts it.
    queryInputLeftContent: PropTypes.node,
    // Internal. How a session tab tells its host it now has (or no longer has)
    // messages of its own, which decides whether its close button shows when it
    // is the only tab.
    onSessionContentChange: PropTypes.func,
    // Internal. How a session tab tells its host it started or finished thinking
    // (a query, drilldown or summary), so a tab that finishes while another one is
    // on screen can be badged.
    onSessionThinkingChange: PropTypes.func,
    // Called with whether there is a conversation to clear — for a session host,
    // in whichever tab is on screen. The Data Messenger uses it to show its
    // header's "Clear conversation" button only when it has something to do.
    onContentChange: PropTypes.func,
    // A tooltip instance owned by the host to register against, so an embedded
    // ChatContent doesn't stand up a second one. Falls back to its own.
    tooltipID: PropTypes.string,
  }

  static defaultProps = {
    dataFormatting: dataFormattingDefault,
    keepHydratedMessages: KEEP_HYDRATED_MESSAGES,
    truncateMinRows: TRUNCATE_MIN_ROWS,
    disableMaxMessageHeight: false,
    isResizing: false,
    dataPageSize: undefined,
    source: null,
    scope: undefined,
    onRTValueLabelClick: undefined,
    shouldRender: true,
    isActivePage: undefined,
    hideChatBarAfterInitialResponse: false,
    executeQuery: () => {},
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    enableQuerySuggestions: false,
    enableTopicSampleQueries: false,
    emptyStateTitle: undefined,
    emptyStateSubtitle: undefined,
    enableOnboarding: false,
    showFilterLockButton: false,
    queryInputLeftContent: undefined,
    filterLockButtonLabel: undefined,
    enableMessageDelete: true,
    enableSessions: false,
    isSessionTab: false,
    querySessionId: undefined,
  }

  componentDidMount = () => {
    this._isMounted = true

    // Before the host's early return below: the host is the one that renders the
    // tab bar, so it is the only one that cares about this.
    this.unsubscribeFromScreenSize = subscribeToScreenSize('sm', (isSmallScreen) => {
      if (this._isMounted) {
        this.setState({ isSmallScreen })
      }
    })

    // A session host has no thread of its own — its children do the work.
    if (this.isSessionHost()) {
      return
    }

    //disable input focus for mobile, as ios keyboard has bug
    if (this.props.shouldRender && !isMobile) {
      this.focusInput()
    }

    this.fetchAllSubjects()
    this.setupScrollListener()
  }

  // A background session tab stays mounted so its messages, table configs and scroll
  // position survive the switch — but the host hands all eight tabs the same spread
  // of props, so anything that re-renders the host used to re-render every tab's
  // whole transcript. A hidden tab still has to render its own state (a response can
  // land in it while the user is reading another one); what it must not do is follow
  // the host's props. The transition renders in both directions still happen, so
  // componentDidUpdate's shouldRender edges are untouched. What does not survive is a
  // prevProps comparison: React assigns this.props even when this returns false, so a
  // change skipped while hidden is already in prevProps by the render that brings the
  // tab back. Anything that has to react to such a change compares against what it last
  // handled instead - see subjectsAuthentication.
  shouldComponentUpdate = (nextProps, nextState) => {
    if (this.isSessionHost() || !this.props.isSessionTab) {
      return true
    }

    const isLaidOut = this.isLaidOut()
    const willBeLaidOut = nextProps.isActivePage ?? nextProps.shouldRender

    if (isLaidOut || willBeLaidOut) {
      return true
    }

    return !isShallowEqual(this.state, nextState)
  }

  componentDidUpdate = (prevProps, prevState) => {
    if (this.isSessionHost()) {
      // enableSessions turned on after mount - an integrator whose flag resolves
      // after the first render, or the example app's toggle. Only the constructor
      // seeds a session, so without this the host renders a tab strip with no
      // thread under it and no input, and every ref call (clearMessages,
      // animateInputTextAndSubmit) reaches nothing.
      if (!this.state.sessions.length) {
        const session = this.createSessionObject([])
        this.setState({ sessions: [session], activeSessionId: session.id })
      }

      this.notifyContentChange()

      return
    }

    // The other direction: this was a host on mount, so it took the early return
    // in componentDidMount and never set up the thread it now renders itself.
    if (!!prevProps.enableSessions && !prevProps.isSessionTab) {
      this.fetchAllSubjects()
      this.setupScrollListener()
    }

    //disable input focus for mobile, as ios keyboard has bug
    if (this.props.shouldRender && !prevProps.shouldRender && !isMobile) {
      this.focusInput()
    }

    // Coming back on screen (the drawer opened, or this session tab was selected):
    // the composer may have moved while this thread wasn't the one publishing.
    if (this.props.shouldRender && !prevProps.shouldRender) {
      this.publishComposerMetrics()
    }

    // The thread went off screen (the drawer closed, or another page took over)
    // with the lock menu open — it would otherwise be waiting there on the way back.
    if (!this.props.shouldRender && prevProps.shouldRender && this.state.isFilterLockMenuOpen) {
      this.closeFilterLockMenu()
    }

    // Against the authentication the subjects were last fetched with, not prevProps:
    // a hidden session tab skips its updates (see shouldComponentUpdate), so by the time
    // it is shown again prevProps already carries the new value.
    if (!_isEqual(this.props.authentication, this.subjectsAuthentication)) {
      this.fetchAllSubjects()
    }

    // Tell the session host when this tab stops (or goes back to) being empty, so
    // it can show or hide the close button on a lone tab.
    if (this.props.onSessionContentChange && prevState.messages !== this.state.messages) {
      const hadContent = !!prevState.messages?.length
      const hasContent = !!this.state.messages?.length

      if (hadContent !== hasContent) {
        this.props.onSessionContentChange(hasContent)
      }
    }

    if (this.props.onSessionThinkingChange) {
      const wasThinking = this.isThinkingState(prevState)
      const isThinking = this.isChataThinking()

      if (wasThinking !== isThinking) {
        this.props.onSessionThinkingChange(isThinking)
      }
    }

    this.notifyContentChange()

    // Check if a new message was added (user request or system response) and scroll to it
    if (this.state.messages.length > prevState.messages.length) {
      const newMessages = this.state.messages.slice(prevState.messages.length)
      // Scroll to the last new message (whether it's a user request or system response)
      const lastNewMessage = newMessages[newMessages.length - 1]
      if (lastNewMessage) {
        // Clear any pending scrolls
        if (this.scrollTimeout) {
          clearTimeout(this.scrollTimeout)
          this.scrollTimeout = null
        }

        // Request messages don't have animations, so scroll immediately
        // Response messages need delay for CSS animation to complete
        if (!lastNewMessage.isResponse) {
          // Scroll immediately for request messages
          requestAnimationFrame(() => {
            this.scrollToMessageTop(lastNewMessage.id)
          })
        } else {
          // Use requestAnimationFrame to ensure DOM is ready, then wait for animation (500ms)
          requestAnimationFrame(() => {
            // Wait for CSS animation to complete (0.5s) plus small buffer for DOM to settle
            this.scrollTimeout = setTimeout(() => {
              this.scrollToMessageTop(lastNewMessage.id)
              this.scrollTimeout = null
            }, 550)
          })
        }
      }
    }

    // The thinking indicator appears without a message being added, so the
    // block above never fires for it.
    if (this.isThinkingState(this.state) && !this.isThinkingState(prevState)) {
      this.scrollThinkingIndicatorIntoView()
    }

    // Setup scroll listener if not already set up
    if (this.messengerScrollComponent && !this.handleScroll) {
      this.setupScrollListener()
    }

    // Both of these measure the scroll container, and a tab that isn't on screen has
    // nothing worth measuring - the numbers come back as zeroes and are recomputed the
    // moment it is shown anyway. The transition render that reveals the tab is not
    // hidden, so the tab still gets its update on the way in.
    if (this.isLaidOut()) {
      this.messengerScrollComponent?.update()
      // Check scroll position after update
      setTimeout(() => this.checkIfAtBottom(), 0)
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false

    this.unsubscribeFromScreenSize?.()

    clearTimeout(this.feedbackTimeout)
    clearTimeout(this.responseDelayTimeout)
    if (this.scrollTimeout) {
      clearTimeout(this.scrollTimeout)
      this.scrollTimeout = null
    }
    this.removeScrollListener()
    this.composerObserver?.disconnect()
    this.composerObserver = undefined
    cancelAnimationFrame(this.composerMetricsFrame)
    window.removeEventListener('resize', this.publishComposerMetrics)
    window.removeEventListener('orientationchange', this.publishComposerMetrics)
    window.visualViewport?.removeEventListener('resize', this.publishComposerMetrics)
  }

  // Where the composer starts, in viewport coordinates, published for the mobile
  // filter-lock sheet: it is portalled to the body (react-tiny-popover drops
  // parentElement on mobile) and pinned to the top of the screen, so its own
  // percentage height resolves against the document rather than against whatever
  // the chat occupies. The composer's top edge is the measurement that actually
  // says where the sheet has to stop, whatever sits around the thread and however
  // tall the optional Quick Topics row makes the composer.
  publishComposerMetrics = () => {
    const element = this.composerRef

    // Background session tabs measure the same composer as the visible one, so let
    // whichever is on screen own the value rather than fighting over it. Not gated
    // on _isMounted: a ref callback runs before componentDidMount, and the first
    // measurement is the one that matters.
    if (!element || this.props.shouldRender === false) {
      return
    }

    const top = element.getBoundingClientRect?.().top

    if (typeof top === 'number') {
      document.documentElement.style.setProperty('--react-autoql-composer-top', `${Math.round(top)}px`)
    }
  }

  setComposerRef = (element) => {
    this.composerRef = element

    this.composerObserver?.disconnect()
    this.composerObserver = undefined

    if (!element) {
      return
    }

    this.publishComposerMetrics()

    if (typeof ResizeObserver !== 'undefined') {
      // Publish on the next frame rather than inside the observer callback: writing the CSS variable
      // restyles the document while the browser is still delivering resize notifications, which
      // trips "ResizeObserver loop completed with undelivered notifications".
      this.composerObserver = new ResizeObserver(() => {
        cancelAnimationFrame(this.composerMetricsFrame)
        this.composerMetricsFrame = requestAnimationFrame(this.publishComposerMetrics)
      })
      this.composerObserver.observe(element)
    }

    // A ResizeObserver fires when the composer's own box changes; the on-screen
    // keyboard and a rotation move it without resizing it.
    window.addEventListener('resize', this.publishComposerMetrics)
    window.addEventListener('orientationchange', this.publishComposerMetrics)
    window.visualViewport?.addEventListener('resize', this.publishComposerMetrics)
  }

  // ---- Sessions ----
  // Only the host (enableSessions, and not itself a session tab) runs any of
  // this. Everything below is a no-op for a plain thread.
  isSessionHost = () => {
    return !!this.props.enableSessions && !this.props.isSessionTab
  }

  createSessionObject = (sessions) => {
    // Placeholder title, numbered the way the Data Agent numbers threads: plain
    // "New thread" unless that name is taken, then the lowest free suffix. Once a
    // the title endpoint names the session's first query, setSessionTitle
    // replaces it.
    return { id: uuid(), title: getUntitledTitle(sessions.map((session) => session.title)) }
  }

  getActiveSessionRef = () => {
    return this.sessionRefs[this.state.activeSessionId]
  }

  // Updater form here and in the two below: double-clicking "+" or closing two
  // tabs in one batch has to see the sessions the previous update produced, not
  // the ones from the render it started in.
  addSession = () => {
    this.setState((state) => {
      if (state.sessions.length >= MAX_SESSIONS) {
        return null
      }

      const session = this.createSessionObject(state.sessions)
      return { sessions: [...state.sessions, session], activeSessionId: session.id }
    })
  }

  setActiveSession = (sessionId) => {
    if (sessionId === this.state.activeSessionId) {
      return
    }

    // Opening the tab is what "sees" a result that landed in it in the background.
    this.setState(
      (state) => ({
        activeSessionId: sessionId,
        sessions: state.sessions.map((s) =>
          s.id === sessionId && s.hasUnseenResult ? { ...s, hasUnseenResult: false } : s,
        ),
      }),
      () => {
        // The tab that just became visible has been mounted all along, so its own
        // mount-time focus already happened; focus it again on the way in.
        !isMobile && this.getActiveSessionRef()?.focusInput()
      },
    )
  }

  closeSession = (sessionId) => {
    this.setState(
      (state) => {
        const { sessions, activeSessionId } = state

        const closingIndex = sessions.findIndex((session) => session.id === sessionId)
        if (closingIndex === -1) {
          return null
        }

        const remainingSessions = sessions.filter((session) => session.id !== sessionId)

        // Closing the last tab starts a fresh one rather than leaving the page with
        // nothing, the same way the Data Agent's threads behave. The new id remounts
        // the thread, so its messages and session go with it.
        if (!remainingSessions.length) {
          const session = this.createSessionObject(remainingSessions)
          return { sessions: [session], activeSessionId: session.id }
        }

        let newActiveSessionId = activeSessionId
        if (sessionId === activeSessionId) {
          // Fall back to the tab on the left, or the first one if we closed the leftmost.
          newActiveSessionId = remainingSessions[Math.max(0, closingIndex - 1)]?.id
        }

        // The tab we land on is now on screen, so its result is seen - the same as
        // setActiveSession, which can't clear it later since it skips the active tab.
        return {
          sessions: remainingSessions.map((s) =>
            s.id === newActiveSessionId && s.hasUnseenResult ? { ...s, hasUnseenResult: false } : s,
          ),
          activeSessionId: newActiveSessionId,
        }
      },
      () => {
        !isMobile && this.getActiveSessionRef()?.focusInput()
      },
    )
  }

  // First title wins, for the life of the tab. The backend derives the name
  // from the session's queries, so it can come back different on a later query —
  // but a tab renaming itself out from under the user as they keep asking
  // questions is worse than a name that only fits the first thing they asked.
  setSessionTitle = (sessionId, title) => {
    if (!title) {
      return
    }

    this.setState((state) => {
      const session = state.sessions.find((s) => s.id === sessionId)
      if (!session || session.isTitled) {
        return null
      }

      return {
        sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, title, isTitled: true } : s)),
      }
    })
  }

  // Whether the session has anything in it beyond the intro message. Closing the
  // last tab resets it, so on an empty one there is nothing to reset and the tab
  // bar hides the close button rather than offering a no-op.
  setSessionHasContent = (sessionId, hasContent) => {
    this.setState((state) => {
      const session = state.sessions.find((s) => s.id === sessionId)
      if (!session || !!session.hasContent === hasContent) {
        return null
      }

      return {
        sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, hasContent } : s)),
      }
    })
  }

  // A tab whose query finishes while another tab is selected gets a badge, so the
  // user knows there is an answer waiting there. Finishing on the tab on screen
  // needs no badge - the answer is right in front of them.
  setSessionThinking = (sessionId, isThinking) => {
    this.setState((state) => {
      const session = state.sessions.find((s) => s.id === sessionId)
      if (!session || !!session.isThinking === isThinking) {
        return null
      }

      const finishedInBackground = !isThinking && sessionId !== state.activeSessionId

      return {
        sessions: state.sessions.map((s) =>
          s.id === sessionId
            ? { ...s, isThinking, hasUnseenResult: finishedInBackground || (!!s.hasUnseenResult && !isThinking) }
            : s,
        ),
      }
    })
  }

  fetchAllSubjects = () => {
    this.subjectsAuthentication = this.props.authentication

    // Cached: with sessions on, one of these runs per tab with the same answer.
    fetchSubjectListCached(this.props.authentication)
      .then((subjects) => {
        if (this._isMounted) {
          if (subjects?.length) {
            const filteredSubjects = subjects.filter((subj) => !subj.isAggSeed())
            this.setState({ subjects: filteredSubjects })
          }
        }
      })
      .catch((error) => console.error(error))
  }

  focusInput = () => {
    if (this.isSessionHost()) {
      this.getActiveSessionRef()?.focusInput()
      return
    }

    if (this.queryInputRef?._isMounted) {
      this.queryInputRef.focus()
    }
  }

  scrollToBottom = () => {
    this.messengerScrollComponent?.scrollToBottom()
  }

  setupScrollListener = () => {
    // Don't set up if already set up
    if (this.handleScroll) return

    const container = this.messengerScrollComponent?.getContainer()
    if (container) {
      this.handleScroll = () => {
        this.checkIfAtBottom()
      }
      container.addEventListener('scroll', this.handleScroll)

      // PerfectScrollbar binds its own wheel handler to the container and applies
      // the delta itself, so a listener on the container would scroll on top of it
      // (PS registers first at mount, and stopPropagation doesn't reach a listener
      // on the same element). Capture on the ancestor runs before anything on the
      // container, so stopPropagation below keeps the delta from being applied twice.
      // passive: false — handleThreadWheel needs to be able to preventDefault.
      this.wheelListenerTarget = container.parentElement ?? container
      this.wheelListenerTarget.addEventListener('wheel', this.handleThreadWheel, { passive: false, capture: true })

      // Initial check
      this.checkIfAtBottom()
    }
  }

  removeScrollListener = () => {
    const container = this.messengerScrollComponent?.getContainer()
    if (container && this.handleScroll) {
      container.removeEventListener('scroll', this.handleScroll)
    }

    if (this.wheelListenerTarget) {
      this.wheelListenerTarget.removeEventListener('wheel', this.handleThreadWheel, { capture: true })
      this.wheelListenerTarget = undefined
    }
  }

  // Whether el has room left to scroll in the direction of a DOM-sign deltaY.
  canScrollVertically = (el, deltaY) => {
    const maxScrollTop = el.scrollHeight - el.clientHeight
    if (maxScrollTop <= 0) {
      return false
    }

    return deltaY < 0 ? el.scrollTop > 0 : el.scrollTop < maxScrollTop - 1
  }

  // Scrolling the thread past a table used to stop dead: the wheel event lands on
  // whatever is under the cursor, so the table's own scroller swallowed it
  // mid-flick. So a thread scroll already underway keeps the wheel when it passes
  // over a table, and the table gets it back once that scroll has stopped.
  //
  // "Stopped" is measured only from events the thread was scrolled by on its own
  // merits - events over a table never extend it. An earlier version extended the
  // window from the events it stole, which made the hijack self-sustaining: with a
  // mouse wheel, where every notch reports the same delta and notches keep arriving
  // inside the idle window, the thread took the wheel and never gave it back, and a
  // table under the cursor could not be scrolled at all. (The delta-growth check
  // that used to guard against this only works for trackpad momentum, which decays;
  // uniform mouse deltas slip straight past it.) Measuring from thread events alone
  // bounds the hijack at one idle window after the user's last thread scroll, so a
  // flick still carries past a table and a deliberate scroll of the table lands on
  // the table.
  //
  // Runs in capture phase on the container's parent (see addScrollListener), so it
  // sees the event before PerfectScrollbar and before the table, and the browser
  // still applies the default scroll after dispatch — preventDefault here cancels it.
  handleThreadWheel = (e) => {
    const container = this.messengerScrollComponent?.getContainer()
    if (!container || !e.deltaY) {
      return
    }

    // Capture on the parent also sees wheel events on the container's siblings.
    if (e.target !== container && !container.contains(e.target)) {
      return
    }

    // The thread's own scroller carries .react-autoql-custom-scrollbars too, so
    // "nested" means a match that is strictly inside the container, not the
    // container itself.
    const nested = e.target?.closest?.(NESTED_SCROLLER_SELECTOR)
    const isOverNestedScroller = !!nested && nested !== container && container.contains(nested)

    // Not over a nested scroller: an ordinary thread scroll. This is the only place
    // the window is extended from - see above.
    if (!isOverNestedScroller) {
      this.lastThreadWheelTime = Date.now()
      return
    }

    // The thread is not mid-scroll, so the user means the thing under the cursor.
    if (Date.now() - (this.lastThreadWheelTime ?? 0) >= THREAD_WHEEL_IDLE_MS) {
      // PerfectScrollbar's wheel handler has to decide whether a nested scroller is
      // taking the delta, and it gets vertical backwards: it negates deltaY into
      // wheel-delta sign but then tests it with the DOM-sign conditions. A table
      // sitting at scrollTop 0 therefore reads as "nothing to scroll here", so PS
      // scrolls the thread on top of the browser scrolling the table - which is what
      // the user sees, since the table barely moves and the thread jumps. (Once the
      // table is off its top edge the inverted test happens to come out true again,
      // which is why only the first scroll of an untouched table misbehaves.)
      //
      // Stopping the event here keeps PS from ever seeing it. Nothing is prevented,
      // so the browser still scrolls the table natively, momentum and all.
      // A mostly-horizontal wheel is left alone so ChataTable's own handler still
      // gets to block Safari's two-finger back/forward gesture at the table's edge.
      if (this.canScrollVertically(nested, e.deltaY) && Math.abs(e.deltaY) >= Math.abs(e.deltaX ?? 0)) {
        e.stopPropagation()
      }

      // Nested scroller at its edge: left alone on purpose. PS bails out of those
      // (its inverted test reads them as consumed), and the browser's own scroll
      // chaining carries the delta up to the thread.
      return
    }

    // At the thread's own edge, let the event through so the table can take over
    // rather than swallowing the scroll entirely.
    const atTop = container.scrollTop <= 0
    const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 1
    if ((atTop && e.deltaY < 0) || (atBottom && e.deltaY > 0)) {
      return
    }

    // deltaY is only in pixels when deltaMode is DOM_DELTA_PIXEL. Firefox commonly
    // reports lines instead, which would scroll a few pixels per flick.
    const scale = e.deltaMode === 1 ? WHEEL_LINE_HEIGHT : e.deltaMode === 2 ? container.clientHeight : 1

    e.preventDefault()
    // We own this delta now — keep PerfectScrollbar and the table from applying it again.
    e.stopPropagation()
    container.scrollTop += e.deltaY * scale
  }

  checkIfAtBottom = () => {
    const container = this.messengerScrollComponent?.getContainer()
    if (!container) return

    const scrollTop = container.scrollTop
    const scrollHeight = container.scrollHeight
    const clientHeight = container.clientHeight
    const isAtBottom = scrollTop + clientHeight >= scrollHeight - 10 // 10px threshold

    if (this.state.isAtBottom !== isAtBottom) {
      this.setState({ isAtBottom })
    }
  }

  smoothScrollToBottom = () => {
    const container = this.messengerScrollComponent?.getContainer()
    if (!container) return

    const maxScrollTop = container.scrollHeight - container.clientHeight
    const startScrollTop = container.scrollTop
    const distance = maxScrollTop - startScrollTop
    const duration = 300 // ms
    const startTime = performance.now()

    const animateScroll = (currentTime) => {
      const elapsed = currentTime - startTime
      const progress = Math.min(elapsed / duration, 1)

      // Easing function (ease-out)
      const easeOut = 1 - Math.pow(1 - progress, 3)

      const currentScrollTop = startScrollTop + distance * easeOut
      container.scrollTop = currentScrollTop

      // Update scrollbars during animation
      this.messengerScrollComponent?.update()

      if (progress < 1) {
        requestAnimationFrame(animateScroll)
      } else {
        // Final update after animation completes
        container.scrollTop = maxScrollTop
        this.messengerScrollComponent?.update()
        this.checkIfAtBottom()
      }
    }

    requestAnimationFrame(animateScroll)
  }

  // Where a message starts and ends within the scrolled content. Measured on screen relative to the scroll
  // container: summing offsetTops climbs past the (unpositioned) content element to the page, so it
  // overshot by the messenger's own position. The toolbars hang above the message box, so its top is
  // whichever of the two is higher.
  getMessageScrollPosition = (messageElement, container) => {
    const containerTop = container.getBoundingClientRect().top
    const messageRect = messageElement.getBoundingClientRect()
    const toolbarTops = Array.from(messageElement.querySelectorAll('.chat-message-toolbar')).map(
      (toolbar) => toolbar.getBoundingClientRect().top,
    )
    return {
      // Room for the toolbars even if they haven't rendered yet when this measures
      top: container.scrollTop + Math.min(messageRect.top - MIN_TOOLBAR_ROOM, ...toolbarTops) - containerTop,
      bottom: container.scrollTop + messageRect.bottom - containerTop,
    }
  }

  scrollToMessageFit = (messageId) => {
    // Debounce: if we just scrolled to this message recently, skip
    const now = Date.now()
    if (this.lastScrollMessageId === messageId && now - this.lastScrollTime < 500) {
      return
    }

    // Clear any pending scrolls
    if (this.scrollTimeout) {
      clearTimeout(this.scrollTimeout)
      this.scrollTimeout = null
    }

    const container = this.messengerScrollComponent?.getContainer()
    if (!container) {
      this.scrollToBottom()
      return
    }

    // Try to find the element, with retries if needed
    const attemptScroll = (retries = 10) => {
      // Find the message element by ID
      const messageElement = document.getElementById(`message-${messageId}`)
      if (!messageElement) {
        if (retries > 0) {
          // Retry after a short delay
          setTimeout(() => attemptScroll(retries - 1), 100)
          return
        }
        // Fallback to bottom if message element not found after retries
        this.scrollToBottom()
        return
      }

      const { top, bottom } = this.getMessageScrollPosition(messageElement, container)
      const containerHeight = container.clientHeight
      const topScrollTop = Math.max(0, top - MESSAGE_TOP_SCROLL_PADDING)

      // Bigger than the screen, or its top is above the view: show its top (and toolbars)
      if (bottom - top > containerHeight || topScrollTop < container.scrollTop) {
        container.scrollTop = topScrollTop
        this.messengerScrollComponent?.update()
        return
      }

      // Bottom is below the view: reveal it, but never so far that the top (and toolbars) scrolls out of view
      if (bottom > container.scrollTop + containerHeight) {
        container.scrollTop = Math.min(bottom - containerHeight, topScrollTop)
        this.messengerScrollComponent?.update()
        this.lastScrollMessageId = messageId
        this.lastScrollTime = Date.now()
        return
      }

      // Message is already fully visible, no need to scroll
      this.lastScrollMessageId = messageId
      this.lastScrollTime = Date.now()
    }

    // Start attempting to scroll
    attemptScroll()
  }

  scrollToMessageTop = (messageId) => {
    // Debounce: if we just scrolled to this message recently, skip
    const now = Date.now()
    if (this.lastScrollMessageId === messageId && now - this.lastScrollTime < 500) {
      return
    }

    // Clear any pending scrolls
    if (this.scrollTimeout) {
      clearTimeout(this.scrollTimeout)
      this.scrollTimeout = null
    }

    const container = this.messengerScrollComponent?.getContainer()
    if (!container) {
      return
    }

    // Try to find the element, with retries if needed
    const attemptScroll = (retries = 3) => {
      // Find the message element by ID
      const messageElement = document.getElementById(`message-${messageId}`)
      if (!messageElement) {
        if (retries > 0) {
          // Retry after a short delay
          setTimeout(() => attemptScroll(retries - 1), 50)
          return
        }
        return
      }

      // Align the message's top (including its toolbars) with the top of the view. A short last
      // message can't scroll that far, so this stops at the bottom with the whole message in view.
      const { top } = this.getMessageScrollPosition(messageElement, container)
      const maxScrollTop = container.scrollHeight - container.clientHeight
      const targetScrollTop = Math.min(maxScrollTop, Math.max(0, top - MESSAGE_TOP_SCROLL_PADDING))

      const startScrollTop = container.scrollTop
      const distance = targetScrollTop - startScrollTop
      const duration = 300 // ms
      const startTime = performance.now()

      const animateScroll = (currentTime) => {
        const elapsed = currentTime - startTime
        const progress = Math.min(elapsed / duration, 1)

        // Easing function (ease-out)
        const easeOut = 1 - Math.pow(1 - progress, 3)

        const currentScrollTop = startScrollTop + distance * easeOut
        container.scrollTop = currentScrollTop

        // Update scrollbars during animation
        this.messengerScrollComponent?.update()

        if (progress < 1) {
          requestAnimationFrame(animateScroll)
        } else {
          // Final update after animation completes
          container.scrollTop = targetScrollTop
          this.messengerScrollComponent?.update()
          this.checkIfAtBottom()
        }
      }

      requestAnimationFrame(animateScroll)

      this.lastScrollMessageId = messageId
      this.lastScrollTime = Date.now()
    }

    // Start attempting to scroll
    requestAnimationFrame(() => {
      attemptScroll()
    })
  }
  onCSVDownloadProgress = ({ id, progress }) => {
    this.csvProgressLog[id] = progress
    if (this.messageRefs[id] && this.messageRefs[id]?._isMounted) {
      this.messageRefs[id].setState({
        csvDownloadProgress: progress,
      })
    }
  }

  // Stops the progress message's spinner when its export fails, so it doesn't
  // sit at "Fetching your file" forever next to the error message.
  onCSVDownloadError = ({ id }) => {
    delete this.csvProgressLog[id]
    if (this.messageRefs[id]?._isMounted) {
      this.messageRefs[id].setState({ csvDownloadFailed: true })
    }
  }

  // Whether there is a conversation to clear right now — for a host, in the tab
  // that's on screen. Reported up so the drawer header can show its "Clear
  // conversation" button only when it would do something.
  notifyContentChange = () => {
    if (!this.props.onContentChange) {
      return
    }

    const hasContent = this.isSessionHost()
      ? !!this.state.sessions.find((session) => session.id === this.state.activeSessionId)?.hasContent
      : !!this.state.messages?.length

    if (hasContent !== this.lastReportedHasContent) {
      this.lastReportedHasContent = hasContent
      this.props.onContentChange(hasContent)
    }
  }

  clearMessages = () => {
    if (this.isSessionHost()) {
      // Empty the tab first, which also cancels whatever it has in flight...
      this.getActiveSessionRef()?.clearMessages()

      // ...then replace the session object itself. Emptying the messages alone
      // leaves the tab on the same querySessionId (AutoQL-Session-ID) and its
      // first-wins title, so the next question would carry on the conversation the
      // user just cleared - on the backend, and under the old project after a
      // project switch. A new id also remounts the thread, the way closeSession
      // already starts the last tab over.
      this.setState((state) => {
        const index = state.sessions.findIndex((session) => session.id === state.activeSessionId)

        if (index === -1) {
          return null
        }

        const session = this.createSessionObject(state.sessions.filter((s) => s.id !== state.activeSessionId))
        const sessions = [...state.sessions]
        sessions[index] = session

        return { sessions, activeSessionId: session.id }
      })

      return
    }

    this.queryInputRef?.cancelQuery()
    if (this._isMounted) {
      this.setState({
        messages: [],
        isClearingAllMessages: true,
      })
    }
  }

  animateInputTextAndSubmit = (...params) => {
    if (this.isSessionHost()) {
      this.getActiveSessionRef()?.animateInputTextAndSubmit(...params)
      return
    }

    if (this.queryInputRef?._isMounted) {
      this.queryInputRef?.animateInputTextAndSubmit(...params)
    }
  }

  // Asks a saved query with its settings (QueryInput.askSavedQuery), unless a query is already running
  askSavedQuery = (share) => {
    if (this.isSessionHost()) {
      this.getActiveSessionRef()?.askSavedQuery(share)
      return
    }

    if (this.queryInputRef?._isMounted) {
      this.queryInputRef?.askSavedQuery?.(share)
    }
  }

  // Opens the input's saved queries menu (the "View" link after a save)
  openSavedQueries = () => {
    if (this.isSessionHost()) {
      this.getActiveSessionRef()?.openSavedQueries()
      return
    }

    if (this.queryInputRef?._isMounted) {
      this.queryInputRef?.openSavedQueries?.()
    }
  }

  onNoneOfTheseClick = (queryMessageID) => {
    this.addRequestMessage('None of these', queryMessageID)
    this.setState({ isQueryRunning: true })

    clearTimeout(this.feedbackTimeout)
    this.feedbackTimeout = setTimeout(() => {
      if (this._isMounted) {
        clearTimeout(this.responseDelayTimeout)
        this.setState({ isQueryRunning: false, isInputDisabled: false })
        this.addResponseMessage({
          content: (
            <div className='feedback-message'>
              Thank you for your feedback!
              <br />
              To continue, try asking another query.
            </div>
          ),
          queryMessageID,
        })
      }
    }, 1000)
  }

  onDrilldownStart = () => {
    if (this.state.isDrilldownRunning) {
      // Drilldown is already running. Tell onDrilldownEnd to not remove the loading dots
      this.keepLoading = true
    }

    this.setState({ isDrilldownRunning: true, isInputDisabled: true })
  }

  onDrilldownEnd = ({ response, error, originalQueryID, drilldownFilters } = {}) => {
    if (this._isMounted) {
      if (this.keepLoading) {
        this.keepLoading = false
      } else {
        clearTimeout(this.responseDelayTimeout)
        this.setState({ isDrilldownRunning: false, isInputDisabled: false })

        if (response) {
          this.addResponseMessage({ response, originalQueryID, drilldownFilters })
        } else if (error) {
          this.addResponseMessage({
            content: error,
          })
        }
      }
    }
  }

  getIsSuggestionResponse = (response) => {
    return !!response?.data?.data?.items
  }

  // The questions that reached the session's history: the ones whose answer has a query id, oldest first
  getHistoryQueryMessageIDs = () => [
    ...new Set(
      this.state.messages
        .filter((message) => message.queryMessageID && message.response?.data?.data?.query_id)
        .map((message) => message.queryMessageID),
    ),
  ]

  // In a session only the latest question in the history can be deleted, since the
  // backend can only drop the last turn of the session's history. Messages that never
  // reached that history (drilldowns, notices, failed questions) stay deletable.
  // A plain thread has no history, so anything can be deleted there.
  canDeleteMessage = (message, historyQueryMessageIDs = this.getHistoryQueryMessageIDs()) => {
    if (!this.props.querySessionId || !historyQueryMessageIDs.includes(message?.queryMessageID)) {
      return true
    }

    return message.queryMessageID === historyQueryMessageIDs[historyQueryMessageIDs.length - 1]
  }

  deleteMessage = (id) => {
    const { messages } = this.state
    const messageIndex = messages.findIndex((message) => id === message.id)
    const message = messages[messageIndex]

    if (!this.canDeleteMessage(message)) {
      return
    }

    let messagesToDelete = [id]
    if (message?.queryMessageID) {
      messagesToDelete = messages?.filter((m) => m.queryMessageID === message.queryMessageID).map((m) => m.id)
    }

    const newMessages = messages.filter((message) => !messagesToDelete.includes(message.id))
    this.setState({ messages: newMessages })

    this.removeFromSessionContext(messages.filter((message) => messagesToDelete.includes(message.id)))
  }

  // A deleted answer would otherwise keep going to the backend as history for later
  // questions in this session. Only a session tab has that history (it is keyed by the
  // AutoQL-Session-ID), so a plain thread has nothing to remove.
  removeFromSessionContext = (deletedMessages) => {
    if (!this.props.querySessionId) {
      return
    }

    const queryIds = deletedMessages.map((message) => message.response?.data?.data?.query_id).filter(Boolean)
    if (!queryIds.length) {
      return
    }

    queryIds.forEach((queryId) => {
      // Never rejects: a failed removal is only logged, since a deleted message that
      // still reaches the history is an edge case not worth interrupting the user for.
      const removal = removeQueryFromSessionContext({
        ...getAuthentication(this.props.authentication),
        queryId,
        sessionId: this.props.querySessionId,
      })
        .catch((error) => console.warn('Could not remove the deleted message from the session context', error))
        .finally(() => this.pendingSessionContextRemovals.delete(removal))

      this.pendingSessionContextRemovals.add(removal)
    })
  }

  // QueryInput holds each new question until the removals still in flight are recorded,
  // so that question's history is built without the deleted messages. A removal that
  // hangs holds it for SESSION_CONTEXT_REMOVAL_MAX_WAIT_MS at most.
  waitForSessionContextRemoval = () => {
    if (!this.pendingSessionContextRemovals.size) {
      return Promise.resolve()
    }

    let timeout
    return Promise.race([
      Promise.all(this.pendingSessionContextRemovals),
      new Promise((resolve) => (timeout = setTimeout(resolve, SESSION_CONTEXT_REMOVAL_MAX_WAIT_MS))),
    ]).finally(() => clearTimeout(timeout))
  }

  addMessage = (message) => {
    this.addMessages([message])
  }

  addMessages = (newMessages) => {
    const { messages } = this.state
    let updatedMessages = [...messages]

    // Update existing messages or add new ones
    newMessages.forEach((newMessage) => {
      const existingIndex = updatedMessages.findIndex((msg) => msg.id === newMessage.id)
      if (existingIndex >= 0) {
        // Update existing message
        updatedMessages[existingIndex] = newMessage
      } else {
        // Add new message
        updatedMessages.push(newMessage)
      }
    })

    if (updatedMessages.length > this.props.maxMessages) {
      updatedMessages = updatedMessages.slice(-this.props.maxMessages)
    }

    updatedMessages = truncateOldMessageData(updatedMessages, {
      keepHydratedMessages: this.props.keepHydratedMessages,
      truncateMinRows: this.props.truncateMinRows,
    })

    if (this._isMounted) {
      this.setState({
        messages: updatedMessages,
      })
    }
  }

  /**
   * The answer's columns changed - a custom column was added, or columns were shown or
   * hidden - and the response the message is holding no longer matches what is on
   * screen.
   *
   * Without this the two drift apart silently and only the sweep reveals it: it
   * truncates the response the message has, so the remount rebuilds the answer from
   * before the column existed. The column disappears, and so does any view that needed
   * it.
   *
   * Deliberately not a restore: no rows have been recovered, so the message stays
   * eligible for truncation - it is the up-to-date answer we want truncated.
   */
  onMessageResponseUpdate = (messageId, response) => {
    if (!this._isMounted || !response) {
      return
    }

    this.setState((state) => {
      const index = state.messages.findIndex((message) => message.id === messageId)

      if (index === -1 || state.messages[index].response === response) {
        return null
      }

      const messages = [...state.messages]
      messages[index] = { ...messages[index], response }

      return { messages }
    })
  }

  // Merged into the message rather than held in ChatMessage's state, so it survives the
  // remount that truncating and restoring this answer's data causes.
  onMessageViewStateChange = (messageId, patch) => {
    if (!this._isMounted || !patch) {
      return
    }

    this.setState((state) => {
      const index = state.messages.findIndex((message) => message.id === messageId)

      if (index === -1) {
        return null
      }

      const message = state.messages[index]
      const viewState = { ...message.viewState, ...patch }

      if (_isEqual(viewState, message.viewState)) {
        return null
      }

      const messages = [...state.messages]
      messages[index] = { ...message, viewState }

      return { messages }
    })
  }

  // The user asked for this answer's data back and QueryOutput has re-run the query.
  // Storing the rows here is what keeps them after the next remount, and the restored
  // flag is what stops the sweep above taking them away again on the next query.
  onMessageDataRestored = (messageId, response) => {
    if (!this._isMounted || !response?.data?.data?.rows) {
      return
    }

    this.setState((state) => {
      const index = state.messages.findIndex((message) => message.id === messageId)

      if (index === -1) {
        return null
      }

      const messages = [...state.messages]
      messages[index] = {
        ...messages[index],
        response,
        dataTruncated: undefined,
        isDataRestored: true,
      }

      return { messages }
    })
  }

  // savedQuerySettings: a saved query asked again says what its settings are (its added columns, filters and sorting)
  addRequestMessage = (text, queryMessageID, savedQuerySettings) => {
    this.addMessage(
      this.createMessage({
        content: text,
        isResponse: false,
        queryMessageID,
        savedQuerySettings: savedQuerySettings?.length ? savedQuerySettings : undefined,
      }),
    )
  }

  addResponseMessage = (params = {}) => {
    let message
    params.isResponse = true

    if (params?.response?.error === 'Unauthenticated') {
      message = this.createErrorMessage(UNAUTHENTICATED_ERROR)
    } else if (params?.response?.error === 'Parse error') {
      message = this.createErrorMessage(GENERAL_QUERY_ERROR)
    } else if (!params?.response && !params?.content) {
      message = this.createErrorMessage()
    } else {
      const appliedFilters = this.getAppliedFilters(params?.response)
      message = this.createMessage({
        ...params,
        appliedFilters,
      })
    }

    if (message) {
      this.addMessage(message)
    }
  }

  // The tab is named from its first query by a request of its own, made alongside
  // the query rather than after it. A failed or empty answer lets the next query
  // try again; the host keeps whichever title it accepts first.
  //
  // Only for a tab of a session host (enableSessions): without the tab strip there is
  // nothing to name, so the request would be wasted. isSessionTab is set only by the
  // host, and checked as well as the callback so a consumer passing
  // onSessionTitleChange to a plain thread doesn't start making the call.
  requestSessionTitle = (query) => {
    if (!this.props.isSessionTab || !this.props.onSessionTitleChange || this.isSessionTitleRequested || !query) {
      return
    }

    this.isSessionTitleRequested = true

    fetchQueryTitle({ query, authentication: this.props.authentication })
      .then((title) => {
        if (!title) {
          this.isSessionTitleRequested = false
          return
        }

        if (this._isMounted) {
          this.props.onSessionTitleChange(title)
        }
      })
      .catch((error) => {
        this.isSessionTitleRequested = false
        console.error('Unable to fetch the session title', error)
      })
  }

  // messageParams: from a saved query asked again (see QueryInput.submitQuery)
  onInputSubmit = (query, id, messageParams) => {
    this.requestSessionTitle(query)
    this.addRequestMessage(query, id, messageParams?.settings)
    this.setState({ isInputDisabled: true })
    this.responseDelayTimeout = setTimeout(() => {
      this.setState({ isQueryRunning: true })
    }, 600)
  }

  onResponse = (response, query, queryMessageID, messageParams) => {
    if (this._isMounted) {
      this.setState({ isQueryRunning: false, isInputDisabled: false })

      if (response?.data?.message === REQUEST_CANCELLED_ERROR && this.state.isClearingAllMessages) {
        this.setState({
          isClearingAllMessages: false,
          isQueryRunning: false,
          isDrilldownRunning: false,
          isInputDisabled: false,
        })
        return
      }

      if (this.getIsSuggestionResponse(response)) {
        this.addResponseMessage({
          content: 'I want to make sure I understood your query. Did you mean:',
          queryMessageID,
        })
      }

      // Keep around in case we want to use authorization_url
      if (_has(response?.data?.data, 'authorization_url')) {
        this.addResponseMessage({
          content: (
            <span>
              Looks like you're trying to query a Microsoft Dynamics data source.
              <a href={response.data.data.authorization_url} target='_blank' rel='noreferrer'>
                Click here to authorize access then try querying again.
              </a>
            </span>
          ),
          queryMessageID,
        })
      } else {
        // A saved query's answer starts out shown the way it was saved
        this.addResponseMessage({ response, query, queryMessageID, viewState: messageParams?.viewState })
      }

      clearTimeout(this.responseDelayTimeout)

      //disable input focus for mobile, as ios keyboard has bug
      !isMobile && this.focusInput()
    }
  }

  createMessage = (params = {}) => {
    const uniqueId = params.id || uuid()

    return {
      id: uniqueId,
      type: params.response?.data?.data?.display_type,
      ...params,
    }
  }

  createErrorMessage = (content, queryMessageID) => {
    return this.createMessage({
      content: content || GENERAL_QUERY_ERROR,
      isResponse: true,
      type: 'error',
      queryMessageID,
    })
  }

  getAppliedFilters = (response) => {
    try {
      let persistedFilters = response?.data?.data?.fe_req?.persistent_filter_locks
      let sessionFilters = response?.data?.data?.fe_req?.session_filter_locks

      if (!Array.isArray(persistedFilters)) {
        persistedFilters = []
      }
      if (!Array.isArray(sessionFilters)) {
        sessionFilters = []
      }

      return [...persistedFilters, ...sessionFilters]
    } catch (error) {
      return []
    }
  }

  // Takes a state object so componentDidUpdate can ask the same question of
  // prevState and spot the transition into thinking.
  isThinkingState = (state) => {
    return !!(state?.isQueryRunning || state?.isDrilldownRunning || state?.isGeneratingSummary)
  }

  isChataThinking = () => {
    return this.isThinkingState(this.state)
  }

  // The thinking indicator mounts on its own — 600ms after the request message
  // in onInputSubmit — so the scroll that followed that message ran against
  // content this element wasn't part of yet. Adding it grows the thread with
  // nothing repositioning the view, which leaves it below the fold on any
  // conversation long enough to scroll. Nudge it back into frame, but only when
  // it is genuinely cut off, so an already-visible indicator doesn't jump.
  scrollThinkingIndicatorIntoView = () => {
    requestAnimationFrame(() => {
      const container = this.messengerScrollComponent?.getContainer()
      if (!container || !this.isChataThinking()) {
        return
      }

      const indicator = container.querySelector('.chat-content-thinking-indicator')
      if (!indicator) {
        return
      }

      // The watermark bar is painted over the foot of the scroll container, so
      // the last stretch of it isn't really visible.
      const bottomBar = this.chatContentRef?.querySelector('.chat-content-bottom-bar')
      const visibleBottom = container.getBoundingClientRect().bottom - (bottomBar?.getBoundingClientRect().height ?? 0)

      if (indicator.getBoundingClientRect().bottom > visibleBottom) {
        this.smoothScrollToBottom()
      }
    })
  }

  // ---- Filter lock ----
  // The thread owns the lock wherever it is rendered — standalone, or as the Data
  // Messenger's chat page. It sits at the head of the query input, it scopes the
  // queries this thread sends, and its locked filters feed this thread's
  // QueryInput, so there is nothing about it a parent is better placed to hold.
  //
  // A session tab is the one exception: its host renders one lock for the whole
  // strip and hands the element down, so the tabs share a single set of filters
  // instead of each fetching and holding its own.
  ownsFilterLock = () => {
    if (this.props.isSessionTab) {
      return false
    }

    // Deliberately NOT the top-level `enableFilterLocking` prop, even though it
    // is declared here: it predates this and standalone consumers pass it while
    // running their own lock and feeding this thread through `queryFilters`.
    // Counting it would swap their filters for ours and give them two lock
    // buttons. The Data Messenger's chat gets its lock from the config flag.
    return !!this.props.showFilterLockButton || !!this.props.autoQLConfig?.enableFilterLocking
  }

  // What sits at the head of this thread's query input: the consumer's own content if
  // they passed any, otherwise the lock - the host's when this is a tab, its own
  // otherwise.
  getQueryInputLeftContent = () => {
    if (this.props.queryInputLeftContent !== undefined) {
      return this.props.queryInputLeftContent
    }

    if (this.props.isSessionTab) {
      return this.props.filterLockElement ?? null
    }

    return this.ownsFilterLock() ? this.renderFilterLockPopover() : null
  }

  // Same reason as the lock: one element, so only the tab on screen gets it. null rather
  // than undefined for the others, so a background tab doesn't fall back to a lock of
  // its own.
  getSessionQueryInputLeftContent = (isActiveSession) => {
    if (this.props.queryInputLeftContent === undefined) {
      return undefined
    }

    return isActiveSession ? this.props.queryInputLeftContent : null
  }

  openFilterLockMenu = () => {
    if (!this.state.isFilterLockMenuOpen) {
      this.setState({ isFilterLockMenuOpen: true })
    }
  }

  closeFilterLockMenu = () => {
    if (this.state.isFilterLockMenuOpen) {
      this.setState({ isFilterLockMenuOpen: false })
    }
  }

  // Clicking a value label in a response inserts it as a locked filter. Only
  // wired when this thread owns the lock; the consumer's callback still fires
  // either way.
  onRTValueLabelClick = (text) => {
    this.props.onRTValueLabelClick?.(text)
    this.setState({ isFilterLockMenuOpen: true }, () => {
      this.filterLockRef?.insertFilter(text)
    })
  }

  onFilterChange = (allFilters) => {
    // FilterLockPopover emits the full lock list (session + persistent) on mount
    // and on edits. BOTH kinds scope the current query's results — the persist
    // flag only governs lifetime (persistent locks are saved server-side and
    // refetched next session; session locks last only this session), not whether
    // a lock applies now. So forward every lock to QueryInput's queryFilters.
    const lockedFilters = allFilters ?? []
    this.setState({ lockedFilters, hasFilters: !!lockedFilters.length, hasFetchedFilters: true })

    // Mirror it up so a parent holding this thread (the Data Messenger, whose
    // ref is what integrators read) can reflect the lock state without owning
    // the popover.
    this.props.onFilterLockChange?.(lockedFilters)
  }

  // A plain-text summary of what the next query is scoped to, grouped by the
  // category each value came from and split by include/exclude. Text rather than
  // HTML so a filter value — which is user data — can never inject markup; the
  // newlines render because the tooltip class sets white-space: pre-line.
  getFilterSummary = () => {
    const filters = this.state.lockedFilters ?? []

    if (!filters.length) {
      return undefined
    }

    const groups = []
    filters.forEach((filter) => {
      const category = filter.show_message || 'Filter'
      const isExcluded = filter.filter_type === 'exclude'
      let group = groups.find((g) => g.category === category && g.isExcluded === isExcluded)

      if (!group) {
        group = { category, isExcluded, values: [] }
        groups.push(group)
      }

      group.values.push(filter.value)
    })

    const MAX_VALUES_PER_GROUP = 4
    const lines = groups.map(({ category, isExcluded, values }) => {
      const shown = values.slice(0, MAX_VALUES_PER_GROUP)
      const remaining = values.length - shown.length
      const suffix = remaining > 0 ? `, +${remaining} more` : ''
      return `${category}${isExcluded ? ' (excluded)' : ''}: ${shown.join(', ')}${suffix}`
    })

    return [lang.filterSummaryTooltipTitle, ...lines].join('\n')
  }

  renderFilterLockPopover = () => {
    const filterSummary = this.getFilterSummary()

    return (
      <FilterLockPopover
        ref={(r) => (this.filterLockRef = r)}
        authentication={this.props.authentication}
        isOpen={this.state.isFilterLockMenuOpen}
        onChange={this.onFilterChange}
        onClose={this.closeFilterLockMenu}
        // With sessions on, the popover is rendered into whichever tab is on
        // screen, so switching tabs unmounts and remounts it. A remount that
        // refetched would come back with persisted locks only, silently dropping
        // every session-scoped lock (those live in the popover's own state, not
        // in the filter-locking API). Seed it from what we already hold instead.
        seedFilters={this.state.hasFetchedFilters ? this.state.lockedFilters : undefined}
        parentElement={this.chatContentRef}
        // The menu takes its width from the boundary, which keeps it inside a panel
        // as narrow as the Data Messenger drawer. On a full-page thread that would
        // stretch it across the screen, so .filter-lock-popover caps it in CSS.
        boundaryElement={this.chatContentRef}
        // Match the other tooltip consumers in this render: when a consumer
        // passes its own tooltipID we do NOT mount our <Tooltip> (see render),
        // so hardcoding TOOLTIP_ID here would aim the popover's tooltips at an
        // unmounted target and they'd silently never show.
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        // Toolbar sits just above the bottom composer — open the menu upward,
        // into the thread area, away from the input.
        positions={['top', 'bottom', 'left', 'right']}
        align='start'
        // No pointer arrow, and sit flush above the pill (padding 0) so the menu
        // covers the empty-state logo/title band instead of leaving them peeking
        // out below it.
        showArrow={false}
        padding={0}
      >
        {/* The same control the Data Messenger puts at the head of its input pill,
            rather than a labelled pill on a row of its own above the composer: it
            scopes the next query, so it belongs where you read it before typing —
            and a standalone ChatContent on a phone has no room for an extra row. */}
        <button
          className={`react-autoql-input-filter-lock-btn${this.state.isFilterLockMenuOpen ? ' is-open' : ''}${
            this.state.hasFilters ? ' has-filters' : ''
          }${isMobile ? ' mobile' : ''}`}
          // With filters on, the tooltip says what they are and says it straight
          // away — the badge alone tells you something is filtered but not what,
          // and that is the thing you want to check before asking a question.
          data-tooltip-content={filterSummary ?? this.props.filterLockButtonLabel ?? lang.openFilterLocking}
          data-tooltip-delay-show={filterSummary ? 0 : undefined}
          data-tooltip-id={this.props.tooltipID ?? this.TOOLTIP_ID}
          onClick={this.state.isFilterLockMenuOpen ? this.closeFilterLockMenu : this.openFilterLockMenu}
        >
          <span className='react-autoql-filter-lock-icon-container'>
            <Icon type='filter' />
            {this.state.hasFilters ? <div className='react-autoql-filter-lock-icon-badge' /> : null}
          </span>
        </button>
      </FilterLockPopover>
    )
  }

  // Auto Analyze runs from different answers can overlap, so each is tracked by its id: it's
  // generating while any run is, and a run's status line goes when that run ends, not another.
  activeSummaryRuns = new Set()

  setGeneratingSummary = (isGenerating, runId = 'default') => {
    if (isGenerating) {
      this.activeSummaryRuns.add(runId)
    } else {
      this.activeSummaryRuns.delete(runId)
    }

    if (this._isMounted) {
      this.setState((state) => ({
        isGeneratingSummary: this.activeSummaryRuns.size > 0,
        summaryStatus: state.summaryStatus?.runId === runId ? null : state.summaryStatus,
      }))
    }
  }

  // Lines from a run that has ended are dropped.
  setSummaryStatus = (status, runId = 'default') => {
    const text = typeof status?.text === 'string' ? status.text.trim() : ''
    if (this._isMounted && this.activeSummaryRuns.has(runId) && text) {
      this.setState({ summaryStatus: { text, runId } })
    }
  }

  isLaidOut = () => {
    return this.props.isActivePage ?? this.props.shouldRender
  }

  shouldHideQueryInputComponent = () => {
    const { hideChatBarAfterInitialResponse } = this.props
    const { messages } = this.state

    if (hideChatBarAfterInitialResponse && messages.length > 0) {
      return true
    }
    return !this.isLaidOut()
  }
  onMessageResize = (messageId) => {
    if (!this.messengerScrollComponent) {
      return
    }

    this.messengerScrollComponent.update()
    // Don't scroll on resize - let the initial scroll handle positioning
    // This prevents multiple conflicting scrolls
  }

  renderSessionTabs = () => {
    const { sessions, activeSessionId } = this.state

    return (
      <SessionTabs
        items={sessions.map((session) => ({
          id: session.id,
          title: session.title,
          // Stays on the last tab, which closing resets rather than removes - but
          // not while that tab is still empty, where the reset would look like the
          // click did nothing.
          canClose: sessions.length > 1 || !!session.hasContent,
          closeLabel: `Close ${session.title}`,
          hasUpdate: !!session.hasUnseenResult,
          isRunning: !!session.isThinking,
        }))}
        activeId={activeSessionId}
        onSelect={this.setActiveSession}
        onClose={this.closeSession}
        onNew={this.addSession}
        canAddNew={sessions.length < MAX_SESSIONS}
        newLabel='New chat'
        closeItemTooltip='Close chat'
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        isSmallScreen={this.state.isSmallScreen}
      />
    )
  }

  // Session host: the tab bar, plus one ChatContent per session. Every session
  // stays mounted so its responses keep their state; only the active one is
  // laid out and allowed to re-render.
  renderSessions = () => {
    const isLaidOut = this.isLaidOut()

    return (
      <ErrorBoundary>
        <div
          className={`react-autoql-chat-sessions ${isLaidOut ? '' : 'react-autoql-content-hidden'}`}
          // The threads hide themselves the same way when they aren't laid out,
          // but the tab bar is the host's own — it has to go too.
          style={isLaidOut ? undefined : { visibility: 'hidden', opacity: '0', display: 'none' }}
        >
          {this.renderSessionTabs()}
          <div className='react-autoql-chat-sessions-content'>
            {this.state.sessions.map((session) => {
              const isActiveSession = session.id === this.state.activeSessionId

              return (
                <ChatContent
                  {...this.props}
                  key={session.id}
                  // React calls this with null as the tab unmounts, which is where a
                  // closed session's ref is dropped - doing it from closeSession
                  // instead would be undone by that detach.
                  ref={(r) => {
                    if (r) {
                      this.sessionRefs[session.id] = r
                    } else {
                      delete this.sessionRefs[session.id]
                    }
                  }}
                  isSessionTab={true}
                  enableSessions={false}
                  querySessionId={session.id}
                  // Only the host reports content up to the drawer header, and it
                  // reports the active tab's state. A tab inheriting this from the
                  // spread would clobber that with its own, background or not.
                  onContentChange={undefined}
                  onSessionTitleChange={(title) => this.setSessionTitle(session.id, title)}
                  onSessionContentChange={(hasContent) => this.setSessionHasContent(session.id, hasContent)}
                  onSessionThinkingChange={(isThinking) => this.setSessionThinking(session.id, isThinking)}
                  // One lock for the strip: the host holds the filters and the
                  // element, and only the tab on screen mounts it.
                  filterLockElement={isActiveSession && this.ownsFilterLock() ? this.renderFilterLockPopover() : null}
                  queryInputLeftContent={this.getSessionQueryInputLeftContent(isActiveSession)}
                  queryFilters={this.ownsFilterLock() ? this.state.lockedFilters : this.props.queryFilters}
                  onRTValueLabelClick={
                    this.ownsFilterLock() ? this.onRTValueLabelClick : this.props.onRTValueLabelClick
                  }
                  shouldRender={this.props.shouldRender && isActiveSession}
                  isActivePage={isLaidOut && isActiveSession}
                />
              )
            })}
          </div>
        </div>
        {!this.props.tooltipID && <Tooltip tooltipId={this.TOOLTIP_ID} positionStrategy='fixed' />}
      </ErrorBoundary>
    )
  }

  renderEmptyStateIntro = () => (
    <>
      <Icon type='react-autoql-logo' className='chat-content-empty-state-logo' />
      <h3 className='chat-content-empty-state-title'>{this.props.emptyStateTitle ?? lang.emptyStateTitle}</h3>
      <p className='chat-content-empty-state-subtitle'>{this.props.emptyStateSubtitle ?? lang.emptyStateSubtitle}</p>
    </>
  )

  render = () => {
    if (this.isSessionHost()) {
      return this.renderSessions()
    }

    const { messages } = this.state
    const isEmpty = messages.length === 0 && !this.isChataThinking()
    // Only the latest answer carries the interpretation coach mark, so it doesn't
    // repeat down the thread, and only while the thread is on screen: it pops up
    // once per page, so one offered in a hidden session tab would be used up where
    // nobody sees it.
    const interpretationHintMessageId =
      this.props.enableOnboarding && this.props.shouldRender
        ? [...messages].reverse().find((message) => message.isResponse && message.response)?.id
        : undefined

    let chatMessageVisibility
    let chatMessageOpacity
    let chatMessageDisplay
    let queryInputVisibility
    let queryInputOpacity
    let queryInputDisplay

    const hideQueryInput = this.shouldHideQueryInputComponent()
    const isLaidOut = this.isLaidOut()

    if (!isLaidOut) {
      chatMessageVisibility = 'hidden'
      chatMessageOpacity = '0'
      chatMessageDisplay = 'none'
      queryInputVisibility = 'hidden'
      queryInputOpacity = '0'
      queryInputDisplay = 'none'
    } else if (hideQueryInput) {
      queryInputVisibility = 'hidden'
      queryInputOpacity = '0'
    }

    const historyQueryMessageIDs = this.getHistoryQueryMessageIDs()

    return (
      <ErrorBoundary>
        <div
          ref={(r) => (this.chatContentRef = r)}
          className={`chat-content-wrapper ${isLaidOut ? '' : 'react-autoql-content-hidden'}`}
          style={{ visibility: chatMessageVisibility, opacity: chatMessageOpacity, display: chatMessageDisplay }}
        >
          <div
            className={`chat-content-scroll-container
              ${this.props.enableQueryInputTopics === false ? 'no-topics' : ''}
              ${isMobile ? 'mobile-padding' : ''}`}
          >
            <CustomScrollbars
              ref={(r) => (this.messengerScrollComponent = r)}
              className='chat-content-scrollbars-container'
              suppressScrollX
            >
              <div className='chat-content-container'>
                {messages.map((message) => {
                  const canDelete = this.canDeleteMessage(message, historyQueryMessageIDs)
                  return (
                    <ChatMessage
                      key={message.id}
                      id={message.id}
                      ref={(r) => (this.messageRefs[message.id] = r)}
                      authentication={this.props.authentication}
                      autoQLConfig={this.props.autoQLConfig}
                      isCSVProgressMessage={message.isCSVProgressMessage}
                      initialCSVDownloadProgress={this.csvProgressLog[message.id]}
                      onCSVDownloadProgress={this.onCSVDownloadProgress}
                      onCSVDownloadError={this.onCSVDownloadError}
                      queryId={message.queryId}
                      queryText={message.query}
                      originalQueryID={message.originalQueryID}
                      queryMessageID={message.queryMessageID}
                      isDataMessengerOpen={this.props.isDataMessengerOpen}
                      isActive={this.state.activeMessageId === message.id}
                      addMessageToDM={this.addResponseMessage}
                      onDrilldownStart={this.onDrilldownStart}
                      onDrilldownEnd={this.onDrilldownEnd}
                      isResponse={message.isResponse}
                      showInterpretationHint={message.id === interpretationHintMessageId}
                      isChataThinking={this.isChataThinking()}
                      onSuggestionClick={this.animateInputTextAndSubmit}
                      setGeneratingSummary={this.setGeneratingSummary}
                      setSummaryStatus={this.setSummaryStatus}
                      customToolbarOptions={this.props.customToolbarOptions}
                      valueActionCallbacks={this.props.valueActionCallbacks}
                      content={message.content}
                      scrollToBottom={this.scrollToBottom}
                      scrollToMessageTop={this.scrollToMessageTop}
                      scrollToMessageFit={this.scrollToMessageFit}
                      dataFormatting={this.props.dataFormatting}
                      response={message.response}
                      type={message.type}
                      drilldownFilters={message.drilldownFilters}
                      summaryResponseData={message.summaryResponseData}
                      focusPromptUsed={message.focusPromptUsed}
                      summaryItems={message.summaryItems}
                      onErrorCallback={this.props.onErrorCallback}
                      enableCyclicalDates={this.props.enableCyclicalDates}
                      onSuccessAlert={this.props.onSuccessAlert}
                      deleteMessageCallback={this.deleteMessage}
                      enableMessageDelete={this.props.enableMessageDelete !== false && canDelete}
                      createDataAlertCallback={this.props.createDataAlertCallback}
                      onViewSavedQueries={this.props.onViewSavedQueries}
                      scrollContainerRef={this.messengerScrollComponent}
                      isResizing={this.props.isResizing}
                      enableDynamicCharting={this.props.enableDynamicCharting}
                      onNoneOfTheseClick={this.onNoneOfTheseClick}
                      autoChartAggregations={this.props.autoChartAggregations}
                      onRTValueLabelClick={
                        this.ownsFilterLock() ? this.onRTValueLabelClick : this.props.onRTValueLabelClick
                      }
                      appliedFilters={message.appliedFilters}
                      savedQuerySettings={message.savedQuerySettings}
                      disableMaxHeight={this.props.disableMaxMessageHeight}
                      queryRequestData={message.queryRequestData}
                      // Held on the message so they survive the remount that truncating
                      // and restoring this answer's data causes.
                      viewState={message.viewState}
                      onViewStateChange={this.onMessageViewStateChange}
                      dataTruncated={message.dataTruncated}
                      dataVersion={message.dataVersion}
                      onRestoreData={this.onMessageDataRestored}
                      onResponseUpdate={this.onMessageResponseUpdate}
                      popoverParentElement={this.chatContentRef}
                      isVisibleInDOM={isLaidOut}
                      dataPageSize={this.props.dataPageSize}
                      shouldRender={this.props.shouldRender}
                      source={this.props.source}
                      scope={this.props.scope}
                      querySessionId={this.props.querySessionId}
                      tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
                      chartTooltipID={this.props.chartTooltipID}
                      subjects={this.state.subjects}
                      onMessageResize={this.onMessageResize}
                      enableCustomColumns={this.props.enableCustomColumns}
                      disableAggregationMenu={this.props.disableAggregationMenu}
                      allowCustomColumnsOnDrilldown={this.props.allowCustomColumnsOnDrilldown}
                      preferRegularTableInitialDisplayType={this.props.preferRegularTableInitialDisplayType}
                      enableMagicWand={this.props.enableMagicWand}
                      showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
                      enableBillingGate={this.props.enableBillingGate}
                      onQuotaExceeded={this.props.onQuotaExceeded}
                      enableQuerySuggestions={this.props.enableQuerySuggestions}
                    />
                  )
                })}
                {this.isChataThinking() && (
                  <div className='chat-content-thinking-indicator'>
                    <div className='chat-content-thinking-avatar' aria-hidden='true'>
                      <Icon type='react-autoql-logo' />
                    </div>
                    <LoadingDots />
                    {/* Auto Analyze's status lines, as the data agent shows them. Keyed so each
                        new line fades in rather than swapping silently. */}
                    {this.state.isGeneratingSummary && !!this.state.summaryStatus?.text && (
                      <span
                        key={this.state.summaryStatus.text}
                        className='chat-content-thinking-text'
                        aria-live='polite'
                        data-test='chat-content-thinking-text'
                      >
                        {this.state.summaryStatus.text}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </CustomScrollbars>
            {isEmpty && <div className='chat-content-empty-state'>{this.renderEmptyStateIntro()}</div>}
            {!this.state.isAtBottom && (
              <button
                className='scroll-to-bottom-button'
                onClick={this.smoothScrollToBottom}
                aria-label='Scroll to bottom'
              >
                <Icon type='caret-down' />
              </button>
            )}
            <div className='chat-content-bottom-bar'>
              {/* Kept as a flex spacer so the watermark stays centred */}
              <div className='bottom-bar-left' />
              <div className='watermark'>
                <Icon type='react-autoql-bubbles-outlined' />
                {lang.run}
              </div>
              <div className='bottom-bar-right' />
            </div>
          </div>
          {/* Above the input rather than in the empty state, so it stays through the
              conversation until closed. A row of its own, outside the composer, so it
              doesn't move the composer's measured top. */}
          {this.props.enableOnboarding && !hideQueryInput && <WhatsNew />}
          <div
            ref={this.setComposerRef}
            style={{ visibility: queryInputVisibility, opacity: queryInputOpacity, display: queryInputDisplay }}
            className={`chat-bar-container ${!hideQueryInput ? '' : 'react-autoql-content-hidden'}`}
          >
            <QueryInput
              ref={(r) => (this.queryInputRef = r)}
              className='chat-drawer-chat-bar'
              authentication={this.props.authentication}
              autoQLConfig={this.props.autoQLConfig}
              onSubmit={this.onInputSubmit}
              showSavedQueries={!!this.props.showSavedQueries}
              onResponseCallback={this.onResponse}
              addResponseMessage={this.addResponseMessage}
              isDisabled={this.state.isInputDisabled}
              enableVoiceRecord={this.props.enableVoiceRecord}
              autoCompletePlacement='above'
              showChataIcon={false}
              placeholder={this.props.inputPlaceholder}
              onErrorCallback={this.props.onErrorCallback}
              source={this.props.source}
              scope={this.props.scope}
              queryFilters={this.ownsFilterLock() ? this.state.lockedFilters : this.props.queryFilters}
              sessionId={this.props.sessionId}
              querySessionId={this.props.querySessionId}
              waitBeforeQuery={this.waitForSessionContextRemoval}
              dataPageSize={this.props.dataPageSize}
              isResizing={this.props.isResizing}
              shouldRender={this.props.shouldRender}
              tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
              executeQuery={this.props.executeQuery}
              enableQueryInputTopics={this.props.enableQueryInputTopics}
              enableQuerySuggestions={this.props.enableQuerySuggestions}
              enableTopicSampleQueries={this.props.enableTopicSampleQueries}
              // The filter lock sits at the head of the input pill. A consumer's own
              // queryInputLeftContent wins - only one control fits there.
              leftContent={this.getQueryInputLeftContent()}
              disableColumnSelection={this.props.disableColumnSelectionForDataExplorer}
            />
          </div>
        </div>
        {!this.props.tooltipID && <Tooltip tooltipId={this.TOOLTIP_ID} positionStrategy='fixed' />}
      </ErrorBoundary>
    )
  }
}
