import { DEFAULT_DATA_PAGE_SIZE } from 'autoql-fe-utils'
import { CHART_HEIGHT_PX } from '../constants'
import { getTileInitialTableConfigs, getTileLabel } from '../../Dashboard/tileQueryConfig'
import { getTileSupport, resolveTile } from './tiles'
import { filterLocksKey } from './filterLocks'
import { isObject } from './reportSchema'
import {
  computeTotalRow,
  getDisplayOptions,
  getEffectiveDisplay,
  getFilterLabel,
  getInterpretationText,
  getOrderLabel,
  getPrintableColumns,
  getSliceCaption,
  isResultComplete,
} from './dataBlock'

// What a data block shows right now: the latest run, or else what was captured when the block was added
// (block.capture — QueryOutput.captureForReport). The editor, the measurer and the printed pages all render
// from this, so they can't disagree.
//
// state: empty | missing | unsupported | not-run | loading | stale | error | ready, and for a block with no answer
// where AutoQL fills in the data (`fill`): template | filling | unfilled

// The tile's saved date precision and type overrides, applied the way QueryOutput applies them.
const withOverrides = (columns, overrides) =>
  columns.map((col) => {
    const override = overrides?.[col.index]
    if (!override) {
      return col
    }
    return {
      ...col,
      ...(override.type ? { type: override.type } : {}),
      ...(override.precision ? { precision: override.precision } : {}),
    }
  })

const describeSource = (block, found) => {
  const { source } = block
  if (!source) {
    const text = block.capture?.data?.text
    return { title: text || 'Untitled', dashboardName: null, tileTitle: null, query: text }
  }
  if (source.type === 'query') {
    return { title: source.query, dashboardName: null, tileTitle: null, query: source.query }
  }
  const tile = found?.tile
  return {
    title: tile ? getTileLabel(tile) : source.snapshot?.tileTitle || source.snapshot?.query || 'Untitled',
    dashboardName: found?.dashboard?.name ?? source.snapshot?.dashboardName ?? null,
    tileTitle: tile ? getTileLabel(tile) : source.snapshot?.tileTitle ?? null,
    query: tile ? tile.query : source.snapshot?.query,
  }
}

const readyView = ({ block, tile, result, base }) => {
  const { response } = result
  const data = response?.data?.data || {}
  const fetchedRows = Array.isArray(data.rows) ? data.rows : []
  const fetched = fetchedRows.length
  const { countRows } = result
  const pageSize = result.pageSize ?? DEFAULT_DATA_PAGE_SIZE
  const overrides = tile ? getTileInitialTableConfigs(tile, response).columnOverrides : undefined
  const allColumns = withOverrides(Array.isArray(data.columns) ? data.columns : [], overrides)
  // A question has no tile, so nothing orders it: its rows read as "First N".
  const orders = tile?.orders
  const interpretation = getInterpretationText(response)
  // Shown as the block says when its data allows it, else as the tile (or capture) has it.
  const chosen = block.displayType ? getEffectiveDisplay(response, block.displayType) : null
  const display =
    chosen && chosen.displayType === block.displayType ? chosen : getEffectiveDisplay(response, tile?.displayType)
  const displayOptions = display.kind === 'single-value' ? [] : getDisplayOptions(response)

  if (display.kind === 'table') {
    const columns = getPrintableColumns(allColumns, tile)
    const included = Math.min(block.rows, fetched)
    const rows = fetchedRows.slice(0, included)
    const complete = isResultComplete({ included, fetched, countRows, pageSize })
    return {
      ...base,
      state: 'ready',
      kind: 'table',
      displayType: 'table',
      displayOptions,
      interpretation,
      columns,
      rows,
      countRows,
      complete,
      // "AUM, lowest first": named from the response's display names, so only known after a run.
      orderLabel: getOrderLabel(orders, allColumns),
      caption: getSliceCaption({ shown: included, total: countRows, complete, orders, columns: allColumns }),
      total: computeTotalRow({ rows, columns, aggConfig: tile?.aggConfig, complete }),
      // Only a full-width table may flow across pages; anything beside it has to stay whole.
      split: block.width === 'full',
    }
  }

  if (display.kind === 'single-value') {
    const [column = allColumns[0]] = getPrintableColumns(allColumns, tile)
    return {
      ...base,
      state: 'ready',
      kind: 'single-value',
      interpretation,
      column,
      value: fetchedRows[0]?.[column?.index ?? 0],
    }
  }

  const complete = isResultComplete({ included: fetched, fetched, countRows, pageSize })
  return {
    ...base,
    // Drawn with the settings it came with: the live tile's, or those captured with the answer.
    tile,
    state: 'ready',
    kind: 'chart',
    displayType: display.displayType,
    displayOptions,
    interpretation,
    response,
    height: block.width === 'half' ? CHART_HEIGHT_PX.half : CHART_HEIGHT_PX.full,
    rowCount: fetched,
    countRows,
    complete,
    caption: getSliceCaption({ shown: fetched, total: countRows, complete, orders, columns: allColumns }),
  }
}

export const isCapture = (capture) =>
  !!capture && typeof capture === 'object' && Array.isArray(capture.data?.rows) && Array.isArray(capture.data?.columns)

// A Data block that asks a question: its source is a question that isn't blank. A dashboard tile's block keeps what
// its dashboard showed.
export const asksQuestion = (block) =>
  block?.type === 'data' &&
  block.source?.type === 'query' &&
  typeof block.source.query === 'string' &&
  !!block.source.query.trim()

// How an answer added with "Add to Report…" from the Query view was asked, kept with it (`capture.askedWith`, which
// captureReportBlock makes): the filter lock it was asked with, and whether the Query view showed more than its
// question's answer, its rows filtered (by the table's filters or a drilldown) or its columns changed (added or
// renamed). Null for an answer added before that was kept (RW-409).
export const askedWithOf = (block) => {
  const asked = block?.capture?.askedWith
  return isObject(asked) && Array.isArray(asked.sessionFilterLocks) ? asked : null
}

// Whether Rerun can ask a block's question again: Rerun asks only the question, with the report's filter lock. It can
// for a question asked in the builder or by a report made from a template (askedHere), and for one with no answer
// yet. An answer added from the Query view can be rerun only when the report knows how it was asked there, and the
// question alone gives that answer: a drilldown, the table's filters, or columns added there would be lost (RW-409).
export const canRerun = (block) => {
  if (!asksQuestion(block)) {
    return false
  }
  if (block.askedHere || !isCapture(block.capture)) {
    return true
  }
  const asked = askedWithOf(block)
  return !!asked && !asked.filtered && !asked.columnsChanged
}

// Why an answer added from the Query view can't be rerun: 'shaped' when it was filtered, drilled into or given other
// columns there, 'unknown' when it was added before how it was asked was kept. Null for any block that can be rerun,
// or that doesn't ask a question.
export const whyNoRerun = (block) => {
  if (!asksQuestion(block) || canRerun(block)) {
    return null
  }
  return askedWithOf(block) ? 'shaped' : 'unknown'
}

// The filter lock an answer added from the Query view was asked with ([] for none), when it isn't the report's
// (`reportLocks`): Rerun would ask it with the report's. Null when they're the same, when that isn't known, and for a
// question asked in the builder, which is asked with the report's lock (RW-409).
export const otherLockOf = (block, reportLocks) => {
  const asked = !block?.askedHere && isCapture(block?.capture) ? askedWithOf(block) : null
  if (!asked || filterLocksKey(asked.sessionFilterLocks) === filterLocksKey(reportLocks)) {
    return null
  }
  return asked.sessionFilterLocks
}

// A capture's settings as a tile: the view config QueryOutput had, plus the table's captured column order,
// visibility and sort, which already put frozen columns first.
const captureTile = (capture) => {
  const config = capture.config || {}
  const columns = capture.data.columns
  const indices = capture.table?.columnIndices
  let { columnVisibility } = config
  let columnOrder
  if (Array.isArray(indices) && indices.length) {
    const shown = new Set(indices)
    columnVisibility = {}
    columns.forEach((col, i) => {
      if (col?.name) {
        columnVisibility[col.name] = shown.has(i)
      }
    })
    columnOrder = indices.map((i) => columns[i]?.name).filter(Boolean)
  }
  return {
    ...config,
    displayType: capture.displayType,
    columnVisibility,
    columnOrder,
    frozenColumns: undefined,
    orders: capture.table ? capture.table.sort : config.orders,
  }
}

// The chart as the block has it: axes (`dataConfig`) and aggregation (`aggConfig`) chosen in the builder with
// the chart's own axis selectors win over the tile's or the capture's. A choice the data no longer fits is set
// right by QueryOutput when it's drawn.
const withChartChoices = (tile, block) =>
  block?.dataConfig || block?.aggConfig
    ? {
        ...(tile || {}),
        ...(block.dataConfig ? { dataConfig: block.dataConfig } : {}),
        ...(block.aggConfig ? { aggConfig: block.aggConfig } : {}),
      }
    : tile

// One result object per capture, so what a chart is drawn from keeps its identity across edits elsewhere.
const captureResults = new WeakMap()
const captureResult = (capture) => {
  if (!captureResults.has(capture)) {
    captureResults.set(capture, {
      status: 'success',
      response: { data: { reference_id: '1.1.200', data: { display_type: 'data', ...capture.data } } },
      countRows: typeof capture.data.count_rows === 'number' ? capture.data.count_rows : null,
      tile: captureTile(capture),
    })
  }
  return captureResults.get(capture)
}

// `requestKey` is what the block would fetch now; `running` says a run in flight is fetching exactly that. `fill` is
// { state, error } where AutoQL fills in the report's data (ReportBuilder's dataFill): `error` says why it couldn't
// fill this block.
export const getDataBlockView = ({ block, tileIndex, result, requestKey, running = false, fill }) => {
  const { source } = block || {}
  const capture = isCapture(block?.capture) ? block.capture : null
  if (!source && !capture) {
    return { state: 'empty' }
  }

  const found = source?.type === 'tile' ? resolveTile(tileIndex || {}, source) : null
  const tile = found?.tile
  const base = {
    ...describeSource(block, found),
    sourceType: source?.type,
    // A question Rerun can ask (again), with an answer yet or not (canRerun).
    rerunnable: canRerun(block),
    tile,
    dashboard: found?.dashboard,
  }

  // What was captured stands on its own — even if its tile has since been removed — until a run replaces it.
  const ran = !!result && result.requestKey === requestKey && result.status === 'success'
  if (capture && !ran && !running) {
    const captured = captureResult(capture)
    // Its settings are the captured ones, not the live tile's, for everything that reads the view.
    const capturedTile = withChartChoices(captured.tile, block)
    return readyView({
      block,
      tile: capturedTile,
      result: captured,
      base: {
        ...base,
        tile: capturedTile,
        capturedAt: capture.capturedAt,
        filterLabel: getFilterLabel(capture.table?.filters, capture.data.columns),
      },
    })
  }

  // No answer yet, in a template ('template'), while AutoQL fills in the report's data ('filling'), or once it has,
  // which says why it couldn't fill this one ('unfilled').
  if (fill?.state && !result && !running) {
    if (fill.state === 'template' || fill.state === 'filling') {
      return { ...base, state: fill.state }
    }
    if (fill.error) {
      return { ...base, state: 'unfilled', reason: fill.error.reason, message: fill.error.message }
    }
  }

  if (source?.type === 'tile') {
    if (!found) {
      return { ...base, state: 'missing' }
    }
    const support = getTileSupport(tile)
    if (!support.supported) {
      return { ...base, state: 'unsupported', reason: support.reason, displayType: tile.displayType }
    }
  }

  if (!result) {
    return { ...base, state: running ? 'loading' : 'not-run' }
  }
  if (result.requestKey !== requestKey) {
    // Changed since it ran: the old data isn't what the block now asks for.
    return { ...base, state: running ? 'loading' : 'stale' }
  }
  if (result.status === 'cancelled') {
    return { ...base, state: 'not-run' }
  }
  if (result.status === 'error') {
    return { ...base, state: 'error', error: result.error }
  }
  return readyView({ block, tile: withChartChoices(tile, block), result, base })
}
