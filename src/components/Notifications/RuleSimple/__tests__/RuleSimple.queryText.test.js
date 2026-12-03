import React from 'react'
import { shallow } from 'enzyme'

import RuleSimple from '../RuleSimple'

const QUERY_TEXT = 'Total AUM by month for the last 12 months'

const buildQueryResponse = ({ text = QUERY_TEXT, parsedInterpretation } = {}) => ({
  data: { data: { text, parsed_interpretation: parsedInterpretation } },
})

const buildWrapper = (props = {}) =>
  shallow(<RuleSimple initialData={[]} {...props} />, { disableLifecycleMethods: true })

// The "Your query" line in DataAlertModal asks for the text this way.
const getQuerySummaryText = (wrapper) =>
  wrapper.instance().getFormattedQueryText({ sentenceCase: false, withFilters: true })

describe('RuleSimple query text with filters', () => {
  it('shows the query once when the response has no interpretation', () => {
    const wrapper = buildWrapper({ queryResponse: buildQueryResponse() })

    expect(getQuerySummaryText(wrapper)).toBe(QUERY_TEXT)
  })

  it('shows the query once when the interpretation is empty', () => {
    const wrapper = buildWrapper({ queryResponse: buildQueryResponse({ parsedInterpretation: [] }) })

    expect(getQuerySummaryText(wrapper)).toBe(QUERY_TEXT)
  })

  it('still adds the wording of a filter found in the interpretation', () => {
    const wrapper = buildWrapper({
      queryResponse: buildQueryResponse({
        text: 'total AUM by month',
        parsedInterpretation: [{ c_type: 'VALIDATED_VALUE_LABEL', eng: 'for the Brown household', for: 'Brown' }],
      }),
    })
    wrapper.setState({ queryFilters: [{ value: 'Brown', type: 'locked' }] })

    expect(getQuerySummaryText(wrapper)).toBe('total AUM by month for the Brown household')
  })
})
