import _cloneDeep from 'lodash.clonedeep'

/**
 * Deep-clone a query response, but keep its `rows` by reference.
 *
 * Every response used to be held several times over: the message keeps one, the
 * QueryOutput that renders it deep-clones a second, and Tabulator deep-clones a
 * third. Rows are all but the entirety of that weight, and with eight session tabs
 * of history the copies are what the browser feels.
 *
 * The clone exists to protect the caller's response from the edits QueryOutput makes
 * to `columns`, `fe_req` and `available_selects` — none of which touch `rows`, which
 * is only ever read or wholesale reassigned. So the envelope is still copied and the
 * rows are shared: the isolation that was actually being relied on survives, and the
 * bytes do not multiply.
 *
 * If you ever need to mutate a row in place, clone that row first — or use
 * `_cloneDeep` here instead and say why.
 */
export const cloneResponseSharingRows = (response) => {
  const rows = response?.data?.data?.rows

  if (!Array.isArray(rows)) {
    return _cloneDeep(response)
  }

  // Cloning a response whose rows have been swapped for an empty array walks
  // everything except the rows; putting the original array back afterwards shares it.
  // The input is never mutated, not even briefly.
  const clone = _cloneDeep({
    ...response,
    data: { ...response.data, data: { ...response.data.data, rows: [] } },
  })

  clone.data.data.rows = rows

  return clone
}

// How many rows a truncated answer keeps, so the message still reads as an answer when
// you scroll back past it.
export const PREVIEW_ROW_COUNT = 10

/**
 * Drop a response's rows to a preview, keeping everything needed to fetch them again.
 *
 * An answer far enough back in the history is worth keeping on screen but not worth
 * keeping in memory - a few thousand rows sit in the message, in QueryOutput's copy and
 * in Tabulator's, times eight session tabs. This slices the rows and leaves the rest of
 * the envelope alone.
 *
 * What survives is not arbitrary: `QueryOutput.queryFn` rebuilds the request from
 * `fe_req` (and `runDrilldown` from the query id), so dropping either would make the
 * answer unrecoverable rather than merely truncated. `columns` keeps the table
 * rendering, and `count_rows` is how the notice knows what it is hiding.
 *
 * Returns the response unchanged when there is nothing worth truncating, so callers can
 * apply it unconditionally.
 */
export const withPreviewRows = (response, previewRowCount = PREVIEW_ROW_COUNT) => {
  const rows = response?.data?.data?.rows

  if (!Array.isArray(rows) || rows.length <= previewRowCount) {
    return response
  }

  return {
    ...response,
    data: {
      ...response.data,
      data: {
        ...response.data.data,
        rows: rows.slice(0, previewRowCount),
        // The true size of the answer, which `rows.length` no longer tells us. Only set
        // if the response didn't already carry a count - a data-limited answer's
        // count_rows is the real total and must not be overwritten with the page size.
        count_rows: response.data.data.count_rows ?? rows.length,
      },
    },
  }
}

/**
 * How many rows a response is holding, for deciding whether truncating it is worth the
 * round-trip it will cost to get them back.
 */
export const getResponseRowCount = (response) => {
  const rows = response?.data?.data?.rows
  return Array.isArray(rows) ? rows.length : 0
}

/**
 * The query id to drill down on, export, and hand on to anything that reuses the answer.
 *
 * A cached dashboard run's own `query_id` has no stored post-processor request, so
 * drilling down or exporting on it fails (1.1.572). Its response names the tile's saved
 * query as `drilldown_query_id`, which wins; then the `queryId` a tile pins its
 * QueryOutput to; then the answer's own id.
 */
export const getPinnedQueryId = (queryResponse, pinnedQueryId, answerQueryId) =>
  queryResponse?.data?.data?.drilldown_query_id || pinnedQueryId || answerQueryId || queryResponse?.data?.data?.query_id

/**
 * Is this an answer made in the browser from several data sources' answers, as a combined dashboard tile shows
 * (Dashboard/combineTile.js), rather than one query's?
 *
 * Its query id is made up, so nothing can be asked of the server about it: its table sorts and filters in the
 * browser, its CSV is built from the rows on screen, and report a problem, data alerts and the summary are left off.
 */
export const isCombinedResponse = (response) => !!response?.data?.data?.combined

/**
 * Does a query response carry an answer we can act on?
 *
 * The backend returns HTTP 200 for a lot of non-answers, so "did the request
 * succeed" is not the same question. All three of these arrive as ordinary
 * response messages:
 *
 *   - a service error   `{ data: {}, message: 'Internal Service Error: …', reference_id: '1.1.555' }`
 *   - a validation miss `{ data: {}, message: '…', reference_id: '1.1.4xx' }`
 *   - a "Did you mean"  `{ data: { items: [...] }, reference_id: '1.1.2xx' }`
 *
 * None of them has columns or rows, so anything that operates on the answer's
 * data (custom toolbar options such as the webapp's "Add to Dashboard...")
 * must not be offered for them.
 *
 * A zero-row answer is deliberately NOT dataless: `{ display_type: 'data',
 * columns: [...], rows: [] }` is a real answer that happens to match nothing
 * today, and it stays a legitimate dashboard tile.
 *
 * Cousin: `isResponseFailed` in `components/Dashboard/Dashboard.js` answers a
 * different question ("is this tile broken?") and so treats a missing response
 * as fine rather than dataless. Keep the two in mind together when the
 * reference-id contract changes.
 */
export const isDatalessResponse = (response) => {
  if (!response) {
    return true
  }

  // Transport-level failures (401 and friends) reach ChatMessage with a status
  // but no usable body.
  if (typeof response.status === 'number' && (response.status < 200 || response.status >= 300)) {
    return true
  }

  const body = response.data
  if (!body || typeof body !== 'object') {
    return true
  }

  // `reference_id` is `<major>.<minor>.<code>`, where `code` mirrors an HTTP
  // status. Anything outside 2xx — including an unparseable id — is an error
  // envelope. Responses with no `reference_id` at all (fixtures, hand-built
  // responses) are judged on their payload alone.
  if (body.reference_id !== undefined && body.reference_id !== null && body.reference_id !== '') {
    const code = Number(String(body.reference_id).split('.')[2])
    if (!(code >= 200 && code < 300)) {
      return true
    }
  }

  const data = body.data
  if (!data || typeof data !== 'object') {
    return true
  }

  // Suggestion list ("Did you mean:") — a prompt for another query, not data.
  if (Array.isArray(data.items)) {
    return true
  }

  return Object.keys(data).length === 0
}
