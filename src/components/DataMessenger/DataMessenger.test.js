import React from 'react'
import { shallow, mount } from 'enzyme'
import { findByTestAttr, checkProps } from '../../../test/testUtils'
import { DataMessenger } from './DataMessenger'
import { ChatContent } from '../ChatContent'
import responseTestCases from '../../../test/responseTestCases'

// Prevent react-tooltip from scheduling MutationObservers during tests
jest.mock('react-tooltip', () => ({ Tooltip: () => null, __esModule: true }))

const defaultProps = DataMessenger.defaultProps

const setup = (props = {}, state = null) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<DataMessenger {...setupProps} />).dive()
  if (state) {
    wrapper.setState(state)
  }
  return wrapper
}

describe('renders correctly', () => {
  test('renders correctly with only token prop', () => {
    const wrapper = shallow(<DataMessenger authentication={{ token: 'token' }} />)
    expect(wrapper.exists()).toBe(true)
  })
  test('renders correctly with default props', () => {
    const wrapper = setup()
    expect(wrapper.exists()).toBe(true)
  })
})
describe('props', () => {
  test('does not throw warning with expected props', () => {
    checkProps(DataMessenger, defaultProps)
  })

  // enableQuerySuggestions drives both the Quick Topics sample queries and the
  // chat's related-queries fallback. enableQuerySuggestionsOnError splits off the chat's half.
  describe('enableQuerySuggestionsOnError', () => {
    const suggestionPropsFor = (props) => {
      const instance = shallow(<DataMessenger {...defaultProps} {...props} />).instance()
      const chat = shallow(<div>{instance.renderDataMessengerContent()}</div>).find(ChatContent)
      return {
        chat: chat.prop('enableQuerySuggestions'),
        topics: chat.prop('enableTopicSampleQueries'),
      }
    }

    test('follows enableQuerySuggestions when not set', () => {
      expect(suggestionPropsFor({ enableQuerySuggestions: true })).toEqual({ chat: true, topics: true })
      expect(suggestionPropsFor({ enableQuerySuggestions: false })).toEqual({ chat: false, topics: false })
    })

    test('false turns off the chat fallback and keeps the Quick Topics sample queries', () => {
      expect(suggestionPropsFor({ enableQuerySuggestions: true, enableQuerySuggestionsOnError: false })).toEqual({
        chat: false,
        topics: true,
      })
    })

    test('true turns on the chat fallback without the Quick Topics sample queries', () => {
      expect(suggestionPropsFor({ enableQuerySuggestions: false, enableQuerySuggestionsOnError: true })).toEqual({
        chat: true,
        topics: false,
      })
    })
  })
  describe('onboarding', () => {
    const chatFor = (props = {}) => {
      const instance = shallow(<DataMessenger {...defaultProps} {...props} />).instance()
      return shallow(<div>{instance.renderDataMessengerContent()}</div>).find(ChatContent)
    }

    test('is off without session tabs, and the intro keeps its default subtitle', () => {
      const chat = chatFor({ enableSessions: false })
      expect(chat.prop('enableOnboarding')).toBe(false)
      expect(chat.prop('emptyStateSubtitle')).toBeUndefined()
    })

    test('is on with session tabs, with the follow-up intro', () => {
      const chat = chatFor({ enableSessions: true })
      expect(chat.prop('enableOnboarding')).toBe(true)
      expect(shallow(<div>{chat.prop('emptyStateSubtitle')}</div>).text()).toContain('Follow up')
    })

    test('a consumer’s own subtitle still wins', () => {
      expect(chatFor({ enableSessions: true, emptyStateSubtitle: 'Ask away' }).prop('emptyStateSubtitle')).toBe(
        'Ask away',
      )
    })
  })
  describe('Data Explorer page (removed)', () => {
    const instanceFor = (props = {}) => shallow(<DataMessenger {...defaultProps} {...props} />).instance()

    test('enableDataExplorerTab no longer adds a header button, and warns', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      const instance = instanceFor({ enableDataExplorerTab: true, enableNotificationsTab: true })
      const nav = shallow(<div>{instance.renderHeaderNav()}</div>)

      expect(nav.find('.react-autoql-data-explorer').exists()).toBe(false)
      expect(warn.mock.calls.some(([message]) => message.includes('enableDataExplorerTab is deprecated'))).toBe(true)
      warn.mockRestore()
    })

    test('a defaultTab of data-explorer opens the chat', () => {
      expect(instanceFor({ defaultTab: 'data-explorer' }).state.activePage).toBe('data-messenger')
    })

    test('openDataExplorer is kept for host apps but does nothing except warn', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      const instance = instanceFor({ defaultTab: 'notifications' })

      instance.openDataExplorer('wallets')

      expect(instance.state.activePage).toBe('notifications')
      expect(warn.mock.calls.some(([message]) => message.includes('openDataExplorer is deprecated'))).toBe(true)
      warn.mockRestore()
    })
  })
  describe('showMask', () => {
    test('showMask false does not show mask on drawer open', () => {
      const html = mount(<DataMessenger showMask={false} />)
      const mask = html.find('.drawer-mask')
      expect(mask.exists()).toBe(false)
    })
  })
  describe('placement', () => {
    test('renders correctly with left placement', () => {
      const wrapper = setup({ placement: 'left' })
      expect(wrapper.exists()).toBe(true)
    })
    test('renders correctly with top placement', () => {
      const wrapper = setup({ placement: 'top' })
      expect(wrapper.exists()).toBe(true)
    })
    test('renders correctly with bottom placement', () => {
      const wrapper = setup({ placement: 'bottom' })
      expect(wrapper.exists()).toBe(true)
    })
  })
  describe('width', () => {
    test('100vw width if placement is top', () => {
      const wrapper = setup({ placement: 'top', width: '200px' })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.width).toBe('100vw')
    })
    test('100vw width if placement is bottom', () => {
      const wrapper = setup({ placement: 'bottom', width: 600 })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.width).toBe('100vw')
    })
    test('width is applied if placement is right', () => {
      const wrapper = setup({ placement: 'right', width: '500px' })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.width).toBe('500px')
    })
    test('width is applied if placement is left', () => {
      const wrapper = setup({ placement: 'left', width: 300 })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.width).toBe(300)
    })
  })
  describe('height', () => {
    test('100vh height if placement is left', () => {
      const wrapper = setup({ placement: 'left', height: '200px' })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.height).toBe('100vh')
    })
    test('100vh height if placement is right', () => {
      const wrapper = setup({ placement: 'right', height: 600 })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.height).toBe('100vh')
    })
    test('height is applied if placement is top', () => {
      const wrapper = setup({ placement: 'top', height: '500px' })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.height).toBe('500px')
    })
    test('height is applied if placement is bottom', () => {
      const wrapper = setup({ placement: 'bottom', height: 300 })
      const drawerProps = wrapper.find('.react-autoql-drawer').props()
      expect(drawerProps.height).toBe(300)
    })
  })
})

describe('Suggestion query response flow', () => {
  let messengerComponent
  let chatContent
  let dmInstance
  let chatContentInstance
  let suggestionMessageOriginal

  // Stub network calls that may run on mount to avoid async errors
  const originalFetch = globalThis.fetch
  beforeAll(() => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    messengerComponent = mount(<DataMessenger />)
    chatContent = findByTestAttr(messengerComponent, 'data-messenger-chat-content')
    dmInstance = messengerComponent.instance()
    chatContentInstance = chatContent.instance()
    jest.spyOn(chatContentInstance, 'addRequestMessage')
  })

  afterAll(() => {
    try {
      if (messengerComponent && typeof messengerComponent.unmount === 'function') {
        messengerComponent.unmount()
      }
    } catch (e) {
      // swallow unmount errors in CI environment
    }
    jest.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  describe('handle click', () => {
    test('drawer renders closed by default', () => {
      expect(dmInstance.isOpen()).toBe(false)
    })
    test('drawer opens on handle click', () => {
      const handle = findByTestAttr(messengerComponent, 'data-messenger-handle')
      handle.simulate('click')
      expect(dmInstance.isOpen()).toBe(true)
    })
  })
  describe('add suggestion message', () => {
    test('suggestion message renders correctly', () => {
      chatContentInstance.addResponseMessage({
        response: responseTestCases[5],
        query: 'test query',
      })

      messengerComponent.update()
      suggestionMessageOriginal = findByTestAttr(messengerComponent, 'suggestion-message-container')

      expect(suggestionMessageOriginal.length).toBe(1)
    })
    describe('"None of these" click', () => {
      var noneOfTheseButton

      test('"None of these" button renders correctly', () => {
        noneOfTheseButton = findByTestAttr(messengerComponent, 'suggestion-list-button').findWhere((node) => {
          return node.name() && node.type() === 'button' && node.text() === 'None of these'
        })
        expect(noneOfTheseButton.length).toBe(1)
      })
      test('"None of these" click called addRequestMessage', async () => {
        noneOfTheseButton.simulate('click')
        expect(chatContentInstance.addRequestMessage).toHaveBeenCalledTimes(1)
      })
      test('"None of these" click added request message', () => {
        const lastChatMessage = messengerComponent.find('ChatMessage').last()
        const lastChatMessageProps = lastChatMessage.instance().props
        expect(lastChatMessageProps.isResponse).toBe(false)
        expect(lastChatMessageProps.content).toBe('None of these')
      })
      test('"None of these" click did not change original QueryOutput content', () => {
        messengerComponent.update()
        const suggestionMessage = findByTestAttr(messengerComponent, 'suggestion-message-container')
        expect(suggestionMessage.text()).toBe(suggestionMessageOriginal.text())
        messengerComponent.unmount()
      })
    })
  })
})

describe('"None of these" message group deletion', () => {
  let messengerComponent
  let chatContentInstance

  const originalFetch = globalThis.fetch
  beforeEach(() => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    jest.useFakeTimers()
    messengerComponent = mount(<DataMessenger />)
    const chatContent = findByTestAttr(messengerComponent, 'data-messenger-chat-content')
    chatContentInstance = chatContent.instance()
  })

  afterEach(() => {
    try {
      if (messengerComponent && typeof messengerComponent.unmount === 'function') {
        messengerComponent.unmount()
      }
    } catch (e) {
      // swallow unmount errors in CI environment
    }
    jest.useRealTimers()
    globalThis.fetch = originalFetch
  })

  test('"None of these" request and feedback response share the suggestion message queryMessageID', () => {
    chatContentInstance.addResponseMessage({
      response: responseTestCases[5],
      query: 'test query',
      queryMessageID: 'thread-1',
    })

    chatContentInstance.onNoneOfTheseClick('thread-1')
    jest.advanceTimersByTime(1000)

    const messages = chatContentInstance.state.messages
    const suggestionMessage = messages.find((m) => m.queryMessageID === 'thread-1' && m.response)
    const noneOfTheseRequest = messages.find((m) => m.content === 'None of these')
    const feedbackResponse = messages.find((m) => m.isResponse && !m.response && m.queryMessageID === 'thread-1')

    expect(suggestionMessage).toBeDefined()
    expect(noneOfTheseRequest?.queryMessageID).toBe('thread-1')
    expect(feedbackResponse).toBeDefined()
  })

  test('deleting the suggestion message cascades to remove the "None of these" request and feedback response', () => {
    chatContentInstance.addResponseMessage({
      response: responseTestCases[5],
      query: 'test query',
      queryMessageID: 'thread-2',
    })

    chatContentInstance.onNoneOfTheseClick('thread-2')
    jest.advanceTimersByTime(1000)

    const messagesBefore = chatContentInstance.state.messages
    const suggestionMessage = messagesBefore.find((m) => m.queryMessageID === 'thread-2' && m.response)
    expect(messagesBefore.filter((m) => m.queryMessageID === 'thread-2').length).toBe(3)

    chatContentInstance.deleteMessage(suggestionMessage.id)

    const messagesAfter = chatContentInstance.state.messages
    expect(messagesAfter.filter((m) => m.queryMessageID === 'thread-2').length).toBe(0)
  })
})

describe('performResizeDrawer clamps to the document max', () => {
  const cases = [
    { placement: 'top', dimension: 'height', page: { pageX: 0, pageY: 100000 } },
    { placement: 'bottom', dimension: 'height', page: { pageX: 0, pageY: -100000 } },
    { placement: 'right', dimension: 'width', page: { pageX: -100000, pageY: 0 } },
    { placement: 'left', dimension: 'width', page: { pageX: 100000, pageY: 0 } },
  ]

  cases.forEach(({ placement, dimension, page }) => {
    test(`${placement} placement does not exceed max${dimension === 'height' ? 'Height' : 'Width'}`, () => {
      const wrapper = shallow(<DataMessenger {...defaultProps} placement={placement} />)
      const instance = wrapper.instance()
      const max = instance.getMaxWidthAndHeightFromDocument()[dimension === 'height' ? 'maxHeight' : 'maxWidth']

      wrapper.setState({
        startingResizePosition: { x: 0, y: 0, width: 500, height: 500 },
      })

      instance.performResizeDrawer(page.pageX, page.pageY)

      expect(wrapper.state(dimension)).toBe(max)
      wrapper.unmount()
    })
  })
})

describe('agent tab', () => {
  // shallow() (no dive) gives the DataMessenger instance; dive() renders its
  // ErrorBoundary's output, which is where the markup lives.
  const setupAgent = (props = {}) => shallow(<DataMessenger {...defaultProps} {...props} />)

  test('is absent by default', () => {
    expect(findByTestAttr(setupAgent().dive(), 'data-messenger-agent-tab').exists()).toBe(false)
  })

  test('renders in the tab rail when enableAgentTab is set', () => {
    expect(findByTestAttr(setupAgent({ enableAgentTab: true }).dive(), 'data-messenger-agent-tab').exists()).toBe(true)
  })

  test('switches the active page when clicked', () => {
    const wrapper = setupAgent({ enableAgentTab: true })
    findByTestAttr(wrapper.dive(), 'data-messenger-agent-tab').props().onClick()
    expect(wrapper.instance().state.activePage).toBe('agent')
  })

  test('shows the agent title once the page is active', () => {
    const wrapper = setupAgent({ enableAgentTab: true })
    wrapper.instance().setState({ activePage: 'agent' })
    expect(wrapper.dive().find('.header-title').text()).toBe('Data Agent')
  })

  test('renders the agent page only when the tab is enabled', () => {
    expect(setupAgent().instance().renderAgentContent()).toBeNull()
    expect(setupAgent({ enableAgentTab: true }).instance().renderAgentContent()).not.toBeNull()
  })

  // A thread is a live backend session, so "cleared" has to mean new threads -
  // otherwise the next message resumes the session the user just cleared.
  test('clearMessages remounts the agent when it is the page on screen', () => {
    const wrapper = setupAgent({ enableAgentTab: true })
    wrapper.instance().setState({ activePage: 'agent' })

    const before = wrapper.instance().state.agentMessengerId
    wrapper.instance().clearMessages()

    expect(wrapper.instance().state.agentMessengerId).not.toBe(before)
  })

  // Whichever page is showing: a thread from the old project would otherwise
  // resume its session id against the new project's credentials.
  test('a project change remounts the agent', () => {
    const wrapper = setupAgent({ enableAgentTab: true, selectedProjectId: 'project-a' })

    const before = wrapper.instance().state.agentMessengerId
    wrapper.setProps({ selectedProjectId: 'project-b' })

    expect(wrapper.instance().state.agentMessengerId).not.toBe(before)
  })
})

describe('project select', () => {
  const projectProps = {
    autoQLConfig: { enableProjectSelect: true },
    projectSelectList: [
      { projectId: 'project-a', displayName: 'Project A' },
      { projectId: 'project-b', displayName: 'Project B' },
    ],
    selectedProjectId: 'project-a',
  }
  const setupProjects = (props = {}) => shallow(<DataMessenger {...defaultProps} {...projectProps} {...props} />)

  test('keeps the page title instead of replacing it', () => {
    const wrapper = setupProjects({ title: 'Data Messenger' })
    expect(wrapper.dive().find('.header-title').text()).toBe('Data Messenger')
  })

  test('renders the selector in the right-hand header controls', () => {
    const right = setupProjects().dive().find('.react-autoql-header-right-container')
    expect(right.find('ProjectSelect').exists()).toBe(true)
  })

  test('is absent when project select is not enabled', () => {
    const wrapper = setupProjects({ autoQLConfig: {} })
    expect(wrapper.dive().find('ProjectSelect').exists()).toBe(false)
  })

  test('is absent with no projects', () => {
    const wrapper = setupProjects({ projectSelectList: [] })
    expect(wrapper.dive().find('ProjectSelect').exists()).toBe(false)
  })

  test('clears messages and reports the new project id on change', () => {
    const onProjectSelectChange = jest.fn()
    const wrapper = setupProjects({ onProjectSelectChange })
    const clearMessages = jest.spyOn(wrapper.instance(), 'clearMessages')

    wrapper.dive().find('ProjectSelect').props().onChange('project-b')

    expect(clearMessages).toHaveBeenCalled()
    expect(onProjectSelectChange).toHaveBeenCalledWith('project-b')
  })
})

describe('restore handle while maximized', () => {
  // A 1000x800 drawer at the origin, so each placement's outer edge is easy to aim at.
  const rect = { left: 0, top: 0, right: 1000, bottom: 800 }

  const setupMaximized = (placement) => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement={placement} />)
    const instance = wrapper.instance()
    instance.messengerDrawerRef = { getBoundingClientRect: () => rect }
    wrapper.setState({ isVisible: true, isSizeMaximum: true })
    return { wrapper, instance }
  }

  // The outer quarter of the drawer: 250px of its 1000px width, or 200px of its 800px height
  const cases = [
    { placement: 'right', near: { clientX: 250, clientY: 400 }, far: { clientX: 251, clientY: 400 } },
    { placement: 'left', near: { clientX: 750, clientY: 400 }, far: { clientX: 749, clientY: 400 } },
    { placement: 'top', near: { clientX: 500, clientY: 600 }, far: { clientX: 500, clientY: 599 } },
    { placement: 'bottom', near: { clientX: 500, clientY: 200 }, far: { clientX: 500, clientY: 201 } },
  ]

  cases.forEach(({ placement, near, far }) => {
    test(`${placement} placement shows it within the outer quarter of the drawer`, () => {
      const { wrapper, instance } = setupMaximized(placement)

      instance.onDrawerMouseMove(far)
      expect(wrapper.state('isNearRestoreEdge')).toBe(false)

      instance.onDrawerMouseMove(near)
      expect(wrapper.state('isNearRestoreEdge')).toBe(true)

      instance.onDrawerMouseLeave()
      expect(wrapper.state('isNearRestoreEdge')).toBe(false)
      wrapper.unmount()
    })
  })

  test('stays shown while the pointer is on the pill, even past the reveal distance', () => {
    const { wrapper, instance } = setupMaximized('right')
    const pill = {}
    instance.restoreHandleRef = { contains: (target) => target === pill }

    instance.onDrawerMouseMove({ clientX: 260, clientY: 400, target: pill })
    expect(wrapper.state('isNearRestoreEdge')).toBe(true)

    instance.onDrawerMouseMove({ clientX: 260, clientY: 400, target: {} })
    expect(wrapper.state('isNearRestoreEdge')).toBe(false)
    wrapper.unmount()
  })

  test('a narrow drawer still shows it within 30px of the outer edge', () => {
    const { wrapper, instance } = setupMaximized('right')
    instance.messengerDrawerRef = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 80, bottom: 800 }) }

    instance.onDrawerMouseMove({ clientX: 31, clientY: 400 })
    expect(wrapper.state('isNearRestoreEdge')).toBe(false)

    instance.onDrawerMouseMove({ clientX: 30, clientY: 400 })
    expect(wrapper.state('isNearRestoreEdge')).toBe(true)
    wrapper.unmount()
  })

  test('reads the drawer rect once per mouse move', () => {
    const { wrapper, instance } = setupMaximized('right')
    const getBoundingClientRect = jest.fn(() => rect)
    instance.messengerDrawerRef = { getBoundingClientRect }

    instance.onDrawerMouseMove({ clientX: 100, clientY: 400 })

    expect(getBoundingClientRect).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  test('is not tracked or rendered when the drawer is not maximized', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    instance.messengerDrawerRef = { getBoundingClientRect: () => rect }
    wrapper.setState({ isVisible: true })

    instance.onDrawerMouseMove({ clientX: 10, clientY: 400 })

    expect(wrapper.state('isNearRestoreEdge')).toBe(false)
    expect(instance.renderRestoreHandle()).toBeNull()
    wrapper.unmount()
  })

  test('clicking it exits full screen', () => {
    const { wrapper, instance } = setupMaximized('right')

    instance.onDrawerMouseMove({ clientX: 10, clientY: 400 })
    const handle = shallow(<div>{instance.renderRestoreHandle()}</div>).find('button')
    expect(handle.hasClass('visible')).toBe(true)

    handle.simulate('click')

    expect(wrapper.state('isSizeMaximum')).toBe(false)
    expect(wrapper.state('isNearRestoreEdge')).toBe(false)
    wrapper.unmount()
  })
})

describe('dragging the maximize and restore pills', () => {
  beforeEach(() => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback()
      return 1
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const maxWidth = Math.max(document.documentElement.clientWidth, window.innerWidth || 0)

  test('dragging the maximize pill resizes the drawer instead of maximizing it', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true })
    const pill = shallow(<div>{instance.renderMaximizeHandle()}</div>).find('button')

    pill.simulate('mousedown', { pageX: 500, pageY: 400, button: 0 })
    instance.onPillPointerMove({ pageX: 400, pageY: 400, buttons: 1 })
    instance.stopResizingDrawer()
    pill.simulate('click')

    expect(wrapper.state('width')).toBe(600)
    expect(wrapper.state('isSizeMaximum')).toBe(false)
    wrapper.unmount()
  })

  test('a press that moves only a few px is still a click', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true })
    const pill = shallow(<div>{instance.renderMaximizeHandle()}</div>).find('button')

    pill.simulate('mousedown', { pageX: 500, pageY: 400, button: 0 })
    instance.onPillPointerMove({ pageX: 498, pageY: 401, buttons: 1 })
    instance.stopTrackingPillPointer()
    pill.simulate('click')

    expect(wrapper.state('isResizing')).toBe(false)
    expect(wrapper.state('isSizeMaximum')).toBe(true)
    wrapper.unmount()
  })

  test('dragging the restore pill inward shrinks the maximized drawer', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true, isSizeMaximum: true, width: maxWidth })
    const pill = shallow(<div>{instance.renderRestoreHandle()}</div>).find('button')

    pill.simulate('mousedown', { pageX: 10, pageY: 400, button: 0 })
    instance.onPillPointerMove({ pageX: 210, pageY: 400, buttons: 1 })
    instance.stopResizingDrawer()

    expect(wrapper.state('width')).toBe(maxWidth - 200)
    expect(wrapper.state('isSizeMaximum')).toBe(false)
    wrapper.unmount()
  })

  test('a right-button drag on the pill does not resize the drawer', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true })
    const pill = shallow(<div>{instance.renderMaximizeHandle()}</div>).find('button')

    pill.simulate('mousedown', { pageX: 500, pageY: 400, button: 2 })
    instance.onPillPointerMove({ pageX: 400, pageY: 400, buttons: 2 })

    expect(wrapper.state('isResizing')).toBe(false)
    expect(wrapper.state('width')).toBe(500)
    wrapper.unmount()
  })

  test('a right-button press on the edge does not start a resize', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true })
    const edge = shallow(<div>{instance.renderResizeHandle()}</div>).find('.react-autoql-drawer-resize-handle')

    edge.simulate('mousedown', { pageX: 500, pageY: 400, button: 2 })
    expect(wrapper.state('isResizing')).toBe(false)

    edge.simulate('mousedown', { pageX: 500, pageY: 400, button: 0 })
    expect(wrapper.state('isResizing')).toBe(true)
    instance.stopResizingDrawer()
    wrapper.unmount()
  })

  test('a drag that ends off the pill does not swallow the next click', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} placement='right' width={500} />)
    const instance = wrapper.instance()
    wrapper.setState({ isVisible: true })

    // Dragged, but the click never landed on the pill (it moved or unmounted)
    instance.onPillMouseDown({ pageX: 500, pageY: 400, button: 0 })
    instance.onPillPointerMove({ pageX: 400, pageY: 400, buttons: 1 })
    instance.stopResizingDrawer()

    const pill = shallow(<div>{instance.renderMaximizeHandle()}</div>).find('button')
    pill.simulate('mousedown', { pageX: 600, pageY: 400, button: 0 })
    instance.stopTrackingPillPointer()
    pill.simulate('click')

    expect(wrapper.state('isSizeMaximum')).toBe(true)
    wrapper.unmount()
  })
})

describe('dragging the handle', () => {
  // A 50px handle resting at (950, 72) in jsdom's 1024x768 window, 24px in from the
  // right edge
  const makeHandleEl = () => {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => {
      const [x, y] = (el.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
      return { left: 950 + x, right: 1000 + x, top: 72 + y, bottom: 122 + y }
    }
    return el
  }

  const setupHandle = (props = {}) => {
    const wrapper = shallow(<DataMessenger {...defaultProps} {...props} />)
    const instance = wrapper.instance()
    const getHandle = () => shallow(<div>{instance.getHandleProp()}</div>).find('.drawer-handle')
    return { wrapper, instance, getHandle }
  }

  const drag = (instance, handle, el, from, to) => {
    handle.simulate('pointerdown', { button: 0, clientX: from.x, clientY: from.y, currentTarget: el })
    instance.onHandlePointerMove({ clientX: to.x, clientY: to.y })
    instance.stopDraggingHandle()
  }

  const press = { x: 975, y: 97 }

  const sides = [
    { side: 'right', to: { x: 900, y: 297 }, along: 272, translate: { x: 0, y: 200 } },
    // 24px in from the left, like it rests 24px in from the right
    { side: 'left', to: { x: 50, y: 297 }, along: 272, translate: { x: -926, y: 200 } },
    { side: 'top', to: { x: 500, y: 20 }, along: 475, translate: { x: -475, y: -48 } },
    { side: 'bottom', to: { x: 500, y: 740 }, along: 475, translate: { x: -475, y: 622 } },
  ]

  sides.forEach(({ side, to, along, translate }) => {
    test(`snaps to the ${side} side when let go nearest it`, () => {
      const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
      const el = makeHandleEl()

      drag(instance, getHandle(), el, press, to)

      expect(wrapper.state('handlePosition')).toEqual({ side, along })
      expect(wrapper.state('handleTranslate')).toEqual(translate)
      expect(el.style.translate).toBe(`${translate.x}px ${translate.y}px`)
      expect(getHandle().prop('style').translate).toBe(`${translate.x}px ${translate.y}px`)
      wrapper.unmount()
    })
  })

  test('stays inside the window', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
    const el = makeHandleEl()

    // Dragged off the left of the window, it stops 8px in from the edge...
    getHandle().simulate('pointerdown', { button: 0, clientX: 975, clientY: 97, currentTarget: el })
    instance.onHandlePointerMove({ clientX: -5000, clientY: 400 })
    expect(el.style.translate).toBe('-942px 303px')

    // ...and lands 24px in from it
    instance.stopDraggingHandle()
    expect(wrapper.state('handlePosition')).toEqual({ side: 'left', along: 375 })
    expect(wrapper.state('handleTranslate')).toEqual({ x: -926, y: 303 })
    wrapper.unmount()
  })

  test('is pulled back into a window that shrinks, and goes back when it grows', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
    const el = makeHandleEl()
    instance.getHandleElement = () => el
    const originalHeight = window.innerHeight

    try {
      drag(instance, getHandle(), el, press, { x: 975, y: 600 })
      expect(wrapper.state('handleTranslate')).toEqual({ x: 0, y: 503 })

      window.innerHeight = 400
      instance.placeHandle()
      // 400 - 8px margin - 50px handle = a top of 342
      expect(wrapper.state('handleTranslate')).toEqual({ x: 0, y: 270 })

      el.style.translate = '0px 270px'
      window.innerHeight = originalHeight
      instance.placeHandle()
      expect(wrapper.state('handleTranslate')).toEqual({ x: 0, y: 503 })
    } finally {
      window.innerHeight = originalHeight
    }
    wrapper.unmount()
  })

  test('bounces a few px into the side it snaps to', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
    const el = makeHandleEl()
    el.animate = jest.fn()

    drag(instance, getHandle(), el, press, { x: 50, y: 297 })

    const keyframes = el.animate.mock.calls[0][0].map((frame) => frame.translate)
    expect(keyframes).toEqual(['-925px 200px', '-932px 200px', '-926px 200px'])
    wrapper.unmount()
  })

  test('just snaps, without the bounce, when reduced motion is on', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
    const el = makeHandleEl()
    el.animate = jest.fn()
    window.matchMedia = jest.fn(() => ({ matches: true }))

    try {
      drag(instance, getHandle(), el, press, { x: 50, y: 297 })
      expect(el.animate).not.toHaveBeenCalled()
      expect(el.style.translate).toBe('-926px 200px')
    } finally {
      delete window.matchMedia
    }
    wrapper.unmount()
  })

  test('is back at its default spot in a new Data Messenger, and when the placement changes', () => {
    const first = setupHandle({ placement: 'right' })
    drag(first.instance, first.getHandle(), makeHandleEl(), press, { x: 50, y: 297 })
    expect(first.wrapper.state('handleTranslate')).toEqual({ x: -926, y: 200 })

    first.wrapper.setProps({ placement: 'left' })
    expect(first.wrapper.state('handleTranslate')).toBeUndefined()
    expect(first.getHandle().prop('style')?.translate).toBeUndefined()
    first.wrapper.unmount()

    const second = setupHandle({ placement: 'right' })
    expect(second.wrapper.state('handleTranslate')).toBeUndefined()
    second.wrapper.unmount()
  })

  test('the click that ends a drag does not open the drawer, and the next click does', () => {
    const { wrapper, instance, getHandle } = setupHandle()

    drag(instance, getHandle(), makeHandleEl(), press, { x: 975, y: 197 })
    const afterDrag = { stopPropagation: jest.fn(), preventDefault: jest.fn() }
    getHandle().simulate('clickCapture', afterDrag)
    expect(afterDrag.stopPropagation).toHaveBeenCalled()

    const nextClick = { stopPropagation: jest.fn(), preventDefault: jest.fn() }
    getHandle().simulate('clickCapture', nextClick)
    expect(nextClick.stopPropagation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  test('a press that moves less than the threshold is still a click', () => {
    const { wrapper, instance, getHandle } = setupHandle()

    drag(instance, getHandle(), makeHandleEl(), press, { x: 978, y: 100 })
    const click = { stopPropagation: jest.fn(), preventDefault: jest.fn() }
    getHandle().simulate('clickCapture', click)

    expect(click.stopPropagation).not.toHaveBeenCalled()
    expect(wrapper.state('handleTranslate')).toBeUndefined()
    wrapper.unmount()
  })

  test('a drag that ends off the handle does not swallow the next click', () => {
    const { wrapper, instance, getHandle } = setupHandle()

    // Released somewhere else, so no click landed on the handle
    drag(instance, getHandle(), makeHandleEl(), press, { x: 975, y: 197 })

    getHandle().simulate('pointerdown', { button: 0, clientX: 975, clientY: 297, currentTarget: makeHandleEl() })
    instance.stopDraggingHandle()
    const click = { stopPropagation: jest.fn(), preventDefault: jest.fn() }
    getHandle().simulate('clickCapture', click)

    expect(click.stopPropagation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  test('cannot be dragged when enableHandleDrag is off', () => {
    const { wrapper, getHandle } = setupHandle({ enableHandleDrag: false })
    expect(getHandle().prop('onPointerDown')).toBeUndefined()
    expect(getHandle().hasClass('draggable')).toBe(false)
    wrapper.unmount()
  })
})

describe('dragging the mounted handle', () => {
  const originalFetch = globalThis.fetch
  beforeAll(() => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
  })
  afterAll(() => {
    globalThis.fetch = originalFetch
  })

  // The capture-phase stop has to beat rc-drawer's own onClick on the same element
  test('the click that ends a drag does not toggle the drawer', () => {
    const wrapper = mount(<DataMessenger />)
    const instance = wrapper.instance()
    const handle = () => findByTestAttr(wrapper, 'data-messenger-handle').hostNodes()

    handle().simulate('pointerdown', { button: 0, clientX: 975, clientY: 97 })
    document.dispatchEvent(new MouseEvent('pointermove', { clientX: 975, clientY: 197 }))
    document.dispatchEvent(new MouseEvent('pointerup', { clientX: 975, clientY: 197 }))
    handle().simulate('click')
    expect(instance.isOpen()).toBe(false)

    handle().simulate('click')
    expect(instance.isOpen()).toBe(true)
    wrapper.unmount()
  })
})

describe('dragging the handle: pointer capture and host styles', () => {
  const makeHandleEl = () => {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => {
      const [x, y] = (el.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
      return { left: 950 + x, right: 1000 + x, top: 72 + y, bottom: 122 + y }
    }
    el.setPointerCapture = jest.fn()
    return el
  }

  const setupHandle = (props = {}) => {
    const wrapper = shallow(<DataMessenger {...defaultProps} {...props} />)
    const instance = wrapper.instance()
    const getHandle = () => shallow(<div>{instance.getHandleProp()}</div>).find('.drawer-handle')
    return { wrapper, instance, getHandle }
  }

  test('captures the pointer, and ends the drag when the capture is lost (released over an iframe)', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right' })
    const el = makeHandleEl()

    getHandle().simulate('pointerdown', { button: 0, pointerId: 7, clientX: 975, clientY: 97, currentTarget: el })
    expect(el.setPointerCapture).toHaveBeenCalledWith(7)

    instance.onHandlePointerMove({ clientX: 900, clientY: 297 })
    el.dispatchEvent(new Event('lostpointercapture'))

    expect(wrapper.state('handlePosition')).toEqual({ side: 'right', along: 272 })
    // The drag is over, so moving the pointer no longer moves the handle
    document.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 100, clientY: 100 }))
    expect(el.style.translate).toBe('0px 200px')
    wrapper.unmount()
  })

  test("keeps the host's own translate until the handle is dragged", () => {
    const { wrapper, getHandle } = setupHandle({ handleStyles: { translate: '5px 6px', top: 10 } })

    expect(getHandle().prop('style')).toEqual({ translate: '5px 6px', top: 10 })
    wrapper.unmount()
  })

  test('goes back to where it rests when dragging is switched off', () => {
    const { wrapper, instance, getHandle } = setupHandle({ placement: 'right', handleStyles: { top: 10 } })
    const el = makeHandleEl()

    getHandle().simulate('pointerdown', { button: 0, pointerId: 1, clientX: 975, clientY: 97, currentTarget: el })
    instance.onHandlePointerMove({ clientX: 900, clientY: 297 })
    instance.stopDraggingHandle()
    expect(getHandle().prop('style').translate).toBe('0px 200px')

    wrapper.setProps({ enableHandleDrag: false })
    expect(getHandle().prop('style')).toEqual({ top: 10 })
    wrapper.unmount()
  })
})

describe('saved queries', () => {
  const setupSaved = (props = {}) => shallow(<DataMessenger {...defaultProps} {...props} />)
  const SHARING = { autoQLConfig: { enableQuerySharing: true } }
  const chat = (wrapper) => wrapper.dive().find(ChatContent).first()

  test('the chat’s input has the saved queries menu with query sharing, unless enableSavedQueries is false', () => {
    expect(chat(setupSaved()).prop('showSavedQueries')).toBe(false)
    expect(chat(setupSaved(SHARING)).prop('showSavedQueries')).toBe(true)
    expect(chat(setupSaved({ ...SHARING, enableSavedQueries: false })).prop('showSavedQueries')).toBe(false)
  })

  test('is a menu in the input, not a page of its own', () => {
    expect(findByTestAttr(setupSaved(SHARING).dive(), 'data-messenger-saved-tab').exists()).toBe(false)
  })

  test('the toolbar’s View link opens the menu, on the chat', () => {
    const wrapper = setupSaved(SHARING)
    const instance = wrapper.instance()
    const openSavedQueries = jest.fn()
    instance.dataMessengerContentRef = { openSavedQueries }
    instance.setState({ activePage: 'notifications' })

    chat(wrapper).prop('onViewSavedQueries')()
    expect(instance.state.activePage).toBe('data-messenger')
    expect(openSavedQueries).toHaveBeenCalledTimes(1)
    expect(chat(setupSaved()).prop('onViewSavedQueries')).toBeUndefined()
  })
})

describe('header title width', () => {
  // The tab buttons sit right after the title, so a title that changed width on a tab switch would move them
  test('reserves room for every tab’s title, so switching tabs doesn’t move the tab buttons', () => {
    const wrapper = shallow(<DataMessenger {...defaultProps} enableAgentTab enableDPRTab />)
    const sizers = () =>
      wrapper
        .dive()
        .find('.header-title-sizer')
        .map((node) => node.text())

    expect(wrapper.dive().find('.header-title').text()).toBe('Data Messenger')
    expect(sizers()).toEqual(expect.arrayContaining(['Data Agent', 'Education']))
    expect(sizers()).not.toContain('Data Messenger')

    wrapper.instance().setState({ activePage: 'agent' })
    expect(wrapper.dive().find('.header-title').text()).toBe('Data Agent')
    expect(sizers()).toEqual(expect.arrayContaining(['Data Messenger', 'Education']))
    expect(wrapper.dive().find('.header-title-sizer').first().prop('aria-hidden')).toBe(true)
  })
})

describe('continueSavedQuery', () => {
  test('is how a host hands Data Messenger a saved query: it opens the chat and asks it there', () => {
    jest.useFakeTimers()
    try {
      const wrapper = shallow(<DataMessenger {...defaultProps} />)
      const instance = wrapper.instance()
      const askSavedQuery = jest.fn()
      instance.dataMessengerContentRef = { askSavedQuery }
      instance.dmRef = { state: { open: true }, setState: jest.fn() }
      instance.setState({ activePage: 'notifications' })

      const share = { query: { query: 'q', filters: [{ key: 'k', value: 'v' }] } }
      instance.continueSavedQuery(share)
      expect(instance.state.activePage).toBe('data-messenger')
      jest.runAllTimers()
      // The input asks it, with its settings, unless a query is already running
      expect(askSavedQuery).toHaveBeenCalledWith(share)
    } finally {
      jest.useRealTimers()
    }
  })
})
