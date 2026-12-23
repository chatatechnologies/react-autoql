import _isEqual from 'lodash.isequal'

import {
  COMBINE_VIEW_SOURCE,
  COMBINE_VIEW_TABLE,
  COMBINE_VIEW_TOTAL,
  ROLE_DETAIL,
  ROLE_GROUP,
  ROLE_MEASURE,
  canBeAddedUp,
  columnNames,
  combineAnswers,
  findColumnIndex,
  getCombineSpec,
  getFailureReason,
  getTotalWithheldReason,
  isDataAnswer,
  joinWords,
  projectKey,
} from './combineTile'
import { normalizeTileAxisSorts } from './tileQueryConfig'

// What the data sources window (DashboardTile/TileSourcesModal.js) works out: how the ticked sources' answers line up,
// what it says about them, and the combine spec it saves on the tile. The answers go through combineAnswers, as the
// tile's do, so the window shows what the tile will draw. Everything here is pure, as in combineTile.js.

const TYPE_WORDS = { DOLLAR_AMT: 'dollar amount', QUANTITY: 'plain number', PERCENT: 'percentage', RATIO: 'ratio' }

// The totals a spec gives a number that adds up (combineTile.js isAdditive)
const ADDING_TOTALS = new Set(['sum', 'count'])

const countOf = (count, noun) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`

const omit = (object, ...fields) =>
  Object.fromEntries(Object.entries(object ?? {}).filter(([field]) => !fields.includes(field)))

// What a run of a combined tile goes by: which sources it asks and how their answers line up. As plain data, the way a
// saved tile comes back.
const getRunSpec = (combine) => {
  const spec = getCombineSpec({ combine })
  if (!spec) {
    return null
  }
  const { sources, columns, rename, sourceColumn } = spec
  const sourceKeys = sources.map((source) => projectKey(source.projectId)).sort()
  return JSON.parse(JSON.stringify({ sourceKeys, columns, rename, sourceColumn }))
}

// Whether two combine specs give the same answers. Another view of them, or another label for a source, does.
export const isSameCombine = (a, b) => a === b || _isEqual(getRunSpec(a), getRunSpec(b))

// The spec a tile keeps for another question: its sources and its view. The column pairs and the renames were made for
// the old question's columns.
export const getCombineForNewQuestion = (combine) =>
  combine?.columns || combine?.rename ? omit(combine, 'columns', 'rename') : combine

// The view a tile opens on: a single number that adds up on its total, everything else by source. A tile that shows
// the table or a total already goes on showing it, while there is a total to show.
export const getOpeningView = (combined, view) => {
  const hasTotal = !getTotalWithheldReason(combined)
  if (view === COMBINE_VIEW_TABLE || (view === COMBINE_VIEW_TOTAL && hasTotal)) {
    return view
  }
  const isSingleNumber = combined.pairs.length === 1 && combined.pairs[0].role === ROLE_MEASURE
  return isSingleNumber && hasTotal ? COMBINE_VIEW_TOTAL : COMBINE_VIEW_SOURCE
}

// What the window says next to a source that answered, or that failed
export const getAnswerStatus = (response) => {
  if (!isDataAnswer(response)) {
    return ["Didn't answer", getFailureReason(response, '')].filter(Boolean).join(': ')
  }
  const { rows, count_rows: found } = response.data.data
  if (!rows.length) {
    return 'No rows for this question'
  }
  return Number(found) > rows.length
    ? `${rows.length.toLocaleString()} of ${countOf(Number(found), 'row')}`
    : countOf(rows.length, 'row')
}

// What applying clears from the tile that its user would miss. It was made for one answer's columns, and the dashboard
// service would go on applying it to that source's query.
export const getClearingNote = (tile, sourceLabel) => {
  const sortCount =
    tile?.orders?.length || Object.values(normalizeTileAxisSorts(tile?.axisSorts)).filter(Boolean).length
  const counts = [
    ['filter', (tile?.tableFilters?.length ?? 0) + (tile?.filters?.length ?? 0)],
    ['sort', sortCount],
    ['added column', tile?.columnSelects?.length ?? 0],
  ].filter(([, count]) => count > 0)

  if (!counts.length) {
    return undefined
  }
  const cleared = joinWords(counts.map(([noun, count]) => (count === 1 ? noun : `${noun}s`)))
  const isOne = counts.length === 1 && counts[0][1] === 1
  const reason = sourceLabel ? ` ${isOne ? 'It only fits' : 'They only fit'} ${sourceLabel}.` : ''
  return `This tile's ${cleared} will be cleared.${reason}`
}

// The tile's saved column pairs without the sources that aren't ticked now
const getColumnsForSources = (columns, sources) => {
  const keys = new Set(sources.map((source) => projectKey(source.projectId)))
  return columns.map((column) =>
    column.from
      ? { ...column, from: Object.fromEntries(Object.entries(column.from).filter(([key]) => keys.has(key))) }
      : column,
  )
}

// A column pair as the spec saves it. Each source's column goes by the first of its names that finds that very column.
const toSpecColumn = (pair, answered) => ({
  as: pair.as,
  role: pair.role,
  from: Object.fromEntries(
    answered.map((answer) => {
      const index = pair.indexes[projectKey(answer.projectId)]
      const names = columnNames(answer.columns[index])
      return [
        projectKey(answer.projectId),
        names.find((name) => findColumnIndex(answer.columns, name) === index) ?? names[0],
      ]
    }),
  ),
})

const getPairing = (pairs) => pairs.map(({ as, indexes }) => ({ as, indexes }))

// The column pairs to save, and the answers lined up by them. `combineWith` lines the answers up by the pairs it's given,
// or by role and type when there are none. Pairs are saved only when they say more than that ("Add up" does: only a spec
// can say that numbers of different types add up), so the tile goes on pairing by itself when an answer's columns change.
const lineUp = ({ savedColumns, addUp, combineWith }) => {
  const automatic = combineWith([])
  if (!automatic) {
    // No answer yet to go by
    return { columns: savedColumns, combined: null }
  }

  // Saved pairs hold while every ticked source's answer fits them. A source ticked since may need others.
  const bySaved = savedColumns.length ? combineWith(savedColumns) : null
  const isFitting = !!bySaved && !bySaved.missing.some((source) => source.mismatch)
  const { pairs, answered } = isFitting ? bySaved : automatic
  const pairColumns = isFitting ? savedColumns : pairs.map((pair) => toSpecColumn(pair, answered))

  // What the user ticked now, else what the saved spec says of a number by that name
  const isAddedUp = (pair) =>
    addUp[pair.as] ?? ADDING_TOTALS.has(savedColumns.find((column) => column.as === pair.as)?.total)

  const columns = pairColumns.map((column, i) => {
    const pair = pairs[i]
    if (!canBeAddedUp(pair) || isAddedUp(pair) === pair.additive) {
      return column
    }
    return isAddedUp(pair) ? { ...column, total: 'sum' } : omit(column, 'total')
  })

  const isUntouched = isFitting && !Object.keys(addUp).length
  const saysMore = columns.some((column) => column.total) || !_isEqual(getPairing(pairs), getPairing(automatic.pairs))
  return isUntouched || saysMore ? { columns, combined: combineWith(columns) } : { columns: [], combined: automatic }
}

const getRows = (combined) => {
  // One answer alone lines up with nothing
  if (combined.answered.length < 2) {
    return []
  }
  const isList = combined.pairs.some((pair) => pair.role === ROLE_DETAIL)
  const getEffect = (pair) => {
    if (isList) {
      return 'Listed'
    }
    if (pair.role === ROLE_GROUP) {
      return 'Groups the rows'
    }
    return pair.additive ? 'Adds up' : "Doesn't add up"
  }

  return combined.pairs.map((pair) => ({
    as: pair.as,
    cells: combined.answered.map((answer) => {
      const column = answer.columns[pair.indexes[projectKey(answer.projectId)]]
      return {
        projectId: answer.projectId,
        name: column.display_name || column.name,
        type: pair.typesDiffer ? TYPE_WORDS[column.type] : undefined,
      }
    }),
    effect: getEffect(pair),
    canAddUp: !isList && canBeAddedUp(pair),
    isAddedUp: pair.additive,
  }))
}

const getMismatchNotes = (combined) =>
  combined.missing
    .filter((source) => source.mismatch)
    .map(
      ({ label, mismatch }) =>
        `${label}'s answer doesn't line up: ${mismatch}. Untick ${label}, or give it a tile of its own.`,
    )

// Why there is no total where the user can change that, or where a source kept it from being worked out
const getNoTotalNote = (combined, rows) => {
  const differing = rows.filter((row) => row.canAddUp && !row.isAddedUp)
  if (!differing.length) {
    const isList = combined.pairs.some((pair) => pair.role === ROLE_DETAIL)
    return combined.partial && !isList ? `There is no total: ${combined.partial}.` : undefined
  }
  const measureCount = combined.pairs.filter((pair) => pair.role === ROLE_MEASURE).length
  if (measureCount === 1 && combined.answered.length === 2) {
    return 'The two numbers have different types, so there is no total. Tick "Add up" if they mean the same thing.'
  }
  const isOne = differing.length === 1
  return `${joinWords(differing.map((row) => row.as))} ${
    isOne ? 'has a different type' : 'have different types'
  } in each source, so there is no total. Tick "Add up" if ${
    isOne ? 'it means' : 'they mean'
  } the same thing in all of them.`
}

// An answer without its rows, which can be tens of thousands: lining answers up takes only their columns. An answer cut
// short stays one.
const withoutRows = (response) => {
  if (!isDataAnswer(response)) {
    return response
  }
  const { data } = response.data
  const missingCount = Number(data.count_rows) - data.rows.length
  return { ...response, data: { ...response.data, data: { ...data, rows: [], count_rows: missingCount } } }
}

// What the window shows and saves for two or more ticked sources:
// - combine: the spec to save. Its view is left out while a source hasn't answered: the tile's own answer then says
//   what it opens on;
// - labels and rows: the sources that answered and how their columns line up, for the table;
// - warnings: what the user can act on; hasMismatch: whether an answer can't line up with the others;
// - opensOn: the view the tile opens on, once an answer is in.
// `saved` is the tile's own spec, if it has one; `answers` holds each source's answer (or failure) by project key;
// `addUp` says which "Add up" boxes were ticked or unticked, by combined column.
export const getCombineEdit = ({ saved, sources, answers, ownProjectId, addUp = {} }) => {
  const outcomes = getCombineSpec({ combine: { sources } })
    .sources.filter((source) => projectKey(source.projectId) in answers)
    .map((source) => ({ ...source, response: withoutRows(answers[projectKey(source.projectId)]) }))
  const combineWith = (pairColumns) =>
    combineAnswers({
      spec: getCombineSpec({ combine: { ...saved, sources, columns: pairColumns } }),
      outcomes,
      ownProjectId,
    })

  const savedColumns = getColumnsForSources(getCombineSpec({ combine: saved })?.columns ?? [], sources)
  const { columns, combined } = lineUp({ savedColumns, addUp, combineWith })
  const opensOn = combined ? getOpeningView(combined, saved?.view) : undefined
  const isWhole = !!combined && outcomes.length === sources.length && !combined.missing.length
  const view = isWhole ? opensOn : saved?.view

  const combine = {
    version: 1,
    ...omit(saved, 'columns', 'view'),
    sources: sources.map(({ projectId, label }) => ({ projectId, label })),
    ...(columns.length ? { columns } : {}),
    ...(view ? { view } : {}),
  }

  const rows = combined ? getRows(combined) : []
  const mismatches = combined ? getMismatchNotes(combined) : []
  const noTotal = combined && !mismatches.length ? getNoTotalNote(combined, rows) : undefined
  return {
    combine,
    labels: rows.length ? combined.answered.map((answer) => answer.label) : [],
    rows,
    warnings: [...mismatches, noTotal].filter(Boolean),
    hasMismatch: mismatches.length > 0,
    opensOn,
  }
}
