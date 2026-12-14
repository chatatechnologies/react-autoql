import React from 'react'
import { shallow } from 'enzyme'
import { fetchLLMSummary, fetchDatasetSummary } from 'autoql-fe-utils'

import { testAuthentication } from '../../../test/testData'
import SummaryModal from './SummaryModal'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchLLMSummary: jest.fn(),
  fetchDatasetSummary: jest.fn(),
}))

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
    fetchLLMSummary.mockReset()
  })

  test('proactively blocks when quotaStatus is at_or_over_quota', async () => {
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'at_or_over_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(fetchLLMSummary).not.toHaveBeenCalled()
    expect(instance.state.billingGateState).toBe('over_quota')
  })

  test('does not block when quotaStatus is unknown/loading/error', async () => {
    fetchLLMSummary.mockResolvedValue({ data: { data: { summary: 'Great insights' } } })
    const wrapper = setup({ enableBillingGate: true, quotaStatus: undefined })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(fetchLLMSummary).toHaveBeenCalledTimes(1)
    expect(instance.state.billingGateState).toBeNull()
  })

  test('reactive: a ceiling-reached error after a fired call renders the over_quota state', async () => {
    fetchLLMSummary.mockRejectedValue(ceilingReachedError)
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(instance.state.billingGateState).toBe('over_quota')
    expect(instance.state.focusError).toBeNull()
  })

  test('reactive: an unavailable error never claims over-quota and does not block future attempts', async () => {
    fetchLLMSummary.mockRejectedValue(unavailableError)
    const wrapper = setup({ enableBillingGate: true, quotaStatus: 'under_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    expect(instance.state.billingGateState).toBe('unavailable')
  })

  test('with enableBillingGate false/omitted: no proactive block, and a ceiling-reached response falls back to the existing generic message unchanged', async () => {
    fetchLLMSummary.mockRejectedValue(ceilingReachedError)
    const wrapper = setup({ enableBillingGate: false, quotaStatus: 'at_or_over_quota' })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary()

    // Not proactively blocked even though quotaStatus looks over-quota, because the gate is off.
    expect(fetchLLMSummary).toHaveBeenCalledTimes(1)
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
    fetchLLMSummary.mockReset()
    fetchDatasetSummary.mockReset()
  })

  test('requests the summary for the dataset rather than the query id, sending only the column fields it takes', async () => {
    fetchDatasetSummary.mockResolvedValue({ data: { data: { summary: 'Dataset insights' } } })
    const wrapper = setup({ summarizeWithoutQueryID: true, queryResponse: datasetQueryResponse })
    const instance = wrapper.instance()

    await instance.handleGenerateSummary('trends')

    expect(fetchLLMSummary).not.toHaveBeenCalled()
    expect(fetchDatasetSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        rows: datasetQueryResponse.data.data.rows,
        columns: [
          { display_name: 'Region', type: 'STRING', isStringType: true },
          { display_name: 'Sales', type: 'DOLLAR_AMT', isNumberType: true, is_sensitive: true },
        ],
        additionalContext: {
          text: 'sales by region',
          interpretation: 'sales by region interpretation',
          focus_prompt: 'trends',
        },
      }),
    )
    expect(fetchDatasetSummary.mock.calls[0][0]).not.toHaveProperty('queryID')
    expect(instance.state.summary).toBe('Dataset insights')
    expect(instance.state.queryId).toBeNull()
  })

  test('sends the filtered rows from the table', async () => {
    fetchDatasetSummary.mockResolvedValue({ data: { data: { summary: 'ok' } } })
    const filteredRows = [['East', 100]]
    const wrapper = setup({
      summarizeWithoutQueryID: true,
      queryResponse: datasetQueryResponse,
      responseRef: { tableData: filteredRows },
    })

    await wrapper.instance().handleGenerateSummary()

    expect(fetchDatasetSummary.mock.calls[0][0].rows).toBe(filteredRows)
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
    fetchDatasetSummary.mockRejectedValue({
      message: 'MagicWand monthly usage quota has been reached.',
      data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' },
    })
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
