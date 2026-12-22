import React from 'react'
import { shallow } from 'enzyme'
import ChatContent from './ChatContent'
import { QueryInput } from '../QueryInput'
import { SessionTabs } from '../SessionTabs'
import { ChatMessage } from '../ChatMessage'
import { WhatsNew } from '../Onboarding'
import { fetchQueryTitle } from '../../js/queryTitleService'
import { removeQueryFromSessionContext } from 'autoql-fe-utils'

// Prevent react-tooltip from scheduling MutationObservers during tests
jest.mock('react-tooltip', () => ({ Tooltip: () => null, __esModule: true }))

// Sessions never hit the network, but a plain thread fetches its subject list on
// mount — stub it so these tests don't reach out.
jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchSubjectList: () => Promise.resolve([]),
  removeQueryFromSessionContext: jest.fn(),
}))

jest.mock('../../js/queryTitleService', () => ({ fetchQueryTitle: jest.fn() }))

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

const requiredProps = {
  authentication: { token: 'token', apiKey: 'key', domain: 'domain' },
  autoQLConfig: {},
  enableVoiceRecord: false,
  maxMessages: 20,
  inputPlaceholder: 'Type your queries here',
  enableDynamicCharting: true,
  autoChartAggregations: true,
  enableFilterLocking: false,
  onErrorCallback: () => {},
  onSuccessAlert: () => {},
}

// Shallow, not dived: the wrapper has to stay on the ChatContent instance so
// the session tests can drive its methods and read its state. The whole element
// tree it returns (ErrorBoundary and everything under it) is still findable.
const setup = (props = {}) => shallow(<ChatContent {...requiredProps} {...props} />)

// The strip itself is SessionTabs' business (and its own test's); what ChatContent
// owns is the list of sessions it hands over, so these read that rather than the
// rendered chips.
const getTabBar = (wrapper) => wrapper.find(SessionTabs)
const getTabs = (wrapper) => getTabBar(wrapper).prop('items')
const getTitles = (wrapper) => getTabs(wrapper).map((tab) => tab.title)
const getThreads = (wrapper) => wrapper.find(ChatContent)

describe('sessions disabled (default)', () => {
  test('renders a single thread with no tab bar', () => {
    const wrapper = setup()
    expect(wrapper.find(SessionTabs).exists()).toBe(false)
    expect(getThreads(wrapper).exists()).toBe(false)
    expect(wrapper.find('.chat-content-wrapper').exists()).toBe(true)
  })

  test('sends no session id with typed queries', () => {
    const wrapper = setup()
    expect(wrapper.find(QueryInput).prop('querySessionId')).toBeUndefined()
  })
})

describe('enableSessions', () => {
  test('starts with one New thread session and a thread for it', () => {
    const wrapper = setup({ enableSessions: true })
    const tabs = getTabs(wrapper)

    expect(tabs).toHaveLength(1)
    expect(tabs[0].title).toContain('New thread')

    const threads = getThreads(wrapper)
    expect(threads).toHaveLength(1)
    expect(threads.at(0).prop('isSessionTab')).toBe(true)
    // Sessions off on the child, otherwise it would render its own tab bar.
    expect(threads.at(0).prop('enableSessions')).toBe(false)
  })

  test('gives each session its own uuid', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    const ids = getThreads(wrapper).map((thread) => thread.prop('querySessionId'))
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toBeTruthy()
    expect(ids[0]).not.toBe(ids[1])
  })

  test('only the active session is laid out', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    // addSession activates the new tab.
    const threads = getThreads(wrapper)
    expect(threads.at(0).prop('isActivePage')).toBe(false)
    expect(threads.at(0).prop('shouldRender')).toBe(false)
    expect(threads.at(1).prop('isActivePage')).toBe(true)
    expect(threads.at(1).prop('shouldRender')).toBe(true)
  })

  test('the + button adds a tab and switches to it', () => {
    const wrapper = setup({ enableSessions: true })
    getTabBar(wrapper).prop('onNew')()
    wrapper.update()

    const tabs = getTabs(wrapper)
    expect(tabs).toHaveLength(2)
    expect(tabs[1].title).toContain('New thread 2')
    expect(getTabBar(wrapper).prop('activeId')).toBe(tabs[1].id)
  })

  test('stops at 8 tabs, the same ceiling the Data Agent puts on threads', () => {
    const wrapper = setup({ enableSessions: true })

    for (let i = 0; i < 10; i += 1) {
      wrapper.instance().addSession()
    }
    wrapper.update()

    expect(getTabs(wrapper)).toHaveLength(8)
    expect(getTabBar(wrapper).prop('canAddNew')).toBe(false)
  })

  test('clicking a tab activates it', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    const firstTabId = getTabs(wrapper)[0].id
    getTabBar(wrapper).prop('onSelect')(firstTabId)
    wrapper.update()

    expect(getTabBar(wrapper).prop('activeId')).toBe(firstTabId)
  })

  test('no close button on the last remaining session', () => {
    const wrapper = setup({ enableSessions: true })
    expect(getTabs(wrapper).map((tab) => tab.canClose)).toEqual([false])

    wrapper.instance().addSession()
    wrapper.update()
    expect(getTabs(wrapper).map((tab) => tab.canClose)).toEqual([true, true])
  })

  test('closing the active tab falls back to the one on its left', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    const firstSessionId = wrapper.state('sessions')[0].id
    getTabBar(wrapper).prop('onClose')(getTabs(wrapper)[1].id)
    wrapper.update()

    expect(getTabs(wrapper)).toHaveLength(1)
    expect(wrapper.state('activeSessionId')).toBe(firstSessionId)
  })

  test('closing an inactive tab leaves the active one alone', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    const activeSessionId = wrapper.state('activeSessionId')
    getTabBar(wrapper).prop('onClose')(getTabs(wrapper)[0].id)
    wrapper.update()

    expect(wrapper.state('activeSessionId')).toBe(activeSessionId)
  })

  test('closing the active tab clears the unread badge on the tab it lands on', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()
    const [firstSession, secondSession] = wrapper.state('sessions')

    // A result lands in the first tab while the second is on screen.
    wrapper.instance().setSessionThinking(firstSession.id, true)
    wrapper.instance().setSessionThinking(firstSession.id, false)
    wrapper.update()
    expect(getTabs(wrapper)[0].hasUpdate).toBe(true)

    // Closing the second lands on the first. Clicking it again can't clear the badge
    // (it's already active), so landing on it has to.
    wrapper.instance().closeSession(secondSession.id)
    wrapper.update()
    expect(wrapper.state('activeSessionId')).toBe(firstSession.id)
    expect(getTabs(wrapper)[0].hasUpdate).toBe(false)
  })

  test('a new tab takes the lowest new thread number no open tab is using', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.instance().addSession()
    wrapper.update()
    expect(getTitles(wrapper)).toEqual([
      expect.stringContaining('New thread'),
      expect.stringContaining('New thread 2'),
      expect.stringContaining('New thread 3'),
    ])

    // Close 2 and 3, then add one: it fills the 2 slot rather than becoming 4.
    const sessions = wrapper.state('sessions')
    wrapper.instance().closeSession(sessions[2].id)
    wrapper.instance().closeSession(sessions[1].id)
    wrapper.instance().addSession()
    wrapper.update()

    expect(getTitles(wrapper)).toEqual([expect.stringContaining('New thread'), expect.stringContaining('New thread 2')])
  })

  test('a tab the backend named frees its new thread number', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    // Name "New thread 2", so the number it was holding is up for grabs again.
    wrapper.instance().setSessionTitle(wrapper.state('sessions')[1].id, 'Sales by region')
    wrapper.instance().addSession()
    wrapper.update()

    expect(getTitles(wrapper)).toEqual([
      expect.stringContaining('New thread'),
      expect.stringContaining('Sales by region'),
      expect.stringContaining('New thread 2'),
    ])
  })

  test('reports content changes for the tab on screen, so the header can offer Clear', () => {
    const onContentChange = jest.fn()
    const wrapper = setup({ enableSessions: true, onContentChange })

    wrapper.instance().addSession()
    wrapper.update()
    const [firstSession, secondSession] = wrapper.state('sessions')

    // The tab on screen is the new, empty one - filling the other one changes
    // nothing the header can act on.
    wrapper.instance().setSessionHasContent(firstSession.id, true)
    wrapper.update()
    expect(onContentChange).not.toHaveBeenCalledWith(true)

    wrapper.instance().setSessionHasContent(secondSession.id, true)
    wrapper.update()
    expect(onContentChange).toHaveBeenLastCalledWith(true)

    // Switching to a tab with nothing in it takes the action away again.
    wrapper.instance().setSessionHasContent(secondSession.id, false)
    wrapper.update()
    expect(onContentChange).toHaveBeenLastCalledWith(false)
  })

  test('the first tab_display_name names the tab, later ones are ignored', () => {
    const wrapper = setup({ enableSessions: true })
    const sessionId = wrapper.state('sessions')[0].id

    wrapper.instance().setSessionTitle(sessionId, 'Sales by region')
    expect(wrapper.state('sessions')[0].title).toBe('Sales by region')

    wrapper.instance().setSessionTitle(sessionId, 'Something else entirely')
    expect(wrapper.state('sessions')[0].title).toBe('Sales by region')
  })

  test('clearing a session gives the tab a new id and title, not just empty messages', () => {
    const wrapper = setup({ enableSessions: true })
    const sessionId = wrapper.state('sessions')[0].id

    wrapper.instance().setSessionTitle(sessionId, 'Sales by region')
    wrapper.instance().clearMessages()
    wrapper.update()

    const [session] = wrapper.state('sessions')
    // A kept id would carry on the same backend conversation (AutoQL-Session-ID)
    // the next time the user asked something in the "cleared" tab.
    expect(session.id).not.toBe(sessionId)
    expect(session.title).toBe('New thread')
    expect(wrapper.state('activeSessionId')).toBe(session.id)
    expect(getTabs(wrapper)).toHaveLength(1)
  })

  test('clearing one session leaves the others alone', () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()

    const [firstSession, secondSession] = wrapper.state('sessions')
    wrapper.instance().clearMessages()
    wrapper.update()

    const sessions = wrapper.state('sessions')
    expect(sessions).toHaveLength(2)
    expect(sessions[0].id).toBe(firstSession.id)
    expect(sessions[1].id).not.toBe(secondSession.id)
  })
})

describe('result badge', () => {
  // Two tabs, the second one on screen.
  const twoTabs = () => {
    const wrapper = setup({ enableSessions: true })
    wrapper.instance().addSession()
    wrapper.update()
    return wrapper
  }

  const reportThinking = (wrapper, index, isThinking) => {
    getThreads(wrapper).at(index).prop('onSessionThinkingChange')(isThinking)
    wrapper.update()
  }

  test('a query finishing in a background tab badges it', () => {
    const wrapper = twoTabs()
    reportThinking(wrapper, 0, true)
    expect(getTabs(wrapper)[0].hasUpdate).toBe(false)

    reportThinking(wrapper, 0, false)
    expect(getTabs(wrapper).map((tab) => tab.hasUpdate)).toEqual([true, false])
  })

  test('a tab is marked running while its query is out', () => {
    const wrapper = twoTabs()
    reportThinking(wrapper, 0, true)
    expect(getTabs(wrapper)[0].isRunning).toBe(true)

    reportThinking(wrapper, 0, false)
    expect(getTabs(wrapper)[0].isRunning).toBe(false)
  })

  test('a query finishing in the tab on screen does not', () => {
    const wrapper = twoTabs()
    reportThinking(wrapper, 1, true)
    reportThinking(wrapper, 1, false)

    expect(getTabs(wrapper)[1].hasUpdate).toBe(false)
  })

  test('opening the badged tab clears it', () => {
    const wrapper = twoTabs()
    reportThinking(wrapper, 0, true)
    reportThinking(wrapper, 0, false)

    getTabBar(wrapper).prop('onSelect')(getTabs(wrapper)[0].id)
    wrapper.update()

    expect(getTabs(wrapper)[0].hasUpdate).toBe(false)
  })

  test('a session tab reports when it starts and stops thinking', () => {
    const onSessionThinkingChange = jest.fn()
    const wrapper = setup({ isSessionTab: true, onSessionThinkingChange })

    wrapper.setState({ isQueryRunning: true })
    wrapper.setState({ isQueryRunning: false })

    expect(onSessionThinkingChange.mock.calls).toEqual([[true], [false]])
  })
})

// A thread scroll already underway keeps the wheel when it passes over a table, but
// only for one idle window after the user's last scroll of the thread itself.
describe('wheel handling over a nested table', () => {
  const setupWheel = ({ threadScrollTop = 500, tableScrollTop = 0 } = {}) => {
    const wrapper = setup()

    const container = document.createElement('div')
    Object.defineProperties(container, {
      scrollHeight: { value: 2000, configurable: true },
      clientHeight: { value: 400, configurable: true },
    })
    container.scrollTop = threadScrollTop

    const table = document.createElement('div')
    table.className = 'tabulator-tableholder'
    Object.defineProperties(table, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 300, configurable: true },
    })
    table.scrollTop = tableScrollTop
    container.appendChild(table)

    wrapper.instance().messengerScrollComponent = { getContainer: () => container }

    const wheel = (target, deltaY = 100, deltaX = 0) => {
      const event = { target, deltaY, deltaX, deltaMode: 0, preventDefault: jest.fn(), stopPropagation: jest.fn() }
      wrapper.instance().handleThreadWheel(event)
      return event
    }

    return { container, table, wheel }
  }

  test('leaves the table alone when the thread is at rest', () => {
    const { container, table, wheel } = setupWheel()

    const event = wheel(table)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(container.scrollTop).toBe(500)
  })

  test('keeps a thread scroll going when it passes over a table', () => {
    const { container, table, wheel } = setupWheel()

    wheel(container)
    const event = wheel(table)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(container.scrollTop).toBe(600)
  })

  // The bug this replaced: every stolen event used to extend the window, so a mouse
  // wheel - whose notches all report the same delta and keep arriving - held the
  // thread's claim open forever and the table could never be scrolled.
  test('hands the wheel back to the table rather than holding it open', () => {
    jest.useFakeTimers()
    try {
      const { container, table, wheel } = setupWheel()

      wheel(container)
      wheel(table)

      // Uniform mouse-wheel notches, arriving inside the window of each other but
      // past it from the thread's own last scroll. The old version measured from the
      // stolen events, so these kept the claim alive indefinitely.
      jest.advanceTimersByTime(200)
      wheel(table)
      jest.advanceTimersByTime(200)
      const event = wheel(table)

      expect(event.preventDefault).not.toHaveBeenCalled()
      // 600 from the first steal, 700 from the second - and nothing after.
      expect(container.scrollTop).toBe(700)
    } finally {
      jest.useRealTimers()
    }
  })

  // PerfectScrollbar reads a table that is still at scrollTop 0 as having nothing to
  // scroll, so it scrolled the thread on top of the browser scrolling the table. The
  // event has to be kept away from it while the table still has room.
  test('keeps the event away from the thread scrollbar while the table can scroll', () => {
    const { container, table, wheel } = setupWheel()

    const event = wheel(table)

    expect(event.stopPropagation).toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(container.scrollTop).toBe(500)
  })

  test('lets the event through once the table is at its bottom', () => {
    const { table, wheel } = setupWheel({ tableScrollTop: 700 })

    const event = wheel(table)

    expect(event.stopPropagation).not.toHaveBeenCalled()
  })

  test('lets a horizontal wheel through so the table can block back-navigation', () => {
    const { table, wheel } = setupWheel()

    const event = wheel(table, 10, -120)

    expect(event.stopPropagation).not.toHaveBeenCalled()
  })

  test('lets the table take over at the end of the thread', () => {
    const { container, table, wheel } = setupWheel({ threadScrollTop: 1600 })

    wheel(container)
    const event = wheel(table)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(container.scrollTop).toBe(1600)
  })
})

// Adding a custom column re-runs the query, and the answer on screen from then on is the
// one with the column in it. The message kept the response it was created with, so the
// first sweep truncated *that* one and the remount rebuilt the answer without the column
// - taking the pivot table the user had switched to with it.
describe('keeping the message response current when columns change', () => {
  const responseWith = (columns) => ({
    data: { reference_id: '1.1.210', data: { columns, rows: [[1]], query_id: 'q1' } },
  })

  const setupWithMessage = () => {
    const wrapper = setup()
    const instance = wrapper.instance()
    instance._isMounted = true
    instance.setState({ messages: [{ id: 'm1', response: responseWith(['a']) }] })
    return { wrapper, instance }
  }

  test('replaces the stored response', () => {
    const { wrapper, instance } = setupWithMessage()
    const withColumn = responseWith(['a', 'b'])

    instance.onMessageResponseUpdate('m1', withColumn)

    expect(wrapper.state('messages')[0].response).toBe(withColumn)
  })

  // A restore is the thing that exempts a message from the sweep. This is not one: the
  // answer that just gained a column is exactly what should be truncated next time.
  test('does not mark the message restored or clear its truncated state', () => {
    const { wrapper, instance } = setupWithMessage()
    const dataTruncated = { droppedRowCount: 500, wasDataLimited: false }
    instance.setState({ messages: [{ ...wrapper.state('messages')[0], dataTruncated }] })

    instance.onMessageResponseUpdate('m1', responseWith(['a', 'b']))

    const message = wrapper.state('messages')[0]
    expect(message.isDataRestored).toBeUndefined()
    expect(message.dataTruncated).toBe(dataTruncated)
  })

  test('ignores an unknown message, a missing response, and a response it already holds', () => {
    const { wrapper, instance } = setupWithMessage()
    const before = wrapper.state('messages')

    instance.onMessageResponseUpdate('nope', responseWith(['a', 'b']))
    instance.onMessageResponseUpdate('m1', undefined)
    instance.onMessageResponseUpdate('m1', before[0].response)

    expect(wrapper.state('messages')).toBe(before)
  })
})

// A background session tab ignores the host's props while it is hidden - so anything it
// has to react to (authentication, here) can't be read off prevProps on the way back:
// React has already assigned the skipped props by then.
describe('a hidden session tab', () => {
  const hiddenTab = () => setup({ isSessionTab: true, shouldRender: false, isActivePage: false })

  test('does not re-render for prop changes while hidden', () => {
    const wrapper = hiddenTab()
    const instance = wrapper.instance()

    expect(instance.shouldComponentUpdate({ ...instance.props, inputPlaceholder: 'x' }, instance.state)).toBe(false)
  })

  test('still re-renders for its own state while hidden', () => {
    const wrapper = hiddenTab()
    const instance = wrapper.instance()

    expect(instance.shouldComponentUpdate(instance.props, { ...instance.state, messages: [{ id: 'm1' }] })).toBe(true)
  })

  test('fetches subjects on reveal when authentication changed while it was hidden', () => {
    const wrapper = hiddenTab()
    const instance = wrapper.instance()
    instance.fetchAllSubjects = jest.fn()

    wrapper.setProps({ authentication: { token: 'other', apiKey: 'key', domain: 'domain' } })
    expect(instance.fetchAllSubjects).not.toHaveBeenCalled()

    wrapper.setProps({ shouldRender: true, isActivePage: true })
    expect(instance.fetchAllSubjects).toHaveBeenCalledTimes(1)
  })

  test('does not refetch on reveal when authentication did not change', () => {
    const wrapper = hiddenTab()
    const instance = wrapper.instance()
    instance.fetchAllSubjects = jest.fn()

    wrapper.setProps({ shouldRender: true, isActivePage: true })
    expect(instance.fetchAllSubjects).not.toHaveBeenCalled()
  })
})

describe('queryInputLeftContent', () => {
  const left = <span className='custom-left' />

  test('takes the head of the input in a standalone thread', () => {
    const wrapper = setup({ queryInputLeftContent: left })

    expect(wrapper.find(QueryInput).prop('leftContent')).toBe(left)
  })

  test('goes to the tab on screen only, with sessions on', () => {
    const wrapper = setup({ enableSessions: true, queryInputLeftContent: left })
    wrapper.instance().addSession()
    wrapper.update()

    const threads = getThreads(wrapper)
    const active = threads.filterWhere((t) => t.prop('isActivePage'))
    const background = threads.filterWhere((t) => !t.prop('isActivePage'))

    expect(active.prop('queryInputLeftContent')).toBe(left)
    expect(background.prop('queryInputLeftContent')).toBeNull()
  })
})

describe('session title', () => {
  beforeEach(() => fetchQueryTitle.mockReset())

  // A session tab as the host renders it: it only knows how to report a title up.
  const setupTab = (props = {}) => setup({ isSessionTab: true, querySessionId: 'session-1', ...props })

  test('the first query asks the title endpoint and reports the name', async () => {
    fetchQueryTitle.mockResolvedValue('Revenue by region last quarter')
    const onSessionTitleChange = jest.fn()
    const wrapper = setupTab({ onSessionTitleChange })

    wrapper.instance().onInputSubmit('total revenue by region last quarter', 'msg-1')
    await flushPromises()

    expect(fetchQueryTitle).toHaveBeenCalledWith({
      query: 'total revenue by region last quarter',
      authentication: requiredProps.authentication,
    })
    expect(onSessionTitleChange).toHaveBeenCalledWith('Revenue by region last quarter')

    wrapper.instance().onInputSubmit('and the quarter before', 'msg-2')
    await flushPromises()

    expect(fetchQueryTitle).toHaveBeenCalledTimes(1)
  })

  test('a failed title request lets the next query try again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    fetchQueryTitle.mockRejectedValueOnce(new Error('500')).mockResolvedValueOnce('Revenue by region')
    const onSessionTitleChange = jest.fn()
    const wrapper = setupTab({ onSessionTitleChange })

    wrapper.instance().onInputSubmit('total revenue by region', 'msg-1')
    await flushPromises()
    expect(onSessionTitleChange).not.toHaveBeenCalled()

    wrapper.instance().onInputSubmit('total revenue by region', 'msg-2')
    await flushPromises()

    expect(fetchQueryTitle).toHaveBeenCalledTimes(2)
    expect(onSessionTitleChange).toHaveBeenCalledWith('Revenue by region')
    console.error.mockRestore()
  })

  test('a thread outside of sessions never asks for a title, even given the callback', () => {
    const wrapper = setup({ onSessionTitleChange: jest.fn() })

    wrapper.instance().onInputSubmit('total revenue', 'msg-1')

    expect(fetchQueryTitle).not.toHaveBeenCalled()
  })

  test('a thread outside of sessions never asks for a title', () => {
    const wrapper = setup()

    wrapper.instance().onInputSubmit('total revenue', 'msg-1')

    expect(fetchQueryTitle).not.toHaveBeenCalled()
  })
})

// Automatic scrolls to a message must keep its top and its toolbars (which hang above the message box)
// in view, wherever the messenger sits on the page
describe('scrolling to a message', () => {
  const rect = (top, height) => ({ top, bottom: top + height, height })

  afterEach(() => document.getElementById('message-m1')?.remove())

  const setupScroll = ({ messageTop, messageHeight, toolbarTop }) => {
    const instance = setup().instance()
    // The scroll container sits 200px down the page and is scrolled 500px into its content
    const container = {
      scrollTop: 500,
      scrollHeight: 5000,
      clientHeight: 400,
      getBoundingClientRect: () => rect(200, 400),
    }
    instance.messengerScrollComponent = { getContainer: () => container, update: () => {} }
    instance.checkIfAtBottom = () => {}

    const message = document.createElement('div')
    message.id = 'message-m1'
    message.getBoundingClientRect = () => rect(messageTop, messageHeight)
    const toolbar = document.createElement('div')
    toolbar.className = 'chat-message-toolbar'
    toolbar.getBoundingClientRect = () => rect(toolbarTop, 40)
    message.appendChild(toolbar)
    document.body.appendChild(message)

    return { instance, container }
  }

  const withInstantFrames = (fn) => {
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => cb(performance.now() + 10000))
    try {
      fn()
    } finally {
      raf.mockRestore()
    }
  }

  test('scrollToMessageTop puts the toolbars, not the message box, just below the top of the view', () => {
    // Toolbars at 380 on screen = 500 + 380 - 200 = 680 into the content; 10px gap above them
    const { instance, container } = setupScroll({ messageTop: 450, messageHeight: 900, toolbarTop: 380 })
    withInstantFrames(() => instance.scrollToMessageTop('m1'))
    expect(container.scrollTop).toBe(670)
  })

  test('leaves room for toolbars that have not rendered yet', () => {
    // An unrendered toolbar measures at the message top, so 40px is reserved above the message instead
    const { instance, container } = setupScroll({ messageTop: 450, messageHeight: 900, toolbarTop: 450 })
    withInstantFrames(() => instance.scrollToMessageTop('m1'))
    expect(container.scrollTop).toBe(500 + 450 - 40 - 200 - 10)
  })

  test('scrollToMessageFit reveals the bottom only as far as the top stays in view', () => {
    // Top (with toolbar room) at 710 and bottom at 1105 in the content: fully showing the bottom needs
    // 705, but the top needs the scroll to stay at or below 700
    const { instance, container } = setupScroll({ messageTop: 450, messageHeight: 355, toolbarTop: 420 })
    instance.scrollToMessageFit('m1')
    expect(container.scrollTop).toBe(700)
  })
})

describe('onboarding', () => {
  const messages = [
    { id: 'q1', isResponse: false, content: 'first' },
    { id: 'r1', isResponse: true, response: { data: { data: {} } } },
    { id: 'q2', isResponse: false, content: 'second' },
    { id: 'r2', isResponse: true, response: { data: { data: {} } } },
    { id: 'e1', isResponse: true, type: 'error', content: 'Something went wrong' },
  ]
  const getHintFlags = (wrapper) =>
    wrapper.find(ChatMessage).map((message) => [message.prop('id'), message.prop('showInterpretationHint')])

  test('shows the interpretation hint on the latest answer only', () => {
    const wrapper = setup({ enableOnboarding: true })
    wrapper.setState({ messages })
    expect(getHintFlags(wrapper)).toEqual([
      ['q1', false],
      ['r1', false],
      ['q2', false],
      ['r2', true],
      ['e1', false],
    ])
  })

  test('offers no hint while the thread is off screen (a hidden session tab)', () => {
    const wrapper = setup({ enableOnboarding: true, shouldRender: false })
    wrapper.setState({ messages })
    expect(getHintFlags(wrapper).every(([, flag]) => flag === false)).toBe(true)
  })

  test('shows no hint and no New banner unless enabled', () => {
    const wrapper = setup()
    expect(wrapper.find(WhatsNew).exists()).toBe(false)
    expect(wrapper.find('.chat-content-empty-state-title').exists()).toBe(true)
    wrapper.setState({ messages })
    expect(getHintFlags(wrapper).every(([, flag]) => flag === false)).toBe(true)
  })

  test('when enabled, the New banner sits above the input and stays once there are messages', () => {
    const wrapper = setup({ enableOnboarding: true })
    expect(wrapper.find('.chat-content-empty-state-title').exists()).toBe(true)
    expect(wrapper.find('.chat-content-empty-state').find(WhatsNew).exists()).toBe(false)
    expect(wrapper.find(WhatsNew).exists()).toBe(true)

    wrapper.setState({ messages })
    expect(wrapper.find('.chat-content-empty-state').exists()).toBe(false)
    expect(wrapper.find(WhatsNew).exists()).toBe(true)
  })
})

describe('deleting a message removes its query from the session context', () => {
  beforeEach(() => removeQueryFromSessionContext.mockReset())
  afterEach(() => jest.useRealTimers())

  const thread = [
    { id: 'req-1', isResponse: false, queryMessageID: 'q-msg-1', content: 'top 5 most queried projects' },
    { id: 'res-1', isResponse: true, queryMessageID: 'q-msg-1', response: { data: { data: { query_id: 'q1' } } } },
    { id: 'res-2', isResponse: true, content: 'Hi there' },
  ]

  const setupTab = (props = {}) => {
    const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1', ...props })
    wrapper.setState({ messages: thread })
    return wrapper
  }

  test('sends the deleted answer’s query id with the session id', () => {
    removeQueryFromSessionContext.mockResolvedValue({})
    const wrapper = setupTab()

    wrapper.instance().deleteMessage('res-1')

    expect(removeQueryFromSessionContext).toHaveBeenCalledTimes(1)
    expect(removeQueryFromSessionContext).toHaveBeenCalledWith({
      ...requiredProps.authentication,
      queryId: 'q1',
      sessionId: 'session-1',
    })
    expect(wrapper.state('messages').map((m) => m.id)).toEqual(['res-2'])
  })

  test('makes no call for a message without a query id', () => {
    const wrapper = setupTab()
    wrapper.instance().deleteMessage('res-2')
    expect(removeQueryFromSessionContext).not.toHaveBeenCalled()
  })

  test('makes no call without a session, since there is no session history', () => {
    const wrapper = setup()
    wrapper.setState({ messages: thread })
    wrapper.instance().deleteMessage('res-1')
    expect(removeQueryFromSessionContext).not.toHaveBeenCalled()
  })

  describe('only the latest question can be deleted in a session', () => {
    const twoQuestions = [
      ...thread,
      { id: 'req-2', isResponse: false, queryMessageID: 'q-msg-2', content: 'total sales' },
      { id: 'res-3', isResponse: true, queryMessageID: 'q-msg-2', response: { data: { data: { query_id: 'q2' } } } },
    ]

    const getDeleteEnabled = (wrapper) =>
      Object.fromEntries(wrapper.find(ChatMessage).map((m) => [m.prop('id'), m.prop('enableMessageDelete')]))

    test('hides delete on earlier questions, keeps it on the latest and on non-question messages', () => {
      const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1' })
      wrapper.setState({ messages: twoQuestions })

      expect(getDeleteEnabled(wrapper)).toEqual({
        'req-1': false,
        'res-1': false,
        'res-2': true,
        'req-2': true,
        'res-3': true,
      })
    })

    test('ignores a delete of an earlier question', () => {
      const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1' })
      wrapper.setState({ messages: twoQuestions })

      wrapper.instance().deleteMessage('res-1')

      expect(removeQueryFromSessionContext).not.toHaveBeenCalled()
      expect(wrapper.state('messages')).toHaveLength(5)
    })

    test('after the latest is deleted, the one before it becomes deletable', () => {
      removeQueryFromSessionContext.mockResolvedValue({})
      const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1' })
      wrapper.setState({ messages: twoQuestions })

      wrapper.instance().deleteMessage('res-3')
      wrapper.update()

      expect(removeQueryFromSessionContext).toHaveBeenCalledWith(expect.objectContaining({ queryId: 'q2' }))
      expect(getDeleteEnabled(wrapper)).toEqual({ 'req-1': true, 'res-1': true, 'res-2': true })
    })

    test('without tabs every message can be deleted and no call is made', () => {
      const wrapper = setup()
      wrapper.setState({ messages: twoQuestions })

      expect(Object.values(getDeleteEnabled(wrapper)).every(Boolean)).toBe(true)

      wrapper.instance().deleteMessage('res-1')
      expect(removeQueryFromSessionContext).not.toHaveBeenCalled()
      expect(wrapper.state('messages').map((m) => m.id)).toEqual(['res-2', 'req-2', 'res-3'])
    })

    test('a newer question that never reached the history (an error) does not block deleting the last answered one', () => {
      const withFailedQuestion = [
        ...twoQuestions,
        { id: 'req-3', isResponse: false, queryMessageID: 'q-msg-3', content: 'bad query' },
        { id: 'res-4', isResponse: true, queryMessageID: 'q-msg-3', content: 'Something went wrong' },
      ]
      const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1' })
      wrapper.setState({ messages: withFailedQuestion })

      expect(getDeleteEnabled(wrapper)).toEqual({
        'req-1': false,
        'res-1': false,
        'res-2': true,
        'req-2': true,
        'res-3': true,
        'req-3': true,
        'res-4': true,
      })
    })

    test('enableMessageDelete={false} still hides it everywhere', () => {
      const wrapper = setup({ isSessionTab: true, querySessionId: 'session-1', enableMessageDelete: false })
      wrapper.setState({ messages: twoQuestions })

      expect(Object.values(getDeleteEnabled(wrapper)).some(Boolean)).toBe(false)
    })
  })

  test('the next question waits until the removal is recorded', async () => {
    let finishRemoval
    removeQueryFromSessionContext.mockReturnValue(new Promise((resolve) => (finishRemoval = resolve)))
    const wrapper = setupTab()

    wrapper.instance().deleteMessage('res-1')

    const onReady = jest.fn()
    wrapper.find(QueryInput).prop('waitBeforeQuery')().then(onReady)
    await flushPromises()
    expect(onReady).not.toHaveBeenCalled()

    finishRemoval({})
    await flushPromises()
    expect(onReady).toHaveBeenCalled()
  })

  test('a failed removal is not retried, fails silently and lets the next question go', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    removeQueryFromSessionContext.mockRejectedValue({ message: 'error' })
    const wrapper = setupTab()

    wrapper.instance().deleteMessage('res-1')
    const onReady = jest.fn()
    wrapper.find(QueryInput).prop('waitBeforeQuery')().then(onReady)
    await flushPromises()

    expect(removeQueryFromSessionContext).toHaveBeenCalledTimes(1)
    expect(onReady).toHaveBeenCalled()
    expect(wrapper.state('messages').map((m) => m.id)).toEqual(['res-2'])
    console.warn.mockRestore()
  })

  test('a removal that hangs holds the next question for 3 s at most', async () => {
    jest.useFakeTimers()
    removeQueryFromSessionContext.mockReturnValue(new Promise(() => {}))
    const wrapper = setupTab()

    wrapper.instance().deleteMessage('res-1')
    const onReady = jest.fn()
    wrapper.find(QueryInput).prop('waitBeforeQuery')().then(onReady)

    await jest.advanceTimersByTimeAsync(2900)
    expect(onReady).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(100)
    expect(onReady).toHaveBeenCalled()
  })
})

describe('Auto Analyze status lines', () => {
  const getStatus = (wrapper) => wrapper.find('[data-test="chat-content-thinking-text"]')

  test('shows the latest status line beside the dots while Auto Analyze runs', () => {
    const wrapper = setup()
    const instance = wrapper.instance()

    instance.setGeneratingSummary(true)
    wrapper.update()
    expect(wrapper.find('.chat-content-thinking-indicator').exists()).toBe(true)
    expect(getStatus(wrapper).exists()).toBe(false)

    instance.setSummaryStatus({ text: 'Reading the dataset…', phase: 'planning' })
    wrapper.update()
    expect(getStatus(wrapper).text()).toBe('Reading the dataset…')

    instance.setSummaryStatus({ text: 'Writing the summary…', phase: 'answering' })
    wrapper.update()
    expect(getStatus(wrapper).text()).toBe('Writing the summary…')
  })

  test("overlapping runs keep their own loading state and status lines", () => {
    const wrapper = setup()
    const instance = wrapper.instance()

    instance.setGeneratingSummary(true, 'first')
    instance.setGeneratingSummary(true, 'second')
    instance.setSummaryStatus({ text: 'Second run line' }, 'second')

    // The first run ending leaves the second one's dots and line alone.
    instance.setGeneratingSummary(false, 'first')
    wrapper.update()
    expect(instance.state.isGeneratingSummary).toBe(true)
    expect(getStatus(wrapper).text()).toBe('Second run line')

    // A line from the run that ended isn't shown.
    instance.setSummaryStatus({ text: 'First run late line' }, 'first')
    wrapper.update()
    expect(getStatus(wrapper).text()).toBe('Second run line')

    instance.setGeneratingSummary(false, 'second')
    wrapper.update()
    expect(instance.state.isGeneratingSummary).toBe(false)
    expect(getStatus(wrapper).exists()).toBe(false)
  })

  test('clears the line when the run ends, and ignores lines after it', () => {
    const wrapper = setup()
    const instance = wrapper.instance()

    instance.setGeneratingSummary(true)
    instance.setSummaryStatus({ text: 'Reading the dataset…' })
    instance.setGeneratingSummary(false)
    instance.setSummaryStatus({ text: 'Late line' })
    instance.setGeneratingSummary(true)
    wrapper.update()

    expect(getStatus(wrapper).exists()).toBe(false)
  })
})

// A saved query asked again: its question's message says what its settings are, and its answer starts out shown
// the way it was saved
describe('saved query settings', () => {
  const settings = [{ type: 'column', label: '+ Provider wallet' }]
  const viewState = { displayType: 'column' }

  test('the question’s message carries the saved settings', () => {
    const wrapper = setup()
    wrapper.instance().onInputSubmit('total sales', 'msg-1', { settings, viewState })
    const message = wrapper.state('messages').find((m) => m.id === 'msg-1' || m.queryMessageID === 'msg-1')
    expect(message.isResponse).toBe(false)
    expect(message.savedQuerySettings).toEqual(settings)
    expect(wrapper.find(ChatMessage).last().prop('savedQuerySettings')).toEqual(settings)
  })

  test('a plain question has none', () => {
    const wrapper = setup()
    wrapper.instance().onInputSubmit('total sales', 'msg-1')
    expect(wrapper.find(ChatMessage).last().prop('savedQuerySettings')).toBeUndefined()
  })

  test('the answer starts with the saved view', () => {
    const wrapper = setup()
    const response = { data: { data: { display_type: 'data', rows: [[1]], columns: [{ name: 'a' }] } } }
    wrapper.instance().onResponse(response, 'total sales', 'msg-1', { settings, viewState })
    const answer = wrapper.state('messages').find((m) => m.isResponse && m.response === response)
    expect(answer.viewState).toEqual(viewState)
  })

  test('animateInputTextAndSubmit hands the settings to the input', () => {
    const wrapper = setup()
    const animateInputTextAndSubmit = jest.fn()
    wrapper.instance().queryInputRef = { _isMounted: true, animateInputTextAndSubmit }
    const params = { query: 'q', requestParams: { orders: [] }, messageParams: { settings } }
    wrapper.instance().animateInputTextAndSubmit(params)
    expect(animateInputTextAndSubmit).toHaveBeenCalledWith(params)
  })
})

describe('saved queries menu', () => {
  test('the input shows it with showSavedQueries', () => {
    expect(setup().find(QueryInput).prop('showSavedQueries')).toBeFalsy()
    expect(setup({ showSavedQueries: true }).find(QueryInput).prop('showSavedQueries')).toBe(true)
  })

  test('openSavedQueries opens it in the input', () => {
    const wrapper = setup({ showSavedQueries: true })
    const openSavedQueries = jest.fn()
    wrapper.instance().queryInputRef = { _isMounted: true, openSavedQueries }
    wrapper.instance().openSavedQueries()
    expect(openSavedQueries).toHaveBeenCalledTimes(1)
  })

  test('with sessions, openSavedQueries opens it in the session on screen', () => {
    const wrapper = setup({ enableSessions: true, showSavedQueries: true })
    const openSavedQueries = jest.fn()
    jest.spyOn(wrapper.instance(), 'getActiveSessionRef').mockReturnValue({ openSavedQueries })
    wrapper.instance().openSavedQueries()
    expect(openSavedQueries).toHaveBeenCalledTimes(1)
  })

  test('askSavedQuery asks it in the input, or in the session on screen', () => {
    const share = { query: { query: 'q' } }
    const wrapper = setup({ showSavedQueries: true })
    const askSavedQuery = jest.fn()
    wrapper.instance().queryInputRef = { _isMounted: true, askSavedQuery }
    wrapper.instance().askSavedQuery(share)
    expect(askSavedQuery).toHaveBeenCalledWith(share)

    const host = setup({ enableSessions: true })
    const sessionAsk = jest.fn()
    jest.spyOn(host.instance(), 'getActiveSessionRef').mockReturnValue({ askSavedQuery: sessionAsk })
    host.instance().askSavedQuery(share)
    expect(sessionAsk).toHaveBeenCalledWith(share)
  })
})
