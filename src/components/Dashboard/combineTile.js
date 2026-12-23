import { v4 as uuid } from 'uuid'
import { isColumnDateType, isColumnNumberType, transformQueryResponse } from 'autoql-fe-utils'

import { isCombinedResponse } from '../../js/responseUtils'

// A combined tile asks its question on two or more data sources (projects), lines the answers up column by column
// and stacks their rows with a column naming each row's source. One set of stacked rows gives the total, the split by
// source, or a side-by-side table. The tile saves how in a `combine` spec next to its query:
//
//   combine: {
//     version: 1,
//     sources: [{ projectId, label }, ...],                  two or more; the tile's own project is usually one
//     columns: [                                             optional: without it, columns pair by role and type
//       { as: 'Asset class', role: 'group', from: { <projectId>: <column name or display name>, ... } },
//       { as: 'Market value', role: 'measure', total: 'sum', from: { ... } },
//     ],
//     rename: { 'Asset class': { Equities: 'Equity' } },     optional value renames, per combined column
//     sourceColumn: 'Source',                                optional name of the column naming each row's source
//     view: 'source',                                        'total', 'source' or 'table'; without one, each answer
//                                                            opens on the view that suits it (getOpeningView)
//   }
//
// Everything here is pure. DashboardTile runs the queries and draws what this returns.

export const COMBINE_VIEW_TOTAL = 'total'
export const COMBINE_VIEW_SOURCE = 'source'
export const COMBINE_VIEW_TABLE = 'table'
export const COMBINE_VIEWS = [COMBINE_VIEW_TOTAL, COMBINE_VIEW_SOURCE, COMBINE_VIEW_TABLE]
export const COMBINE_VIEW_LABELS = {
  [COMBINE_VIEW_TOTAL]: 'Total',
  [COMBINE_VIEW_SOURCE]: 'By source',
  [COMBINE_VIEW_TABLE]: 'Table',
}

const DEFAULT_SOURCE_COLUMN = 'Source'
const SUCCESS_REFERENCE_ID = '1.1.210'
export const ROLE_GROUP = 'group'
export const ROLE_MEASURE = 'measure'
// A column that is neither: a list's text or dates, which stack but never add up
export const ROLE_DETAIL = 'detail'
const ROLES = [ROLE_GROUP, ROLE_MEASURE, ROLE_DETAIL]
const NON_ADDITIVE_TYPES = new Set(['PERCENT', 'RATIO'])
// An average, median, minimum or maximum of an amount is typed like a sum of it; its SQL or its label says which
const NON_ADDITIVE_NAME = /\b(avg|average|mean|median|min|minimum|max|maximum|stddev)\b/i

const isNil = (value) => value === null || value === undefined

// ['a', 'b', 'c'] as 'a, b and c'
export const joinWords = (words) =>
  words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? ''

export const projectIdsEqual = (a, b) => !isNil(a) && !isNil(b) && `${a}` === `${b}`

// A project id as a key: ids come as strings or numbers
export const projectKey = (projectId) => `${projectId}`

const normalize = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase()

// The tile's combine spec, cleaned up, or null when the tile isn't combined (fewer than two sources).
// projectSelectList names a source the spec gives no label.
export const getCombineSpec = (tile, { projectSelectList } = {}) => {
  const spec = tile?.combine
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return null
  }

  const sources = []
  const specSources = Array.isArray(spec.sources) ? spec.sources : []
  specSources.forEach((source) => {
    const projectId = source?.projectId
    if (isNil(projectId) || `${projectId}` === '' || sources.some((s) => projectIdsEqual(s.projectId, projectId))) {
      return
    }
    const listed = projectSelectList?.find((project) => projectIdsEqual(project.projectId, projectId))
    let label = source.label || listed?.displayName || `${projectId}`
    // Each row is told apart by its source's label, so two sources can't share one
    if (sources.some((s) => s.label === label)) {
      label = `${label} (${projectId})`
    }
    sources.push({ projectId, label })
  })

  if (sources.length < 2) {
    return null
  }

  return {
    version: spec.version ?? 1,
    sources,
    columns: (Array.isArray(spec.columns) ? spec.columns : []).filter((column) => column?.as),
    rename: spec.rename && typeof spec.rename === 'object' ? spec.rename : {},
    sourceColumn: spec.sourceColumn || DEFAULT_SOURCE_COLUMN,
    view: COMBINE_VIEWS.includes(spec.view) ? spec.view : COMBINE_VIEW_SOURCE,
  }
}

// The project a combined tile runs through its own query (the tile query and its stored answer): the tile's own
// project, else the dashboard's. Each other source runs as a plain query with its own token.
export const getOwnCombineProjectId = ({ spec, tileProjectId, defaultProjectId }) => {
  const own = tileProjectId ?? defaultProjectId
  if (!isNil(own) && `${own}` !== '') {
    return own
  }
  return spec?.sources?.[0]?.projectId
}

const getReferenceNumber = (response) => Number(String(response?.data?.reference_id ?? '').split('.')[2])

// Whether a source answered with data the tile can line up: a 2xx answer with columns and rows (no rows is an answer)
export const isDataAnswer = (response) => {
  const referenceNumber = getReferenceNumber(response)
  return (
    referenceNumber >= 200 &&
    referenceNumber < 300 &&
    Array.isArray(response?.data?.data?.columns) &&
    Array.isArray(response?.data?.data?.rows)
  )
}

// Whether the answer holds fewer rows than the query found, so its figures are partial
const isIncomplete = (response) => {
  const data = response?.data?.data
  return Number(data?.count_rows) > (data?.rows?.length ?? 0)
}

// Why a source has no answer, as a short phrase for the tile's note. `unknown` is what it says when the source gave no
// reason.
export const getFailureReason = (response, unknown = "it didn't answer") => {
  const message = response?.data?.message || response?.message
  const referenceId = response?.data?.reference_id
  if (!message && !referenceId) {
    return unknown
  }
  const text = String(message || 'it returned an error').split(':')[0]
  return referenceId ? `${text} (${referenceId})` : text
}

const getColumnRole = (column) => {
  if (column?.groupable) {
    return ROLE_GROUP
  }
  if (isColumnNumberType(column)) {
    return ROLE_MEASURE
  }
  return ROLE_DETAIL
}

const getColumnKind = (column) => {
  const role = getColumnRole(column)
  if (role === ROLE_MEASURE) {
    return ROLE_MEASURE
  }
  return isColumnDateType(column) ? 'date' : 'text'
}

const getVisibleColumns = (columns = []) =>
  columns.map((column, index) => ({ column, index })).filter(({ column }) => !!column && column.is_visible !== false)

export const columnNames = (column) => [column?.name, column?.display_name, column?.alt_name].filter(Boolean)

export const findColumnIndex = (columns = [], name) =>
  columns.findIndex((column) => columnNames(column).some((columnName) => normalize(columnName) === normalize(name)))

const getWords = (column) =>
  new Set(
    normalize(column?.display_name || column?.name)
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  )

// How alike two columns' labels are, from 0 to 1: the share of their words they have in common
const getSimilarity = (a, b) => {
  const wordsA = getWords(a)
  const wordsB = getWords(b)
  let shared = 0
  wordsA.forEach((word) => {
    if (wordsB.has(word)) {
      shared += 1
    }
  })
  return shared / Math.max(1, new Set([...wordsA, ...wordsB]).size)
}

// Pairs each of the first answer's columns of one role with one of another answer's of the same kind (text, date or
// number): the most alike by label, else the next in order. A column with no partner is paired with undefined.
const pairByRole = (referenceItems, otherItems) => {
  const used = new Set()
  return referenceItems.map((reference) => {
    let best
    let bestScore = -1
    otherItems.forEach((item, i) => {
      if (used.has(i) || getColumnKind(item.column) !== getColumnKind(reference.column)) {
        return
      }
      const score = getSimilarity(reference.column, item.column)
      if (score > bestScore) {
        best = i
        bestScore = score
      }
    })
    if (best === undefined) {
      return undefined
    }
    used.add(best)
    return otherItems[best]
  })
}

// Whether every source's column is an amount or a count, not a percentage, a ratio or an average
const areAddable = (columns) =>
  !columns.some(
    (column) => NON_ADDITIVE_TYPES.has(column.type) || columnNames(column).some((name) => NON_ADDITIVE_NAME.test(name)),
  )

const isAdditive = ({ role, total, columns }) => {
  if (role !== ROLE_MEASURE) {
    return false
  }
  return total ? total === 'sum' || total === 'count' : areAddable(columns)
}

// Whether only a number's types keep it from adding up (a dollar amount in one source, a count in another), so the
// spec's `total` can say that it does
export const canBeAddedUp = (pair) => !!pair.typesDiffer && areAddable(pair.columns)

const describeRoles = (items) =>
  ROLES.map((role) => {
    const count = items.filter(({ column }) => getColumnRole(column) === role).length
    if (!count) {
      return undefined
    }
    const noun = { [ROLE_GROUP]: 'group-by', [ROLE_MEASURE]: 'number', [ROLE_DETAIL]: 'list column' }[role]
    return `${count} ${noun}${count === 1 ? '' : 's'}`
  }).filter(Boolean)

// Measures whose types differ (a dollar amount against a count) don't add up either, unless the spec's `total` says so
const markTypesThatDiffer = (pairs) => {
  pairs.forEach((pair) => {
    if (pair.role === ROLE_MEASURE && new Set(pair.columns.map((column) => column.type)).size > 1) {
      pair.typesDiffer = true
      pair.additive = pair.additive && !!pair.totalGiven
    }
  })
  return pairs
}

// Lines up the columns of the answers by the spec's columns, or by role and type when it names none. The first answer
// sets the order and the types. Returns the column pairs and, for each answer that can't be lined up, why.
const lineUpColumns = ({ spec, answers }) => {
  const [reference, ...others] = answers
  const referenceColumns = reference.columns
  const unmatched = {}

  if (spec.columns.length) {
    const pairs = spec.columns.map((specColumn) => {
      const indexes = {}
      const columns = []
      answers.forEach((answer) => {
        const from = specColumn.from?.[projectKey(answer.projectId)]
        let index = isNil(from) ? -1 : findColumnIndex(answer.columns, from)
        if (index < 0) {
          index = findColumnIndex(answer.columns, specColumn.as)
        }
        if (index < 0) {
          if (!unmatched[projectKey(answer.projectId)]) {
            unmatched[projectKey(answer.projectId)] = `it has no column for ${specColumn.as}`
          }
          return
        }
        indexes[projectKey(answer.projectId)] = index
        columns.push(answer.columns[index])
      })
      const base = columns[0]
      const role = ROLES.includes(specColumn.role) ? specColumn.role : getColumnRole(base)
      return {
        as: specColumn.as,
        role,
        type: base?.type,
        base,
        indexes,
        columns,
        additive: isAdditive({ role, total: specColumn.total, columns }),
        // The spec says outright whether the number adds up, whatever each source types it as
        totalGiven: !!specColumn.total,
      }
    })
    return { pairs: markTypesThatDiffer(pairs), unmatched }
  }

  const referenceItems = getVisibleColumns(referenceColumns)
  const pairsByAnswer = {}
  others.forEach((answer) => {
    const otherItems = getVisibleColumns(answer.columns)
    const sameShape = ROLES.every(
      (role) =>
        referenceItems.filter(({ column }) => getColumnRole(column) === role).length ===
        otherItems.filter(({ column }) => getColumnRole(column) === role).length,
    )
    if (!sameShape) {
      unmatched[projectKey(answer.projectId)] = `it has ${
        joinWords(describeRoles(otherItems)) || 'no columns'
      }, against ${joinWords(describeRoles(referenceItems))}`
      return
    }
    const partners = []
    ROLES.forEach((role) => {
      const referenceOfRole = referenceItems.filter(({ column }) => getColumnRole(column) === role)
      const otherOfRole = otherItems.filter(({ column }) => getColumnRole(column) === role)
      pairByRole(referenceOfRole, otherOfRole).forEach((partner, i) => {
        partners.push({ reference: referenceOfRole[i], partner })
      })
    })
    const missing = partners.find(({ partner }) => !partner)
    if (missing) {
      unmatched[projectKey(answer.projectId)] = `it has no ${getColumnKind(
        missing.reference.column,
      )} column to pair with ${missing.reference.column.display_name}`
      return
    }
    pairsByAnswer[projectKey(answer.projectId)] = partners
  })

  const pairs = referenceItems.map((item) => {
    const indexes = { [projectKey(reference.projectId)]: item.index }
    const columns = [item.column]
    others.forEach((answer) => {
      const partner = pairsByAnswer[projectKey(answer.projectId)]?.find(
        (p) => p.reference.index === item.index,
      )?.partner
      if (partner) {
        indexes[projectKey(answer.projectId)] = partner.index
        columns.push(partner.column)
      }
    })
    const role = getColumnRole(item.column)
    return {
      as: item.column.display_name || item.column.name,
      role,
      type: item.column.type,
      base: item.column,
      indexes,
      columns,
      additive: isAdditive({ role, columns }),
    }
  })

  return { pairs: markTypesThatDiffer(pairs), unmatched }
}

// Maps a value to the spec's rename for that combined column: the exact value first, then ignoring case and spaces
const getRenamer = (spec, as) => {
  const map = spec.rename?.[as]
  if (!map || typeof map !== 'object') {
    return (value) => value
  }
  const entries = Object.entries(map)
  const exact = new Map(entries)
  const loose = new Map(entries.map(([from, to]) => [normalize(from), to]))
  return (value) => {
    if (isNil(value)) {
      return value
    }
    if (exact.has(String(value))) {
      return exact.get(String(value))
    }
    const key = normalize(value)
    return loose.has(key) ? loose.get(key) : value
  }
}

const toNumber = (value) => {
  if (isNil(value) || value === '') {
    return null
  }
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

// Lines up and stacks the sources' answers. `outcomes` holds, in the spec's order, each source's
// { projectId, label, response }. Returns everything the views are drawn from:
// - answered: the sources whose rows are in, the tile's own first;
// - missing: [{ projectId, label, reason }] for each source left out: it failed, or its answer doesn't line up (then
//   `mismatch` says why on its own);
// - pairs: the lined-up columns; rows: [{ values, source, projectId }];
// - partial: why there is no combined figure (a source is missing or an answer is cut short), or undefined.
// Returns null when no source answered.
export const combineAnswers = ({ spec, outcomes, ownProjectId }) => {
  const answered = []
  const missing = []
  outcomes.forEach((outcome) => {
    if (isDataAnswer(outcome.response)) {
      answered.push({ ...outcome, columns: outcome.response.data.data.columns })
    } else {
      missing.push({ projectId: outcome.projectId, label: outcome.label, reason: getFailureReason(outcome.response) })
    }
  })

  if (!answered.length) {
    return null
  }

  // The tile's own source sets the order and the types
  answered.sort(
    (a, b) => Number(projectIdsEqual(b.projectId, ownProjectId)) - Number(projectIdsEqual(a.projectId, ownProjectId)),
  )

  const { pairs, unmatched } = lineUpColumns({ spec, answers: answered })
  const lined = answered.filter((answer) => !unmatched[projectKey(answer.projectId)])
  answered
    .filter((answer) => unmatched[projectKey(answer.projectId)])
    .forEach((answer) => {
      missing.push({
        projectId: answer.projectId,
        label: answer.label,
        reason: `its answer doesn't line up: ${unmatched[projectKey(answer.projectId)]}`,
        mismatch: unmatched[projectKey(answer.projectId)],
      })
    })

  if (!lined.length) {
    return null
  }

  const renamers = pairs.map((pair) => (pair.role === ROLE_MEASURE ? toNumber : getRenamer(spec, pair.as)))
  const rows = []
  lined.forEach((answer) => {
    const key = projectKey(answer.projectId)
    answer.response.data.data.rows.forEach((row) => {
      rows.push({
        values: pairs.map((pair, i) => renamers[i](row?.[pair.indexes[key]])),
        source: answer.label,
        projectId: answer.projectId,
      })
    })
  })

  const incomplete = lined.filter((answer) => isIncomplete(answer.response))
  let partial
  if (missing.length) {
    partial = `${missing.map((m) => m.label).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing`
  } else if (incomplete.length) {
    partial = `${incomplete.map((a) => a.label).join(' and ')} returned only part of ${
      incomplete.length === 1 ? 'its' : 'their'
    } rows`
  }

  return {
    sourceColumn: spec.sourceColumn,
    sources: spec.sources,
    answered: lined,
    missing,
    pairs,
    rows,
    partial,
    ownProjectId,
  }
}

const makeColumn = ({ name, type, groupable, base }) => ({
  alt_name: '',
  display_name: name,
  dow_style: base?.dow_style ?? '',
  drill_down: '',
  drillthrough_enabled: false,
  groupable,
  is_sensitive: false,
  is_visible: true,
  multi_series: false,
  name,
  precision: base?.precision ?? '',
  type: type ?? 'STRING',
})

const pairColumn = (pair) =>
  makeColumn({ name: pair.as, type: pair.type, groupable: pair.role === ROLE_GROUP, base: pair.base })

const sourceColumn = (combined) => makeColumn({ name: combined.sourceColumn, type: 'STRING', groupable: true })

const sumValues = (a, b) => {
  if (isNil(a)) {
    return b
  }
  if (isNil(b)) {
    return a
  }
  return a + b
}

// Rows keyed by their group-by values, in order of first appearance
const groupRows = (rows, groupIndexes) => {
  const groups = new Map()
  rows.forEach((row) => {
    const key = JSON.stringify(groupIndexes.map((i) => row.values[i]))
    if (!groups.has(key)) {
      groups.set(key, { groupValues: groupIndexes.map((i) => row.values[i]), rows: [] })
    }
    groups.get(key).rows.push(row)
  })
  return [...groups.values()]
}

const indexesOfRole = (pairs, role) => pairs.map((pair, i) => (pair.role === role ? i : -1)).filter((i) => i >= 0)

const buildSourceView = (combined) => ({
  columns: [...combined.pairs.map(pairColumn), sourceColumn(combined)],
  rows: combined.rows.map((row) => [...row.values, row.source]),
})

// Why a total can't be shown, or undefined when it can
export const getTotalWithheldReason = (combined) => {
  if (combined.partial) {
    return `No combined figure: ${combined.partial}`
  }
  if (combined.pairs.some((pair) => pair.role === ROLE_DETAIL)) {
    return 'A list stacks the sources; it has no total'
  }
  const measures = combined.pairs.filter((pair) => pair.role === ROLE_MEASURE)
  if (!measures.length) {
    return 'There is no number to add up'
  }
  const notAdditive = measures.filter((pair) => !pair.additive)
  if (notAdditive.length) {
    const typesDiffer = notAdditive.find((pair) => pair.typesDiffer && !pair.totalGiven)
    if (typesDiffer) {
      return `${typesDiffer.as} has a different type in each source, so it doesn't add up`
    }
    return `${notAdditive.map((pair) => pair.as).join(' and ')} ${
      notAdditive.length === 1 ? "doesn't" : "don't"
    } add up across sources (an average, ratio or percentage)`
  }
  return undefined
}

const buildTotalView = (combined) => {
  const groupIndexes = indexesOfRole(combined.pairs, ROLE_GROUP)
  const measureIndexes = indexesOfRole(combined.pairs, ROLE_MEASURE)
  const groups = groupRows(combined.rows, groupIndexes)
  return {
    columns: [...groupIndexes, ...measureIndexes].map((i) => pairColumn(combined.pairs[i])),
    rows: groups.map((group) => [
      ...group.groupValues,
      ...measureIndexes.map((i) => group.rows.reduce((sum, row) => sumValues(sum, row.values[i]), null)),
    ]),
  }
}

const getTableValueColumns = (combined, measureIndexes) => {
  const labels = combined.answered.map((answer) => answer.label)
  const showTotal = !combined.partial
  const several = measureIndexes.length > 1
  const columns = []
  measureIndexes.forEach((i) => {
    const pair = combined.pairs[i]
    labels.forEach((label) => {
      columns.push({ measureIndex: i, source: label, name: several ? `${label} ${pair.as}` : label, pair })
    })
    if (showTotal && pair.additive) {
      columns.push({ measureIndex: i, total: true, name: several ? `Total ${pair.as}` : 'Total', pair })
    }
  })
  return columns
}

const getTableCell = (rows, valueColumn) => {
  const rowsToAdd = valueColumn.total ? rows : rows.filter((row) => row.source === valueColumn.source)
  return rowsToAdd.reduce((sum, row) => sumValues(sum, row.values[valueColumn.measureIndex]), null)
}

// The sources side by side: a row per group-by value and, for each number, a column per source and a Total column
const buildTableView = (combined) => {
  const groupIndexes = indexesOfRole(combined.pairs, ROLE_GROUP)
  const measureIndexes = indexesOfRole(combined.pairs, ROLE_MEASURE)
  if (combined.pairs.some((pair) => pair.role === ROLE_DETAIL) || !measureIndexes.length) {
    return buildSourceView(combined)
  }

  const valueColumns = getTableValueColumns(combined, measureIndexes)
  const valueColumnDefs = valueColumns.map((valueColumn) =>
    makeColumn({ name: valueColumn.name, type: valueColumn.pair.type, groupable: false, base: valueColumn.pair.base }),
  )

  if (!groupIndexes.length) {
    // No group-by: one row per number
    const types = new Set(measureIndexes.map((i) => combined.pairs[i].type))
    const sharedType = types.size === 1 ? [...types][0] : 'QUANTITY'
    const columns = [
      makeColumn({ name: 'Measure', type: 'STRING', groupable: true }),
      ...combined.answered.map((answer) => makeColumn({ name: answer.label, type: sharedType, groupable: false })),
    ]
    const allAdditive = measureIndexes.every((i) => combined.pairs[i].additive)
    if (!combined.partial && allAdditive) {
      columns.push(makeColumn({ name: 'Total', type: sharedType, groupable: false }))
    }
    const rows = measureIndexes.map((i) => {
      const pair = combined.pairs[i]
      const cells = combined.answered.map((answer) =>
        getTableCell(combined.rows, { measureIndex: i, source: answer.label }),
      )
      const row = [pair.as, ...cells]
      if (!combined.partial && allAdditive) {
        row.push(getTableCell(combined.rows, { measureIndex: i, total: true }))
      }
      return row
    })
    return { columns, rows }
  }

  const groups = groupRows(combined.rows, groupIndexes)
  return {
    columns: [...groupIndexes.map((i) => pairColumn(combined.pairs[i])), ...valueColumnDefs],
    rows: groups.map((group) => [
      ...group.groupValues,
      ...valueColumns.map((valueColumn) => getTableCell(group.rows, valueColumn)),
    ]),
  }
}

// The view a tile shows for the view it asked for: by source instead of a total that can't be shown
export const getEffectiveCombinedView = (combined, view) => {
  if (view === COMBINE_VIEW_TOTAL && getTotalWithheldReason(combined)) {
    return COMBINE_VIEW_SOURCE
  }
  return COMBINE_VIEWS.includes(view) ? view : COMBINE_VIEW_SOURCE
}

// The display type a view starts with
export const getCombinedViewDisplayType = (response) => {
  const data = response?.data?.data
  const view = data?.combined?.effectiveView
  const columns = data?.columns ?? []
  const groupables = columns.filter((column) => column.groupable).length
  const hasDetail = columns.some((column) => !column.groupable && !isColumnNumberType(column))
  if (view === COMBINE_VIEW_TABLE || hasDetail || !columns.some((column) => isColumnNumberType(column))) {
    return 'table'
  }
  if (view === COMBINE_VIEW_TOTAL) {
    if (!groupables) {
      return columns.length === 1 && data?.rows?.length === 1 ? 'single-value' : 'table'
    }
    return 'column'
  }
  return groupables > 1 ? 'stacked_column' : 'column'
}

const getSourceSummaries = (combined) => [
  ...combined.answered.map((answer) => ({
    projectId: answer.projectId,
    label: answer.label,
    ok: true,
    queryId: answer.response?.data?.data?.query_id,
    rows: answer.response?.data?.data?.rows?.length ?? 0,
    countRows: answer.response?.data?.data?.count_rows,
  })),
  ...combined.missing.map((m) => ({ projectId: m.projectId, label: m.label, ok: false, reason: m.reason })),
]

const getCombinedFeReq = (ownResponse, query) => {
  const feReq = ownResponse?.data?.data?.fe_req ?? {}
  // Filters, sorts and added columns of a combined answer are applied in the browser: none goes with a request
  return {
    ...feReq,
    text: query ?? feReq.text,
    additional_selects: [],
    display_overrides: [],
    filters: [],
    orders: [],
    session_filter_locks: [],
  }
}

// A combined view as a normal-looking answer, so the charts and tables draw it unchanged: a success reference id, a
// query id of its own, data display type, transformed columns and a row count. data.combined says what it is made of.
export const buildCombinedResponse = ({ combined, view, query }) => {
  const effectiveView = getEffectiveCombinedView(combined, view)
  let built
  if (effectiveView === COMBINE_VIEW_TOTAL) {
    built = buildTotalView(combined)
  } else if (effectiveView === COMBINE_VIEW_TABLE) {
    built = buildTableView(combined)
  } else {
    built = buildSourceView(combined)
  }

  const own = combined.answered[0]?.response
  const ownData = own?.data?.data ?? {}
  const notes = []
  if (combined.missing.length) {
    combined.missing.forEach((m) => notes.push(`${m.label} isn't shown: ${m.reason}.`))
  }
  // A source that answered with no rows adds nothing to any view, so the views can look like another source's alone
  combined.answered
    .filter((answer) => !answer.response?.data?.data?.rows?.length)
    .forEach((answer) => notes.push(`${answer.label} has no rows for this question.`))
  const withheld = view === COMBINE_VIEW_TOTAL ? getTotalWithheldReason(combined) : undefined
  if (withheld) {
    notes.push(`${withheld}, so this shows each source.`)
  } else if (combined.partial) {
    notes.push(`No combined figure: ${combined.partial}.`)
  }

  const response = {
    status: 200,
    data: {
      reference_id: SUCCESS_REFERENCE_ID,
      message: 'Success',
      data: {
        query_id: `combined_${uuid()}`,
        text: query ?? ownData.text,
        interpretation: ownData.interpretation,
        parsed_interpretation: ownData.parsed_interpretation,
        display_type: 'data',
        columns: built.columns,
        rows: built.rows,
        count_rows: built.rows.length,
        row_limit: Math.max(built.rows.length, Number(ownData.row_limit) || 0),
        fe_req: getCombinedFeReq(own, query),
        sql: combined.answered.flatMap((answer) => answer.response?.data?.data?.sql ?? []),
        combined: {
          version: 1,
          view,
          effectiveView,
          sourceColumn: combined.sourceColumn,
          sources: getSourceSummaries(combined),
          notes,
        },
      },
    },
  }

  const transformed = transformQueryResponse(response)
  // transformQueryResponse adds a function that re-runs the answer's fe_req on one project; a combined answer has no
  // such query, and a function wouldn't survive being saved with the tile anyway
  delete transformed.data.queryFn
  return transformed
}

export { isCombinedResponse }

// The source a value column of the table view is for, so a click on it drills there. Undefined for the Total column.
const getTableColumnSource = (combined, columnName) => {
  if (isNil(columnName)) {
    return undefined
  }
  const valueColumn = getTableValueColumns(combined, indexesOfRole(combined.pairs, ROLE_MEASURE)).find(
    (column) => column.name === columnName,
  )
  if (valueColumn) {
    return valueColumn.source
  }
  // The table of numbers with no group-by names each source's column after the source alone (buildTableView)
  return combined.answered.find((answer) => answer.label === columnName)?.label
}

// Whether a source passes a table filter on the Source column
const passesSourceFilter = (label, filter) => {
  const value = normalize(filter?.value)
  return filter?.operator === 'like' ? normalize(label).includes(value) : normalize(label) === value
}

// The source a click is on: the one the clicked row's Source names, or the one the clicked value column of the table
// view is for. Undefined when the click is on every source.
const getClickedSource = ({ combined, groupBys, columnName, view }) => {
  const sourceGroupBy = groupBys.find((groupBy) => groupBy?.name === combined.sourceColumn)
  if (sourceGroupBy) {
    return sourceGroupBy.value
  }
  if (view === COMBINE_VIEW_TABLE) {
    return getTableColumnSource(combined, columnName)
  }
  return undefined
}

// The sources a click drills into (getClickedSource, else every source that answered), and only those a filter on
// the Source column lets through
const getDrilldownTargets = ({ combined, groupBys, tableFilters, columnName, view }) => {
  const clickedSource = getClickedSource({ combined, groupBys, columnName, view })
  const sourceFilters = tableFilters.filter((filter) => filter?.name === combined.sourceColumn)
  return combined.answered.filter(
    (answer) =>
      (isNil(clickedSource) || answer.label === clickedSource) &&
      sourceFilters.every((filter) => passesSourceFilter(answer.label, filter)),
  )
}

// A combined column's value as one source has it: what its row has where the stacked row shows `value` (so a renamed
// value is the source's own again). Undefined when no row of the source shows it.
const getOwnValue = ({ answer, stackedRows, pairIndex, columnIndex, value }) => {
  const rowIndex = stackedRows.findIndex((row) => `${row.values[pairIndex]}` === `${value}`)
  return rowIndex >= 0 ? answer.response.data.data.rows[rowIndex]?.[columnIndex] : undefined
}

// Where a click on a combined answer drills: one drilldown per source it comes from (getDrilldownTargets), with the
// clicked group-bys and the table's filters named and valued as that source has them. A number the view adds up over
// the sources (in the total) isn't one source's, and a column the table view made (a source's, the Total) is no
// source's own: filters on those stay out, and the clicked row passes them already.
export const getCombinedDrilldowns = ({ combined, groupBys = [], tableFilters = [], columnName, view }) => {
  const targets = getDrilldownTargets({ combined, groupBys, tableFilters, columnName, view })

  return targets.map((answer) => {
    const key = projectKey(answer.projectId)
    // This source's stacked rows, in the order of its own answer's rows
    const stackedRows = combined.rows.filter((row) => projectIdsEqual(row.projectId, answer.projectId))
    const sourceColumnFor = (name) => {
      const pairIndex = combined.pairs.findIndex((pair) => pair.as === name)
      const columnIndex = combined.pairs[pairIndex]?.indexes[key]
      return { pairIndex, pair: combined.pairs[pairIndex], columnIndex, column: answer.columns[columnIndex] }
    }

    const mapped = groupBys
      .filter((groupBy) => groupBy?.name !== combined.sourceColumn)
      .map((groupBy) => {
        const { pairIndex, columnIndex, column } = sourceColumnFor(groupBy.name)
        if (!column) {
          return undefined
        }
        const ownValue = getOwnValue({ answer, stackedRows, pairIndex, columnIndex, value: groupBy.value })
        return {
          name: column.name,
          value: isNil(ownValue) ? groupBy.value : `${ownValue}`,
          operator: groupBy.operator ?? '=',
          ...(column.drill_down ? { drill_down: column.drill_down } : {}),
        }
      })
      .filter(Boolean)

    const filters = tableFilters
      .map((filter) => {
        const { pairIndex, pair, columnIndex, column } = sourceColumnFor(filter?.name)
        if (!column || (pair.role === ROLE_MEASURE && view !== COMBINE_VIEW_SOURCE)) {
          return undefined
        }
        const isExactText = pair.role !== ROLE_MEASURE && (filter.operator ?? '=') === '='
        const ownValue = isExactText
          ? getOwnValue({ answer, stackedRows, pairIndex, columnIndex, value: filter.value })
          : undefined
        return { ...filter, name: column.name, ...(isNil(ownValue) ? {} : { value: `${ownValue}` }) }
      })
      .filter(Boolean)

    return {
      projectId: answer.projectId,
      label: answer.label,
      queryId: answer.response?.data?.data?.query_id,
      groupBys: mapped,
      tableFilters: filters,
    }
  })
}

// The data source a drilldown answer came from, when it came from one ({ projectId, label }). Its window asks that
// source for anything more (paging, sorting, filtering, CSV, report a problem), with that source's token.
const DRILLDOWN_SOURCE_KEY = 'combinedDrilldownSource'

export const getCombinedDrilldownSource = (response) => response?.[DRILLDOWN_SOURCE_KEY]

// The answer as it came, named with the source it came from (outside its data, which is the server's)
const withDrilldownSource = (result) => ({
  ...result.response,
  [DRILLDOWN_SOURCE_KEY]: { projectId: result.projectId, label: result.label },
})

// What a stack of drilldown answers leaves out, and why: a source that failed, one that returned only part of its rows
const getDrilldownNotes = (results) =>
  results
    .map((result) => {
      if (!isDataAnswer(result.response)) {
        return `${result.label} isn't shown: ${getFailureReason(result.response)}.`
      }
      if (isIncomplete(result.response)) {
        return `${result.label} returned only part of its rows.`
      }
      return undefined
    })
    .filter(Boolean)

// Drilling into a combined answer. One source drilled into: its answer as it came, named with its source, so the
// drilldown window goes on asking that source. Several: their answers as one, made in the browser (columns matched by
// label, the source column last), which the window sorts, filters and exports in the browser.
// `results` holds, for each source drilled into, { projectId, label, response }.
export const stackDrilldownAnswers = ({ combined, results }) => {
  const answered = results.filter((result) => isDataAnswer(result.response))
  if (results.length === 1) {
    // A failed one goes to the window as the error it is
    return answered.length ? withDrilldownSource(results[0]) : results[0].response
  }
  if (!answered.length) {
    return results[0]?.response
  }

  const columns = []
  const columnIndexByLabel = new Map()
  answered.forEach((result) => {
    result.response.data.data.columns.forEach((column) => {
      if (column?.is_visible === false) {
        return
      }
      const label = normalize(column.display_name || column.name)
      if (!columnIndexByLabel.has(label)) {
        columnIndexByLabel.set(label, columns.length)
        columns.push(
          makeColumn({ name: column.display_name || column.name, type: column.type, groupable: false, base: column }),
        )
      }
    })
  })
  const sourceIndex = columns.length
  columns.push(makeColumn({ name: combined.sourceColumn, type: 'STRING', groupable: false }))

  const rows = []
  answered.forEach((result) => {
    const sourceColumns = result.response.data.data.columns
    result.response.data.data.rows.forEach((row) => {
      const stacked = new Array(columns.length).fill(null)
      sourceColumns.forEach((column, i) => {
        const index = columnIndexByLabel.get(normalize(column?.display_name || column?.name))
        if (index !== undefined && column?.is_visible !== false) {
          stacked[index] = row[i]
        }
      })
      stacked[sourceIndex] = result.label
      rows.push(stacked)
    })
  })

  const notes = getDrilldownNotes(results)

  const response = transformQueryResponse(
    {
      status: 200,
      data: {
        reference_id: SUCCESS_REFERENCE_ID,
        message: 'Success',
        data: {
          query_id: `combined_${uuid()}`,
          text: answered[0].response.data.data.text,
          display_type: 'data',
          columns,
          rows,
          count_rows: rows.length,
          row_limit: rows.length,
          fe_req: getCombinedFeReq(answered[0].response),
          combined: { version: 1, drilldown: true, sourceColumn: combined.sourceColumn, notes },
        },
      },
    },
    undefined,
    true,
  )
  delete response.data.queryFn
  return response
}
