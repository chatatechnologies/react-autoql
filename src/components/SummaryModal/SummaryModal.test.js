import React from 'react'
import { shallow } from 'enzyme'
import { analyzeDataset } from '../AgentMessenger/sessionService'

import { testAuthentication } from '../../../test/testData'
import SummaryModal from './SummaryModal'

jest.mock('../AgentMessenger/sessionService', () => ({
  ...jest.requireActual('../AgentMessenger/sessionService'),
  analyzeDataset: jest.fn(),
}))

// What the session client resolves with, and how it rejects (the body on responseData).
const answered = (text) => ({ sessionId: 's_1', responseItems: [{ type: 'text', data: { text } }] })
const asSessionError = (body) => ({ message: body.message, status: 402, responseData: body })

const sampleQueryResponse = {
  data: {
    data: {
      columns: [{ name: 'col1', display_name: 'Col 1', type: 'STRING' }],
      rows: [['a'], ['b']],
      text: 'total sales',
      interpretation: 'total sales interpretation',
      query_id: 'q_test123',
    },
  },
}

const defaultProps = {
  authentication: testAuthentication,
  isOpen: true,
  queryResponse: sampleQueryResponse,
}

const setup = (props = {}) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<SummaryModal {...setupProps} />)
  return wrapper
}

describe('renders correctly', () => {
  test('renders with required props', () => {
    const wrapper = setup()
    expect(wrapper.exists()).toBe(true)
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

  beforeEach(() => {
    analyzeDataset.mockReset()
  })

  test('proactively blocks when quotaStatus is at_or_over_quota', async () => {
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'at_or_over_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(analyzeDataset).not.toHaveBeenCalled()
    expect(instance.state.billingGateState).toBe('over_quota')
  })

  test('does not block when quotaStatus is unknown/loading/error', async () => {
    analyzeDataset.mockResolvedValue(answered('Great insights'))
    const wrapper = setup({ enableBillingGate: true, quotaStatus: undefined })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(analyzeDataset).toHaveBeenCalledTimes(1)
    expect(instance.state.billingGateState).toBeNull()
  })

  test('reactive: a ceiling-reached error after a fired call renders the over_quota state', async () => {
    analyzeDataset.mockRejectedValue(asSessionError(ceilingReachedError))
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(instance.state.billingGateState).toBe('over_quota')
    expect(instance.state.focusError).toBeNull()
  })

  test('reactive: an unavailable error never claims over-quota and does not block future attempts', async () => {
    analyzeDataset.mockRejectedValue(asSessionError(unavailableError))
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(instance.state.billingGateState).toBe('unavailable')
  })

  test('with enableBillingGate false/omitted: no proactive block, and a ceiling-reached response falls back to the existing generic message unchanged', async () => {
    analyzeDataset.mockRejectedValue(asSessionError(ceilingReachedError))
    const wrapper = setup({ enableBillingGate: false, quotaStatus: 'at_or_over_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    // Not proactively blocked even though quotaStatus looks over-quota, because the gate is off.
    expect(analyzeDataset).toHaveBeenCalledTimes(1)
    expect(instance.state.billingGateState).toBeNull()
    expect(instance.state.focusError).toBe(ceilingReachedError.message)
  })

  test('passes billingExecutionType through to the notice when a gate state is shown', () => {
    const wrapper = setup({ enableBillingGate: true, billingExecutionType: 'STRIPE' })
    const instance = wrapper.instance()
    instance.setState({ billingGateState: 'unavailable' })

    const content = instance.renderContent()
    const notice = content.props.children.find(
      (child) => child && child.type && child.type.name === 'MagicWandBillingGateNotice',
    )

    expect(notice.props.billingExecutionType).toBe('STRIPE')
  })
})

describe('summarizeWithoutQueryID', () => {
  const columns = [
    { name: 'region', display_name: 'Region', type: 'STRING', drill_down: true, isStringType: true },
    { name: 'sales', display_name: 'Sales', type: 'DOLLAR_AMT', isNumberType: true, is_sensitive: true },
  ]
  const datasetQueryResponse = {
    data: {
      data: {
        columns,
        rows: [
          ['East', 100],
          ['West', 50],
        ],
        text: 'sales by region',
        interpretation: 'sales by region interpretation',
        query_id: 'q_stored',
      },
    },
  }

  beforeEach(() => {
    analyzeDataset.mockReset()
  })

  test('sends the dataset without a query id, with only the column fields the API reads', async () => {
    analyzeDataset.mockResolvedValue(answered('Dataset insights'))
    const wrapper = setup({ summarizeWithoutQueryID: true, queryResponse: datasetQueryResponse })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary('trends')

    expect(analyzeDataset).toHaveBeenCalledTimes(1)
    const [request] = analyzeDataset.mock.calls[0]
    expect(request.question).toBe('trends')
    expect(request.datasets).toStrictEqual([
      {
        rows: datasetQueryResponse.data.data.rows,
        // is_sensitive passes through where the column has it, and isn't made up where it doesn't
        columns: [
          { display_name: 'Region', type: 'STRING' },
          { display_name: 'Sales', type: 'DOLLAR_AMT', is_sensitive: true },
        ],
        additional_context: { text: 'sales by region', interpretation: 'sales by region interpretation' },
      },
    ])
    expect(instance.state.summary).toBe('Dataset insights')
    expect(instance.state.queryId).toBeNull()
  })

  test('sends the query id when the rows are from a live query', async () => {
    analyzeDataset.mockResolvedValue(answered('ok'))
    await setup({ queryResponse: datasetQueryResponse }).instance().handleGenerateSummary()

    expect(analyzeDataset.mock.calls[0][0].datasets[0].additional_context.query_id).toBe('q_stored')
  })

  test('sends the filtered rows from the table', async () => {
    analyzeDataset.mockResolvedValue(answered('ok'))
    const filteredRows = [['East', 100]]
    const wrapper = setup({
      summarizeWithoutQueryID: true,
      queryResponse: datasetQueryResponse,
      responseRef: { tableData: filteredRows },
    })

    await wrapper.instance().handleGenerateSummary()

    expect(analyzeDataset.mock.calls[0][0].datasets[0].rows).toBe(filteredRows)
  })

  test('hides the feedback footer, which reports against a query id', () => {
    const wrapper = setup({ summarizeWithoutQueryID: true, queryResponse: datasetQueryResponse })
    wrapper.setState({ summary: 'Dataset insights' })
    expect(wrapper.find('SummaryFooter').exists()).toBe(false)

    const withQueryID = setup({ queryResponse: datasetQueryResponse })
    withQueryID.setState({ summary: 'Query insights', queryId: 'q_stored' })
    expect(withQueryID.find('SummaryFooter').exists()).toBe(true)
  })

  test('a billing error is still shown as the billing gate', async () => {
    analyzeDataset.mockRejectedValue(
      asSessionError({
        message: 'MagicWand monthly usage quota has been reached.',
        data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' },
      }),
    )
    const wrapper = setup({
      summarizeWithoutQueryID: true,
      queryResponse: datasetQueryResponse,
      enableBillingGate: true,
      quotaStatus: 'under_quota',
    })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(instance.state.billingGateState).toBe('over_quota')
  })
})

describe('status lines while analyzing', () => {
  beforeEach(() => {
    analyzeDataset.mockReset()
  })

  const getLoadingText = (wrapper) => wrapper.find('[data-test="summary-modal-loading-text"]').text()

  test('shows each status line the agent streams, then the summary', async () => {
    let report
    let finish
    analyzeDataset.mockImplementation(({ onStatus }) => {
      report = onStatus
      return new Promise((resolve) => (finish = resolve))
    })
    const wrapper = setup()
    const run = wrapper.instance().handleGenerateSummary()

    wrapper.update()
    expect(getLoadingText(wrapper)).toBe('Analyzing data...')

    report({ text: 'Reading the dataset…', phase: 'planning' })
    wrapper.update()
    expect(getLoadingText(wrapper)).toBe('Reading the dataset…')

    report({ text: 'Writing the summary…', phase: 'answering' })
    wrapper.update()
    expect(getLoadingText(wrapper)).toBe('Writing the summary…')

    finish(answered('Great insights'))
    await run
    wrapper.update()
    expect(wrapper.find('[data-test="summary-modal-loading-text"]').exists()).toBe(false)
    expect(wrapper.instance().state.statusText).toBeNull()
  })

  test("drops an earlier run's status lines", async () => {
    const reports = []
    analyzeDataset.mockImplementation(({ onStatus }) => {
      reports.push(onStatus)
      return new Promise(() => {})
    })
    const wrapper = setup()
    wrapper.instance().handleGenerateSummary()
    wrapper.instance().handleGenerateSummary()

    reports[0]({ text: 'Old run line' })
    wrapper.update()
    expect(getLoadingText(wrapper)).toBe('Analyzing data...')

    reports[1]({ text: 'New run line' })
    wrapper.update()
    expect(getLoadingText(wrapper)).toBe('New run line')
  })
})

describe('analysis objective above the summary', () => {
  beforeEach(() => {
    analyzeDataset.mockReset()
    analyzeDataset.mockResolvedValue(answered('Great insights'))
  })

  test('is hidden when the default question was asked', async () => {
    const wrapper = setup()
    await wrapper.instance().handleGenerateSummary('Analyze this data and summarize the key insights.')
    expect(wrapper.instance().state.focusPromptUsed).toBe('')
  })

  test('shows a typed objective', async () => {
    const wrapper = setup()
    await wrapper.instance().handleGenerateSummary('Find anomalies')
    expect(wrapper.instance().state.focusPromptUsed).toBe('Find anomalies')
  })
})

describe('tables in the analysis', () => {
  beforeEach(() => analyzeDataset.mockReset())

  test('keeps the text and tables to show', async () => {
    const table = { columns: [{ display_name: 'Region' }], rows: [['West']] }
    analyzeDataset.mockResolvedValue({
      sessionId: 's_1',
      responseItems: [
        { id: 'a', type: 'text', data: { text: 'By region:' } },
        { id: 'b', type: 'table', data: table },
      ],
    })
    const wrapper = setup()

    await wrapper.instance().handleGenerateSummary()
    wrapper.update()

    expect(wrapper.instance().state.summaryItems.map((item) => item.type)).toStrictEqual(['text', 'table'])
    expect(wrapper.find('SummaryContent').prop('items')).toBe(wrapper.instance().state.summaryItems)
  })
})

describe('closing the modal', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    analyzeDataset.mockReset()
  })
  afterEach(() => jest.useRealTimers())

  test('within 100 ms of opening, sends no analysis', () => {
    const wrapper = setup({ isOpen: false })
    wrapper.setProps({ isOpen: true })
    wrapper.setProps({ isOpen: false })

    jest.advanceTimersByTime(200)

    expect(analyzeDataset).not.toHaveBeenCalled()
  })

  test('stops an analysis under way, and its answer is not shown when the modal opens again', async () => {
    let finishFirst
    let firstSignal
    analyzeDataset.mockImplementationOnce(({ signal }) => {
      firstSignal = signal
      return new Promise((resolve) => (finishFirst = resolve))
    })
    const wrapper = setup({ isOpen: false })
    wrapper.setProps({ isOpen: true })
    jest.advanceTimersByTime(100)
    expect(analyzeDataset).toHaveBeenCalledTimes(1)

    wrapper.setProps({ isOpen: false })
    expect(firstSignal.aborted).toBe(true)
    expect(wrapper.instance().state.isGenerating).toBe(false)

    // Reopened: a new run starts, then the first run's answer arrives late.
    let finishSecond
    analyzeDataset.mockImplementationOnce(() => new Promise((resolve) => (finishSecond = resolve)))
    wrapper.setProps({ isOpen: true })
    jest.advanceTimersByTime(100)
    expect(analyzeDataset).toHaveBeenCalledTimes(2)

    finishFirst(answered('Old answer'))
    await Promise.resolve()
    await Promise.resolve()
    expect(wrapper.instance().state.summary).toBeNull()
    expect(wrapper.instance().state.isGenerating).toBe(true)

    finishSecond(answered('New answer'))
    await Promise.resolve()
    await Promise.resolve()
    expect(wrapper.instance().state.summary).toBe('New answer')
  })
})
