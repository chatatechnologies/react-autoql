import { analyzeDataset } from '../components/AgentMessenger/sessionService'

// Auto Analyze runs as an analyze-dataset session: the answer's rows go in as the
// session's one dataset, and the agent's text comes back as the summary shown today.
// Follow-ups aren't offered yet, so the session id is returned but not used.

// The API needs a question. With no focus typed, this asks for the general analysis
// the old summary endpoint gave.
export const DEFAULT_ANALYZE_QUESTION = 'Analyze this data and summarize the key insights.'

// The analysis objective to show above a summary: none when the default question was sent,
// since that's just the general analysis and not something the user asked for.
export const getAnalysisObjectiveUsed = (objective) => {
  const trimmed = typeof objective === 'string' ? objective.trim() : ''
  return trimmed && trimmed !== DEFAULT_ANALYZE_QUESTION ? trimmed : undefined
}

// The column fields the API reads. Anything else is ignored by the server, and custom
// columns can carry functions and other things that don't belong in a request.
const COLUMN_FIELDS = ['type', 'precision', 'dow_style', 'is_sensitive', 'is_name_sensitive']

// display_name is required, non-empty and unique within a dataset. Columns are sent
// in the rows' order, hidden ones included, so every row value keeps its column.
export const getAnalyzeColumns = (columns = []) => {
  const used = new Set()

  return columns.map((column, index) => {
    const base =
      [column?.display_name, column?.title, column?.name]
        .find((name) => typeof name === 'string' && name.trim())
        ?.trim() || `Column ${index + 1}`

    let displayName = base
    for (let n = 2; used.has(displayName); n++) {
      displayName = `${base} (${n})`
    }
    used.add(displayName)

    const analyzeColumn = { display_name: displayName }
    COLUMN_FIELDS.forEach((field) => {
      // Missing stays missing (is_sensitive especially: it must not become false).
      if (column?.[field] !== undefined && column?.[field] !== null) {
        analyzeColumn[field] = column[field]
      }
    })
    return analyzeColumn
  })
}

// Leaves out empty fields, and the whole object when none are left: the API wants it
// absent rather than null.
const getAdditionalContext = ({ text, interpretation, queryId }) => {
  const context = {}
  if (typeof text === 'string' && text.trim()) context.text = text
  if (typeof interpretation === 'string' && interpretation.trim()) context.interpretation = interpretation
  if (queryId) context.query_id = queryId
  return Object.keys(context).length ? context : undefined
}

export const buildAnalyzeDatasetRequest = ({ focusPrompt, rows, columns, text, interpretation, queryId }) => {
  const dataset = { columns: getAnalyzeColumns(columns), rows: rows ?? [] }
  const additionalContext = getAdditionalContext({ text, interpretation, queryId })
  if (additionalContext) {
    dataset.additional_context = additionalContext
  }

  return {
    question: (focusPrompt || '').trim() || DEFAULT_ANALYZE_QUESTION,
    datasets: [dataset],
  }
}

// The summary is the agent's text items as one Markdown document. Table items are
// left out: the summary renders Markdown without table support, and the old summary
// never had tables.
export const getAnalysisSummary = (responseItems = []) =>
  responseItems
    .filter((item) => item?.type === 'text' && typeof item?.data?.text === 'string' && item.data.text.trim())
    .map((item) => item.data.text.trim())
    .join('\n\n')

/**
 * Resolves { summary, sessionId }; summary is '' when the agent wrote no text.
 *
 * onStatus gets each status line the agent streams while it works ({ text, phase }),
 * the same lines the data agent shows ("Fetching data…").
 *
 * Rejects with the error response's body spread out ({ message, data: { code, outcome } }
 * when the server sends one), the shape the old summary endpoint rejected with, so
 * getMagicWandBillingErrorState and each caller's `error.message` keep working.
 */
export const runAutoAnalyze = async ({
  focusPrompt,
  rows,
  columns,
  text,
  interpretation,
  queryId,
  authentication,
  signal,
  onStatus,
  analyze = analyzeDataset,
}) => {
  const { question, datasets } = buildAnalyzeDatasetRequest({
    focusPrompt,
    rows,
    columns,
    text,
    interpretation,
    queryId,
  })

  try {
    const result = await analyze({ question, datasets, authentication, signal, onStatus })
    return { summary: getAnalysisSummary(result?.responseItems), sessionId: result?.sessionId ?? null }
  } catch (error) {
    const body = error?.responseData && typeof error.responseData === 'object' ? error.responseData : {}
    throw {
      ...body,
      message: error?.message || body.message,
      status: error?.status,
      isCancelled: !!error?.isCancelled,
    }
  }
}
