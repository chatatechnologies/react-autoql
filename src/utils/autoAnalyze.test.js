import {
  buildAnalyzeDatasetRequest,
  getAnalysisSummary,
  getAnalyzeColumns,
  getAnalysisObjectiveUsed,
  runAutoAnalyze,
  DEFAULT_ANALYZE_QUESTION,
} from './autoAnalyze'
import { getMagicWandBillingErrorState } from '../hooks/billing/magicWandBillingErrors'

describe('getAnalyzeColumns', () => {
  test('keeps only the fields the API reads, and leaves a missing is_sensitive missing', () => {
    const columns = [
      {
        display_name: 'Day of Week',
        type: 'DATE_STRING',
        precision: 'DOW',
        dow_style: 'NUM_1_MON',
        is_sensitive: false,
        name: 'dow',
        is_visible: true,
        fnSummary: () => {},
      },
      { display_name: 'Total Sales', type: 'DOLLAR_AMT', precision: '', is_sensitive: true, is_name_sensitive: true },
      { display_name: 'Count', type: 'QUANTITY' },
    ]

    expect(getAnalyzeColumns(columns)).toStrictEqual([
      {
        display_name: 'Day of Week',
        type: 'DATE_STRING',
        precision: 'DOW',
        dow_style: 'NUM_1_MON',
        is_sensitive: false,
      },
      { display_name: 'Total Sales', type: 'DOLLAR_AMT', precision: '', is_sensitive: true, is_name_sensitive: true },
      { display_name: 'Count', type: 'QUANTITY' },
    ])
  })

  test('gives every column a non-empty, unique display_name', () => {
    const names = getAnalyzeColumns([
      { display_name: 'Sales', type: 'DOLLAR_AMT' },
      { display_name: 'Sales', type: 'DOLLAR_AMT' },
      { display_name: '  ', title: 'Region', type: 'STRING' },
      { name: 'raw_col', type: 'STRING' },
      { type: 'STRING' },
    ]).map((column) => column.display_name)

    expect(names).toStrictEqual(['Sales', 'Sales (2)', 'Region', 'raw_col', 'Column 5'])
  })
})

describe('buildAnalyzeDatasetRequest', () => {
  const columns = [{ display_name: 'Sales', type: 'DOLLAR_AMT' }]
  const rows = [[1], [2]]

  test('asks the focus as the question, with the query as the dataset context', () => {
    expect(
      buildAnalyzeDatasetRequest({
        focusPrompt: '  growth  ',
        rows,
        columns,
        text: 'total sales',
        interpretation: 'Total sales',
        queryId: 'q_1',
      }),
    ).toStrictEqual({
      question: 'growth',
      datasets: [
        {
          columns,
          rows,
          additional_context: { text: 'total sales', interpretation: 'Total sales', query_id: 'q_1' },
        },
      ],
    })
  })

  test('asks the default question when no focus is typed', () => {
    expect(buildAnalyzeDatasetRequest({ focusPrompt: '   ', rows, columns }).question).toBe(DEFAULT_ANALYZE_QUESTION)
    expect(buildAnalyzeDatasetRequest({ rows, columns }).question).toBe(DEFAULT_ANALYZE_QUESTION)
  })

  test('leaves additional_context out, not null, when there is nothing to put in it', () => {
    const [dataset] = buildAnalyzeDatasetRequest({ rows, columns, text: '', interpretation: undefined }).datasets
    expect(dataset).not.toHaveProperty('additional_context')

    const [withText] = buildAnalyzeDatasetRequest({ rows, columns, text: 'sales' }).datasets
    expect(withText.additional_context).toStrictEqual({ text: 'sales' })
  })
})

describe('getAnalysisSummary', () => {
  test('joins the text items as Markdown paragraphs and leaves tables out', () => {
    const items = [
      { type: 'text', data: { text: '**Monday** had the highest sales.' } },
      { type: 'table', data: { columns: [], rows: [] } },
      { type: 'text', data: { text: '  ' } },
      { type: 'text', data: { text: 'Friday was lowest.\n' } },
    ]
    expect(getAnalysisSummary(items)).toBe('**Monday** had the highest sales.\n\nFriday was lowest.')
  })

  test('is empty when the agent wrote no text', () => {
    expect(getAnalysisSummary([{ type: 'table', data: {} }])).toBe('')
    expect(getAnalysisSummary(undefined)).toBe('')
  })
})

describe('getAnalysisObjectiveUsed', () => {
  test('is the objective asked, trimmed', () => {
    expect(getAnalysisObjectiveUsed('  Find anomalies  ')).toBe('Find anomalies')
  })

  test('is undefined for the default question or nothing, so no objective line shows', () => {
    expect(getAnalysisObjectiveUsed(DEFAULT_ANALYZE_QUESTION)).toBeUndefined()
    expect(getAnalysisObjectiveUsed(` ${DEFAULT_ANALYZE_QUESTION} `)).toBeUndefined()
    expect(getAnalysisObjectiveUsed('')).toBeUndefined()
    expect(getAnalysisObjectiveUsed(undefined)).toBeUndefined()
  })
})

describe('runAutoAnalyze', () => {
  const base = { rows: [[1]], columns: [{ display_name: 'Sales', type: 'DOLLAR_AMT' }], authentication: { a: 1 } }

  test('sends the request and returns the summary and session id', async () => {
    const analyze = jest.fn().mockResolvedValue({
      sessionId: 's_1',
      responseItems: [{ type: 'text', data: { text: 'Up 10%.' } }],
    })

    await expect(runAutoAnalyze({ ...base, focusPrompt: 'trend', analyze })).resolves.toStrictEqual({
      summary: 'Up 10%.',
      sessionId: 's_1',
    })
    expect(analyze).toHaveBeenCalledWith(
      expect.objectContaining({ question: 'trend', authentication: base.authentication }),
    )
  })

  test('passes each streamed status line to onStatus', async () => {
    const onStatus = jest.fn()
    const analyze = jest.fn(async ({ onStatus: report }) => {
      report({ text: 'Reading the dataset…', phase: 'planning' })
      report({ text: 'Writing the summary…', phase: 'answering' })
      return { sessionId: 's_1', responseItems: [{ type: 'text', data: { text: 'Up 10%.' } }] }
    })

    await runAutoAnalyze({ ...base, analyze, onStatus })

    expect(onStatus.mock.calls).toStrictEqual([
      [{ text: 'Reading the dataset…', phase: 'planning' }],
      [{ text: 'Writing the summary…', phase: 'answering' }],
    ])
  })

  test('rejects with the response body, so billing errors are still recognised', async () => {
    const body = {
      message: 'Usage ceiling reached',
      data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' },
    }
    const analyze = jest.fn().mockRejectedValue({ message: body.message, status: 402, responseData: body })

    const error = await runAutoAnalyze({ ...base, analyze }).catch((e) => e)

    expect(error.message).toBe('Usage ceiling reached')
    expect(error.status).toBe(402)
    expect(getMagicWandBillingErrorState(error)).toBe('over_quota')
  })

  test('keeps the session client message when there is no body', async () => {
    const analyze = jest.fn().mockRejectedValue({ message: 'Stream ended without a result' })
    const error = await runAutoAnalyze({ ...base, analyze }).catch((e) => e)
    expect(error.message).toBe('Stream ended without a result')
    expect(getMagicWandBillingErrorState(error)).toBeNull()
  })
})
