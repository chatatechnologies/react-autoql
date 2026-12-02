import { v4 as uuid } from 'uuid'
import { getQuerySelectableJoinColumns } from 'autoql-fe-utils'

// The platform files every composite alert under this project.
export const COMPOSITE_PROJECT_ID = 'composite'

// Words that say nothing about what a column holds. Without this, "advisor_name" and
// "household_name" would look related just because both end in "name".
const GENERIC_TOKENS = ['name', 'id', 'number', 'no', 'num', 'code', 'key']

export const isCompositeAlert = (dataAlert) =>
  String(dataAlert?.evaluation_mode ?? '').toUpperCase() === 'COMPOSITE' ||
  dataAlert?.project?.id === COMPOSITE_PROJECT_ID

/**
 * A combined ("chained") composite links two saved alerts, so every term is a DATA_ALERT.
 * A custom filtered alert is a composite too, but its second term is a DATA value, and it
 * has its own editor (CustomFilteredAlertModal).
 */
export const isChainedCompositeAlert = (dataAlert) => {
  const expression = dataAlert?.expression
  if (!isCompositeAlert(dataAlert) || !Array.isArray(expression) || expression.length < 2) {
    return false
  }

  return expression.every((term) => String(term?.term_type ?? '').toUpperCase() === 'DATA_ALERT')
}

export const getAlertProjectId = (dataAlert) => dataAlert?.project?.id || dataAlert?.projects?.[0]?.id

/** The question an ordinary alert asks, for showing next to its title. */
export const getAlertQueryText = (dataAlert) => {
  const expression = Array.isArray(dataAlert?.expression) ? dataAlert.expression : []
  const queryTerm = expression.find((term) => String(term?.term_type ?? '').toUpperCase() === 'QUERY')
  return typeof queryTerm?.term_value === 'string' ? queryTerm.term_value : ''
}

/**
 * Reads the two alerts and their match columns out of a saved combined alert.
 * Returns null for anything that isn't one.
 */
export const parseCombinedAlert = (dataAlert) => {
  if (!isChainedCompositeAlert(dataAlert)) {
    return null
  }

  const [first, second] = dataAlert.expression
  return {
    firstAlertId: first.term_value,
    secondAlertId: second.term_value,
    firstProjectId: first.project_id,
    secondProjectId: second.project_id,
    firstJoinColumn: first.join_columns?.[0],
    secondJoinColumn: second.join_columns?.[0],
  }
}

const getResultData = (queryResponse) => queryResponse?.data?.data ?? {}

const tokenize = (text) =>
  String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !GENERIC_TOKENS.includes(token))

const getColumnLabel = (column) => column?.display_name || column?.name || ''

const tokenSimilarity = (columnA, columnB) => {
  const tokensA = new Set(tokenize(`${columnA.name} ${getColumnLabel(columnA)}`))
  const tokensB = new Set(tokenize(`${columnB.name} ${getColumnLabel(columnB)}`))
  if (!tokensA.size || !tokensB.size) {
    return 0
  }

  let shared = 0
  tokensA.forEach((token) => {
    if (tokensB.has(token)) {
      shared++
    }
  })
  return shared / Math.min(tokensA.size, tokensB.size)
}

// Values the way the composite-alerts service compares them: as text, with empty values
// never matching anything.
const toMatchValue = (value) => (value === null || value === undefined || value === '' ? undefined : String(value))

const getMatchableColumns = (queryResponse) => {
  const columns = getResultData(queryResponse).columns ?? []
  return getQuerySelectableJoinColumns(columns).map((column) => ({
    ...column,
    index: columns.findIndex((candidate) => candidate.name === column.name),
  }))
}

const getColumnValues = (queryResponse, index) =>
  (getResultData(queryResponse).rows ?? []).map((row) => toMatchValue(row?.[index]))

// Share of rows with a distinct value. 1 means the column identifies each row, like an ID.
// undefined when there are no rows to judge by.
const getUniqueness = (values) => {
  const present = values.filter((value) => value !== undefined)
  return present.length ? new Set(present).size / present.length : undefined
}

const sameText = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase()

/**
 * Ranks the column pairs two alerts could be matched on, best first.
 *
 * Only text columns can be matched (the same rule the portal uses). A pair scores higher when
 * the columns share a name or a label, when their values look like IDs (one row each), and
 * when the latest results already share values. Pairs that plainly hold different things -
 * different words and no shared values - are left out, so the list only offers sensible choices.
 *
 * Each pair: { key, columnA, columnB, label, isUnique, hasOverlap, score }. isUnique is
 * undefined when either result has no rows to judge by.
 *
 * keepKey (the chosen or saved "columnA|columnB" pair) is kept however it ranks, as long as both
 * columns can still be matched. When they can't, it's left out, and the modal asks for a new
 * pair instead of swapping one in.
 */
export const getSuggestedJoinColumnPairs = (queryResponseA, queryResponseB, { keepKey } = {}) => {
  const columnsA = getMatchableColumns(queryResponseA)
  const columnsB = getMatchableColumns(queryResponseB)
  const pairs = []

  columnsA.forEach((columnA) => {
    const valuesA = getColumnValues(queryResponseA, columnA.index)
    const presentA = new Set(valuesA.filter((value) => value !== undefined))
    const uniquenessA = getUniqueness(valuesA)

    columnsB.forEach((columnB) => {
      const valuesB = getColumnValues(queryResponseB, columnB.index)
      const overlap = valuesB.filter((value) => value !== undefined && presentA.has(value)).length
      const sameName = sameText(columnA.name, columnB.name)
      const sameLabel = sameText(getColumnLabel(columnA), getColumnLabel(columnB))
      const similarity = tokenSimilarity(columnA, columnB)

      const key = `${columnA.name}|${columnB.name}`
      if (key !== keepKey && !sameName && !sameLabel && !overlap && similarity < 0.5) {
        return
      }

      const uniquenessB = getUniqueness(valuesB)
      const isUnique =
        uniquenessA === undefined || uniquenessB === undefined ? undefined : uniquenessA > 0.999 && uniquenessB > 0.999

      pairs.push({
        key,
        columnA,
        columnB,
        label: sameLabel ? getColumnLabel(columnA) : `${getColumnLabel(columnA)} ↔ ${getColumnLabel(columnB)}`,
        isUnique,
        hasOverlap: overlap > 0,
        score:
          (sameName ? 4 : 0) +
          (sameLabel ? 2 : 0) +
          similarity * 2 +
          (uniquenessA ?? 0) +
          (uniquenessB ?? 0) +
          (overlap > 0 ? 1 : 0),
      })
    })
  })

  return pairs.sort((a, b) => b.score - a.score)
}

/**
 * Estimates what the combined alert would return right now, from each alert's latest results.
 *
 * Mirrors the composite-alerts service's INTERSECTS: the first alert's rows whose match value
 * also appears in the second alert, with only the first alert's columns. It is an estimate - the
 * service only combines results that are both still fresh, and previews can be cut short.
 */
export const getIntersectionPreview = (queryResponseA, queryResponseB, pair) => {
  const dataA = getResultData(queryResponseA)
  const rowsA = dataA.rows ?? []
  const rowsB = getResultData(queryResponseB).rows ?? []
  const preview = {
    columns: dataA.columns ?? [],
    rows: [],
    matchCount: 0,
    rowCountA: rowsA.length,
    rowCountB: rowsB.length,
  }

  if (!pair) {
    return preview
  }

  const valuesB = new Set(rowsB.map((row) => toMatchValue(row?.[pair.columnB.index])).filter((v) => v !== undefined))
  preview.rows = rowsA.filter((row) => {
    const value = toMatchValue(row?.[pair.columnA.index])
    return value !== undefined && valuesB.has(value)
  })
  preview.matchCount = new Set(preview.rows.map((row) => toMatchValue(row[pair.columnA.index]))).size
  return preview
}

// The only statuses the update API takes. A composite's own status is IDLE.
const UPDATABLE_STATUSES = ['ACTIVE', 'INACTIVE']

/**
 * The data alert to save for two alerts and a match pair - the shape the composite-alerts
 * service expects: the first term carries the operator (INTERSECTS) and the last term
 * TERMINATOR.
 *
 * Editing starts from the saved alert and replaces only what this modal edits (title, message
 * and expression, keeping the term ids). The whole alert goes out as a PUT, so everything else
 * it stores goes back unchanged. The exception is a status the update API doesn't take, such
 * as a composite's IDLE, which is left out.
 */
export const buildCombinedAlert = ({ firstAlert, secondAlert, pair, title, message = '', currentDataAlert }) => {
  const termIds = Array.isArray(currentDataAlert?.expression) ? currentDataAlert.expression.map((term) => term?.id) : []

  const saved = currentDataAlert?.id ? { ...currentDataAlert } : null
  if (saved && !UPDATABLE_STATUSES.includes(String(saved.status ?? '').toUpperCase())) {
    delete saved.status
  }

  return {
    ...(saved ?? { notification_type: 'EVENT', evaluation_mode: 'COMPOSITE', reset_period: null, projects: [] }),
    title: String(title ?? '').trim(),
    message: message ?? '',
    expression: [
      {
        id: termIds[0] || uuid(),
        term_type: 'DATA_ALERT',
        condition: 'INTERSECTS',
        term_value: firstAlert.id,
        project_id: getAlertProjectId(firstAlert),
        join_columns: [pair.columnA.name],
      },
      {
        id: termIds[1] || uuid(),
        term_type: 'DATA_ALERT',
        condition: 'TERMINATOR',
        term_value: secondAlert.id,
        project_id: getAlertProjectId(secondAlert),
        join_columns: [pair.columnB.name],
      },
    ],
  }
}
