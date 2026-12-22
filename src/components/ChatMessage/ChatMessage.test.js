import React from 'react'
import { shallow } from 'enzyme'
import { fetchLLMSummaryQuote } from 'autoql-fe-utils'
import { analyzeDataset } from '../AgentMessenger/sessionService'

import { testAuthentication } from '../../../test/testData'
import { findByTestAttr } from '../../../test/testUtils'
import { ChatMessage } from './ChatMessage'
import { QueryOutput } from '../QueryOutput'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchLLMSummaryQuote: jest.fn(),
}))

jest.mock('../AgentMessenger/sessionService', () => ({
  ...jest.requireActual('../AgentMessenger/sessionService'),
  analyzeDataset: jest.fn(),
}))

const sampleResponse = {
  data: {
    message: 'Success',
    reference_id: '1.1.210',
    data: {
      columns: [
        {
          display_name: 'Amount (Sum)',
          groupable: false,
          is_visible: true,
          name: 'sum(generalledger.amount)',
          type: 'DOLLAR_AMT',
        },
        {
          display_name: 'Test Column',
          groupable: false,
          is_visible: true,
          name: 'test',
          type: 'QUANTITY',
        },
      ],
      display_type: 'data',
      interpretation:
        "Amount (Sum), lower of Classification of 'revenue', and, Date greater than or equal '2020-05-01T00:00:00.000Z', and, Date below '2020-05-31T23:59:59.000Z'",
      query_id: 'q_uwOMur9eTtSxyKh_GSI1bQ',
      rows: [
        [148644.9600000001, 1],
        [111, 1],
      ],
      sql: ['select sum()'],
    },
  },
}

const defaultProps = {
  id: 'r9837592385',
  authentication: testAuthentication,
  response: sampleResponse,
  isResponse: true,
  type: 'data',
}

const setup = (props = {}, state = null) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<ChatMessage {...setupProps} />)
  if (state) {
    wrapper.setState(state)
  }
  return wrapper
}

describe('renders correctly', () => {
  test('renders correctly with required props', () => {
    const wrapper = setup()
    const chatMessageComponent = findByTestAttr(wrapper, 'chat-message')
    expect(chatMessageComponent.exists()).toBe(true)
  })
})

// A dataless response (service error, failed validation, "Did you mean") arrives as an
// ordinary response message. Every built-in toolbar item already gates itself off those,
// so an unguarded custom option was the only thing left in the More menu — the menu opened
// on an error offering nothing but "Add to Dashboard...".
describe('customOptions gating', () => {
  const customToolbarOptions = [{ name: 'Add to Dashboard...', icon: 'dashboard', callback: jest.fn() }]

  const customOptionsFor = (props) => {
    const instance = setup({ customToolbarOptions, ...props }).instance()
    return instance.renderRightToolbar().props.children.props.customOptions
  }

  test('are passed through for a normal data answer', () => {
    expect(customOptionsFor()).toEqual(customToolbarOptions)
  })

  test('are withheld for the 1.1.555 internal service error', () => {
    const response = {
      data: {
        data: {},
        message: 'Internal Service Error: Our system is experiencing an unexpected error.',
        reference_id: '1.1.555',
      },
    }

    expect(customOptionsFor({ response, type: undefined })).toEqual([])
  })

  test('are withheld for a "Did you mean" suggestion list', () => {
    const response = { data: { reference_id: '1.1.211', data: { items: ['total revenue'] } } }

    expect(customOptionsFor({ response, type: undefined })).toEqual([])
  })

  // Pre-existing gates, kept covered so the rewrite into `showCustomOptions` stays honest.
  test('are withheld for the intro message, a data preview, and a content-only message', () => {
    expect(customOptionsFor({ isIntroMessage: true })).toEqual([])

    const preview = { data: { reference_id: '1.1.210', data: { isDataPreview: true, columns: [], rows: [] } } }
    expect(customOptionsFor({ response: preview })).toEqual([])

    expect(customOptionsFor({ content: 'Thank you for your feedback!', response: undefined })).toEqual([])
  })
})

// The delete button is the toolbar's only destructive control, and OptionsToolbar's
// `enableDeleteBtn` was hardcoded here — integrators whose chat is a durable record had no
// way to remove it. ChatContent forwards `enableMessageDelete`; only an explicit false
// turns it off, so direct consumers of ChatMessage keep the button.
describe('delete button gating', () => {
  const enableDeleteBtnFor = (props) =>
    setup(props).instance().renderRightToolbar().props.children.props.enableDeleteBtn

  test('is on by default, when no preference is forwarded', () => {
    expect(enableDeleteBtnFor()).toBe(true)
  })

  test('is off when enableMessageDelete is false', () => {
    expect(enableDeleteBtnFor({ enableMessageDelete: false })).toBe(false)
  })

  test('is on when enableMessageDelete is true', () => {
    expect(enableDeleteBtnFor({ enableMessageDelete: true })).toBe(true)
  })

  // Pre-existing gate: the intro message is never deletable, whatever the integrator asks for.
  test('stays off for the intro message even when delete is enabled', () => {
    expect(enableDeleteBtnFor({ isIntroMessage: true, enableMessageDelete: true })).toBe(false)
  })
})

describe('billing gate (enableBillingGate)', () => {
  const ceilingReachedError = {
    reference_id: '1.1.993',
    message: 'MagicWand monthly usage quota has been reached. Raise the quota to continue.',
    data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' },
  }
  const unavailableError = {
    reference_id: '1.1.993',
    message: 'Unable to verify current MagicWand billing usage. Please retry.',
    data: { code: 'BILLING_USAGE_UNAVAILABLE', outcome: 'BILLING_USAGE_UNAVAILABLE' },
  }
  // Auto Analyze goes through the session client, which rejects with the body on responseData.
  const asSessionError = (body) => ({ message: body.message, status: 402, responseData: body })

  beforeEach(() => {
    analyzeDataset.mockReset()
    fetchLLMSummaryQuote.mockReset()
  })

  describe('handleGetQuote (popover "Get quote")', () => {
    test('proactively blocks when quotaStatus is at_or_over_quota', async () => {
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'at_or_over_quota' })
      const instance = wrapper.instance()

      await instance.handleGetQuote()

      expect(fetchLLMSummaryQuote).not.toHaveBeenCalled()
      expect(instance.state.billingGateState).toBe('over_quota')
    })

    test('does not block when quotaStatus is unknown/loading/error', async () => {
      fetchLLMSummaryQuote.mockResolvedValue({ data: { data: { wandable: true, cost: 1 } } })
      const wrapper = setup({ enableBillingGate: true, quotaStatus: undefined })
      const instance = wrapper.instance()

      await instance.handleGetQuote()

      expect(fetchLLMSummaryQuote).toHaveBeenCalledTimes(1)
      expect(instance.state.billingGateState).toBeNull()
    })

    test('reactive: a ceiling-reached error after a fired call renders the over_quota state', async () => {
      fetchLLMSummaryQuote.mockRejectedValue(ceilingReachedError)
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
      const instance = wrapper.instance()

      await instance.handleGetQuote()

      expect(instance.state.billingGateState).toBe('over_quota')
      expect(instance.state.focusError).toBeNull()
    })

    test('reactive: an unavailable error never claims over-quota', async () => {
      fetchLLMSummaryQuote.mockRejectedValue(unavailableError)
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
      const instance = wrapper.instance()

      await instance.handleGetQuote()

      expect(instance.state.billingGateState).toBe('unavailable')
    })
  })

  describe('handleGenerateSummary ("Auto Analyze")', () => {
    test.each([
      ['the default question', 'Analyze this data and summarize the key insights.', undefined],
      ['a typed objective', ' Find anomalies ', 'Find anomalies'],
    ])('shows the objective above the summary only for %s', async (_, objective, expected) => {
      analyzeDataset.mockResolvedValue({
        sessionId: 's_1',
        responseItems: [{ type: 'text', data: { text: 'Great insights' } }],
      })
      const addMessageToDM = jest.fn()
      const wrapper = setup({ addMessageToDM })
      wrapper.setState({ focusPrompt: objective })

      await wrapper.instance().handleGenerateSummary()

      expect(addMessageToDM).toHaveBeenCalledWith(expect.objectContaining({ focusPromptUsed: expected }))
    })

    test('keeps the tables the agent sends, shown as tables and written into the content', async () => {
      const table = { columns: [{ display_name: 'Region', type: 'STRING' }], rows: [['West'], ['East']] }
      analyzeDataset.mockResolvedValue({
        sessionId: 's_1',
        responseItems: [
          { id: 't1', type: 'text', data: { text: 'By region:' } },
          { id: 't2', type: 'table', data: table },
        ],
      })
      const addMessageToDM = jest.fn()
      const wrapper = setup({ addMessageToDM })

      await wrapper.instance().handleGenerateSummary()

      const message = addMessageToDM.mock.calls[0][0]
      expect(message.type).toBe('markdown')
      expect(message.summaryItems.map((item) => item.type)).toStrictEqual(['text', 'table'])
      expect(message.summaryItems[1].data).toStrictEqual(table)
      expect(message.content).toBe('By region:\n\n| Region |\n| --- |\n| West |\n| East |')
    })

    test('shows an analysis that is only a table', async () => {
      analyzeDataset.mockResolvedValue({
        sessionId: 's_1',
        responseItems: [{ id: 't', type: 'table', data: { columns: [{ display_name: 'Region' }], rows: [['West']] } }],
      })
      const addMessageToDM = jest.fn()
      const wrapper = setup({ addMessageToDM })

      await wrapper.instance().handleGenerateSummary()

      expect(addMessageToDM.mock.calls[0][0].type).toBe('markdown')
      expect(addMessageToDM.mock.calls[0][0].summaryItems).toHaveLength(1)
    })

    test('gives the run an id of its own for its loading state and status lines', async () => {
      analyzeDataset.mockImplementation(async ({ onStatus }) => {
        onStatus({ text: 'Reading the dataset…' })
        return { sessionId: 's_1', responseItems: [{ type: 'text', data: { text: 'Great insights' } }] }
      })
      const setGeneratingSummary = jest.fn()
      const setSummaryStatus = jest.fn()
      const wrapper = setup({ setGeneratingSummary, setSummaryStatus, addMessageToDM: jest.fn() })

      await wrapper.instance().handleGenerateSummary()

      const runId = setGeneratingSummary.mock.calls[0][1]
      expect(typeof runId).toBe('string')
      expect(setGeneratingSummary.mock.calls).toStrictEqual([
        [true, runId],
        [false, runId],
      ])
      expect(setSummaryStatus).toHaveBeenCalledWith({ text: 'Reading the dataset…' }, runId)
    })

    test("Enter in the popover doesn't start a run while the button is disabled", () => {
      const wrapper = setup({ enableMagicWand: true, isResponse: true, isChataThinking: true })
      const instance = wrapper.instance()
      const run = jest.spyOn(instance, 'handleGenerateSummary').mockImplementation(() => {})
      const closePopover = jest.fn()

      const footer = shallow(<div>{instance.renderSummaryFooter()}</div>)
      const button = footer.find('[splitButton]').first()
      const popover = button.prop('splitButton').popoverContent({ closePopover })
      popover.props.onKeyDown({ key: 'Enter', shiftKey: false, preventDefault: () => {} })

      expect(run).not.toHaveBeenCalled()
      expect(closePopover).not.toHaveBeenCalled()
    })

    test('streams each status line to setSummaryStatus', async () => {
      analyzeDataset.mockImplementation(async ({ onStatus }) => {
        onStatus({ text: 'Reading the dataset…', phase: 'planning' })
        return { sessionId: 's_1', responseItems: [{ type: 'text', data: { text: 'Great insights' } }] }
      })
      const setSummaryStatus = jest.fn()
      const wrapper = setup({ setSummaryStatus, addMessageToDM: jest.fn() })

      await wrapper.instance().handleGenerateSummary()

      expect(setSummaryStatus).toHaveBeenCalledWith({ text: 'Reading the dataset…', phase: 'planning' }, expect.any(String))
    })

    test('streams status lines while focusing a summary too', async () => {
      analyzeDataset.mockImplementation(async ({ onStatus }) => {
        onStatus({ text: 'Focusing on the West region…', phase: 'answering' })
        return { sessionId: 's_1', responseItems: [{ type: 'text', data: { text: 'Focused' } }] }
      })
      const setSummaryStatus = jest.fn()
      const wrapper = setup({ setSummaryStatus, addMessageToDM: jest.fn() })
      wrapper.setState({ focusPrompt: 'West region' })

      await wrapper.instance().handleFocusSummary()

      expect(setSummaryStatus).toHaveBeenCalledWith({ text: 'Focusing on the West region…', phase: 'answering' }, expect.any(String))
    })

    test('proactively blocks and notifies via addMessageToDM when quotaStatus is at_or_over_quota', async () => {
      const addMessageToDM = jest.fn()
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'at_or_over_quota', addMessageToDM })
      const instance = wrapper.instance()

      await instance.handleGenerateSummary()

      expect(analyzeDataset).not.toHaveBeenCalled()
      expect(instance.state.billingGateState).toBe('over_quota')
      expect(addMessageToDM).toHaveBeenCalledTimes(1)
      expect(addMessageToDM.mock.calls[0][0].content).toMatch(/at or over its monthly quota/i)
    })

    test('does not block when quotaStatus is unknown/loading/error', async () => {
      analyzeDataset.mockResolvedValue({
        sessionId: 's_1',
        responseItems: [{ type: 'text', data: { text: 'Great insights' } }],
      })
      const addMessageToDM = jest.fn()
      const wrapper = setup({ enableBillingGate: true, quotaStatus: undefined, addMessageToDM })
      const instance = wrapper.instance()

      await instance.handleGenerateSummary()

      expect(analyzeDataset).toHaveBeenCalledTimes(1)
      expect(instance.state.billingGateState).toBeNull()
    })

    test('reactive: a ceiling-reached error after a fired call renders the over_quota state', async () => {
      analyzeDataset.mockRejectedValue(asSessionError(ceilingReachedError))
      const addMessageToDM = jest.fn()
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota', addMessageToDM })
      const instance = wrapper.instance()

      await instance.handleGenerateSummary()

      expect(instance.state.billingGateState).toBe('over_quota')
      expect(instance.state.focusError).toBeNull()
    })

    test('reactive: an unavailable error never claims over-quota and does not block future attempts', async () => {
      analyzeDataset.mockRejectedValue(asSessionError(unavailableError))
      const addMessageToDM = jest.fn()
      const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota', addMessageToDM })
      const instance = wrapper.instance()

      await instance.handleGenerateSummary()

      expect(instance.state.billingGateState).toBe('unavailable')
    })

    test('with enableBillingGate false/omitted: no proactive block, no hook-driven gating, and a ceiling-reached response falls back to the existing generic message unchanged', async () => {
      analyzeDataset.mockRejectedValue(asSessionError(ceilingReachedError))
      const addMessageToDM = jest.fn()
      const wrapper = setup({ enableBillingGate: false, quotaStatus: 'at_or_over_quota', addMessageToDM })
      const instance = wrapper.instance()

      await instance.handleGenerateSummary()

      // Not proactively blocked even though quotaStatus looks over-quota, because the gate is off.
      expect(analyzeDataset).toHaveBeenCalledTimes(1)
      expect(instance.state.billingGateState).toBeNull()
      expect(instance.state.focusError).toBe(ceilingReachedError.message)
      expect(addMessageToDM).toHaveBeenCalledWith(expect.objectContaining({ content: ceilingReachedError.message }))
    })
  })

  test('passes billingExecutionType through to the get-quote popover content', () => {
    const wrapper = setup({
      enableBillingGate: true,
      enableMagicWand: true,
      billingExecutionType: 'STRIPE',
    })
    const instance = wrapper.instance()

    const footer = instance.renderSummaryFooter()
    const button = footer.props.children[0].props.children
    const popoverContentElement = button.props.splitButton.popoverContent({ closePopover: () => {} })

    expect(popoverContentElement.props.billingExecutionType).toBe('STRIPE')
  })
})

// Auto Analyze reasons over the answer's rows, so on a truncated answer it would be
// reasoning over the ten-row preview without knowing it. It returns once the user
// restores the data, which clears `dataTruncated` on the message.
describe('truncated data gating', () => {
  const truncatedProps = {
    enableMagicWand: true,
    dataTruncated: { droppedRowCount: 4512 },
  }

  test('hides the Auto Analyze button, leaving no footer at all', () => {
    const instance = setup(truncatedProps).instance()

    expect(instance.renderSummaryFooter()).toBeNull()
  })

  test('shows it again on the same answer once its data is restored', () => {
    const instance = setup({ ...truncatedProps, dataTruncated: undefined }).instance()

    expect(instance.renderSummaryFooter()).not.toBeNull()
  })
})

// The toolbars hold the QueryOutput ref as a prop, so they go stale on the remount that
// truncating and restoring an answer forces - which is how Show/Hide Columns ended up
// opening nothing.
describe('the QueryOutput ref handed to the toolbars', () => {
  test('re-renders the message when the output remounts, so the toolbars get the live one', () => {
    const wrapper = setup()
    const instance = wrapper.instance()
    const forceUpdate = jest.spyOn(instance, 'forceUpdate')

    const remounted = { _isMounted: true }
    instance.setResponseRef(remounted)

    expect(instance.responseRef).toBe(remounted)
    expect(forceUpdate).toHaveBeenCalled()
  })

  test('does not re-render for the same ref, or for the null the old instance leaves behind', () => {
    const wrapper = setup()
    const instance = wrapper.instance()
    const output = { _isMounted: true }
    instance.setResponseRef(output)

    const forceUpdate = jest.spyOn(instance, 'forceUpdate')
    instance.setResponseRef(output)
    instance.setResponseRef(null)

    expect(forceUpdate).not.toHaveBeenCalled()
  })
})

// Truncating an answer remounts its QueryOutput, which is seeded back from the view state
// held on the message. Both halves of the table params have to make the trip: the table
// params put the filter back on screen, the formatted ones are what queries (CSV export,
// Restore, custom options' tableFilters) are built from.
describe('view state round trip', () => {
  test('hands the saved table params, both halves, back to the output', () => {
    const tableParams = { filter: [{ field: '0', type: 'like', value: 'x' }], sort: [] }
    const formattedTableParams = { filters: [{ name: 'region', value: 'x', operator: 'like' }], sorters: [] }
    const onViewStateChange = jest.fn()
    const wrapper = setup({ onViewStateChange })
    const instance = wrapper.instance()

    instance.onTableParamsChange(tableParams, formattedTableParams)
    const [id, patch] = onViewStateChange.mock.calls[0]
    expect(id).toBe(defaultProps.id)

    wrapper.setProps({ viewState: patch, dataVersion: 1 })
    const output = wrapper.find(QueryOutput)

    expect(output.prop('initialTableParams')).toBe(tableParams)
    expect(output.prop('initialFormattedTableParams')).toBe(formattedTableParams)
  })
})

describe('hidden columns across a remount', () => {
  test('a column hidden before the answer was truncated or restored stays hidden', () => {
    const onViewStateChange = jest.fn()
    const onResponseUpdate = jest.fn()
    const wrapper = setup({ onViewStateChange, onResponseUpdate })
    const instance = wrapper.instance()

    const columns = sampleResponse.data.data.columns.map((col) =>
      col.name === 'test' ? { ...col, is_visible: false } : col,
    )
    const hiddenResponse = {
      ...sampleResponse,
      data: { ...sampleResponse.data, data: { ...sampleResponse.data.data, columns } },
    }
    instance.onResponseUpdate(hiddenResponse)
    expect(onResponseUpdate).toHaveBeenCalledWith(defaultProps.id, hiddenResponse)

    const [, patch] = onViewStateChange.mock.calls[0]
    // The remount gets a response that shows every column - a preview, or the re-run a restore fetches.
    wrapper.setProps({ viewState: patch, dataVersion: 1, response: sampleResponse })
    const output = wrapper.find(QueryOutput)

    expect(output.prop('initialTableConfigs').columnVisibility).toEqual({
      'sum(generalledger.amount)': true,
      test: false,
    })
  })
})

// Every QueryOutput mount reports its display type - including the remount truncation
// causes, which used to scroll an older charted answer into view.
describe('display type reported by a remount', () => {
  test('scrolls a newly charted answer into view, but not the same chart remounting', () => {
    jest.useFakeTimers()
    try {
      const instance = setup().instance()
      instance.getMessageVisibilityElement = () => ({})
      instance.isScrolledIntoView = () => false
      instance.animateScrollBubbleIntoContainer = jest.fn()

      instance.onDisplayTypeChange('column')
      jest.advanceTimersByTime(200)
      expect(instance.animateScrollBubbleIntoContainer).toHaveBeenCalledTimes(1)

      instance.onDisplayTypeChange('column')
      jest.advanceTimersByTime(200)
      expect(instance.animateScrollBubbleIntoContainer).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('updates while hidden', () => {
  test('skips them, except the dataVersion bump that lets go of truncated rows', () => {
    const instance = setup({ shouldRender: false }).instance()
    const props = instance.props

    expect(instance.shouldComponentUpdate({ ...props, isResizing: !props.isResizing }, instance.state)).toBe(false)
    expect(instance.shouldComponentUpdate({ ...props, dataVersion: 1 }, instance.state)).toBe(true)
  })
})

// Automatic scrolls can reveal more of a message, but never push its top or its toolbars out of view
describe('scrolling a message into view', () => {
  const rect = (top, height) => ({ top, bottom: top + height, height })

  const runScroll = ({ containerHeight, messageTop, messageHeight, toolbarTop }) => {
    const container = {
      scrollTop: 1000,
      scrollHeight: 10000,
      clientHeight: containerHeight,
      getBoundingClientRect: () => rect(0, containerHeight),
    }
    const instance = setup({ scrollContainerRef: { getContainer: () => container, update: () => {} } }).instance()
    const toolbar = { getBoundingClientRect: () => rect(toolbarTop, 40) }
    instance.messageContainerRef = {
      getBoundingClientRect: () => rect(messageTop, messageHeight),
      querySelectorAll: () => [toolbar],
    }
    instance.messageBubbleRef = { getBoundingClientRect: () => rect(messageTop, messageHeight) }

    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => cb(performance.now() + 10000))
    try {
      instance.animateScrollBubbleIntoContainer()
    } finally {
      raf.mockRestore()
    }
    return container.scrollTop - 1000
  }

  test('scrolls a short message up just enough to show its bottom', () => {
    // Message 300..500 in a 400px view: needs 110px to show the bottom (with 10px padding)
    expect(runScroll({ containerHeight: 400, messageTop: 300, messageHeight: 200, toolbarTop: 280 })).toBe(110)
  })

  test('stops before the toolbars scroll out of view', () => {
    // Message 100..480 in a 400px view: showing the bottom needs 90px, but the toolbars at 60 allow only 50
    expect(runScroll({ containerHeight: 400, messageTop: 100, messageHeight: 380, toolbarTop: 60 })).toBe(50)
  })

  test('aligns the toolbars, not the message box, with the top of a tall message', () => {
    expect(runScroll({ containerHeight: 400, messageTop: 300, messageHeight: 900, toolbarTop: 270 })).toBe(260)
  })
})

// A saved query asked again: its question says what its settings are, under the bubble
describe('saved query settings', () => {
  const settings = [
    { type: 'column', label: '+ Provider wallet' },
    { type: 'filter', label: 'Brown Family' },
    { type: 'sort', label: 'Sales ↓' },
  ]

  test('shows under the question, as chips', () => {
    const wrapper = setup({
      isResponse: false,
      response: undefined,
      content: 'total sales',
      savedQuerySettings: settings,
    })
    const container = findByTestAttr(wrapper, 'chat-message-saved-settings')
    expect(container.exists()).toBe(true)
    expect(container.find('.chat-message-saved-settings-chip').map((chip) => chip.text())).toEqual([
      '+ Provider wallet',
      'Brown Family',
      'Sales ↓',
    ])
    expect(container.find('.chat-message-saved-settings-chip').first().hasClass('column')).toBe(true)
  })

  test('isn’t there for a plain question, or on an answer', () => {
    expect(
      findByTestAttr(
        setup({ isResponse: false, response: undefined, content: 'q' }),
        'chat-message-saved-settings',
      ).exists(),
    ).toBe(false)
    expect(findByTestAttr(setup({ savedQuerySettings: settings }), 'chat-message-saved-settings').exists()).toBe(false)
  })

  test('the answer starts with the saved table configs', () => {
    const tableConfigs = { tableConfig: { numberColumnIndex: 1 } }
    const wrapper = setup({ viewState: { tableConfigs } })
    expect(wrapper.find(QueryOutput).prop('initialTableConfigs')).toEqual(tableConfigs)
  })
})
