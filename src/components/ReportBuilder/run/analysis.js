import { runAutoAnalyze } from '../../../utils/autoAnalyze'
import {
  getMagicWandBillingErrorState,
  MAGIC_WAND_BILLING_GATE_MESSAGES,
} from '../../../hooks/billing/magicWandBillingErrors'
import { STRINGS } from '../strings'

// Asks Auto Analyze to write about one result (model/analysis.js getAnalysisInput), the way an answer's own
// Auto Analyze does: the rows shown and every column, with the question and how it was read. Each call uses one
// Auto Analyze credit, and can't be stopped once sent. Never rejects: { ok: true, text } (Markdown) or
// { ok: false, message, billing? } — billing being 'over_quota' or 'unavailable' when that's why.
// `analyze` stands in for the analyze-dataset request (sessionService analyzeDataset) in tests.
export const runAnalysis = ({ input, focus = '', authentication, analyze }) =>
  runAutoAnalyze({
    focusPrompt: focus,
    rows: input.rows,
    columns: input.columns,
    text: input.text,
    interpretation: input.interpretation,
    queryId: input.queryId,
    authentication,
    ...(analyze && { analyze }),
  }).then(
    ({ summary }) => (summary ? { ok: true, text: summary } : { ok: false, message: STRINGS.analysis.failed }),
    // runAutoAnalyze rejects with the response body: { message, data: { code, outcome } }.
    (error) => {
      const billing = getMagicWandBillingErrorState(error)
      if (billing) {
        return { ok: false, billing, message: MAGIC_WAND_BILLING_GATE_MESSAGES[billing] }
      }
      const detail = typeof error?.message === 'string' ? error.message : ''
      return { ok: false, message: detail ? `${STRINGS.analysis.failed} ${detail}` : STRINGS.analysis.failed }
    },
  )
