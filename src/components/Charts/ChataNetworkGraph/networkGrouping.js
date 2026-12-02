import { ColumnTypes } from 'autoql-fe-utils'

// Grouping a large network's nodes by a column that describes each of them, eg. each wallet's organization:
// one node per organization, with the links between their wallets added up. Grouping by a pair of columns is
// the same as drawing the network with them as its source and target, so the chart only swaps the columns it
// draws from, and everything else (tooltips, drilldowns, playing over time, the largest nodes) works on the
// groups unchanged. Kept apart from the chart so it can be tested without a DOM.

// The share of nodes that must have a single value in a column for it to describe them. Not all of them, so a
// few wallets with a second organization (a data slip, or a move) don't hide the grouping.
export const GROUP_MIN_CONSISTENCY = 0.95

// Same node names as the chart's processNetworkData, so a group's members are the nodes it's drawn from
const formatNodeName = (name) => (typeof name === 'string' ? name.trim() : String(name || 'Unknown'))

const getFirstWord = (column) =>
  `${column?.display_name || column?.name || ''}`.trim().split(/\s+/)[0]?.toLowerCase() || ''

// The name without its first word ("Sender Organization" → "Organization")
const getNameAfterFirstWord = (column) => {
  const words = `${column?.display_name || column?.name || ''}`.trim().split(/\s+/)
  return words.length > 1 ? words.slice(1).join(' ') : ''
}

const isGroupableColumn = (column) => column?.type === ColumnTypes.STRING && column.is_visible !== false

// Columns that describe the nodes in a column, best first. A column describes them when nearly every node
// (GROUP_MIN_CONSISTENCY) has one value in it, and it has fewer values than there are nodes, but more than one.
// Only nodes in more than one row count: a node seen once has one value in every column, which says nothing
// (an event id would look like it groups them), so with no node seen twice nothing is found.
export const findNodeGroupColumns = (rows = [], columns = [], nodeColumnIndex, excludedColumnIndices = []) => {
  if (!rows.length || nodeColumnIndex === undefined || nodeColumnIndex === null || nodeColumnIndex < 0) {
    return []
  }
  const candidates = columns
    .map((column, index) => index)
    .filter((index) => !excludedColumnIndices.includes(index) && isGroupableColumn(columns[index]))
  if (!candidates.length) {
    return []
  }

  // Per node: its rows, and per candidate its first value and whether every row has it
  const nodes = new Map()
  rows.forEach((row) => {
    const id = formatNodeName(row[nodeColumnIndex])
    let node = nodes.get(id)
    if (!node) {
      node = { rowCount: 0, values: candidates.map((index) => row[index]), consistent: candidates.map(() => true) }
      nodes.set(id, node)
    }
    node.rowCount += 1
    candidates.forEach((index, i) => {
      if (node.consistent[i] && row[index] !== node.values[i]) {
        node.consistent[i] = false
      }
    })
  })

  const repeated = Array.from(nodes.values()).filter((node) => node.rowCount > 1)
  if (!repeated.length) {
    return []
  }

  const nodeColumnWord = getFirstWord(columns[nodeColumnIndex])
  const found = []
  candidates.forEach((index, i) => {
    const consistentCount = repeated.filter((node) => node.consistent[i]).length
    if (consistentCount / repeated.length < GROUP_MIN_CONSISTENCY) {
      return
    }
    const valueCount = new Set(Array.from(nodes.values()).map((node) => node.values[i])).size
    if (valueCount < 2 || valueCount >= nodes.size) {
      return
    }
    const sharesName = !!nodeColumnWord && getFirstWord(columns[index]) === nodeColumnWord
    found.push({ index, sharesName, valueCount })
  })

  found.sort((a, b) => b.sharesName - a.sharesName || a.valueCount - b.valueCount || a.index - b.index)
  return found.map(({ index }) => index)
}

// Whether a column describing a node column is named for a different one, eg. Receiver Organization describing
// sender wallets (in transfers within one organization, every organization column describes every wallet)
const isNamedForOtherColumn = (columns, index, nodeColumnIndex) => {
  const word = getFirstWord(columns[index])
  if (!word || word === getFirstWord(columns[nodeColumnIndex])) {
    return false
  }
  return columns.some((column, i) => i !== index && i !== nodeColumnIndex && getFirstWord(column) === word)
}

// The ways the network can be grouped, best first: the source's and target's best columns together, then their
// next best, and so on. A side with nothing (left) to group by keeps its own column. A pairing whose two sides
// are both named for other columns (Provider Organization with itself, or Receiver with Sender Organization,
// for sender and receiver wallets) is left out when there's any other, as it's not what the user means and
// looks like the real one. Also how many nodes the network has ungrouped, which decides whether it opens grouped.
export const findNetworkGroupings = (rows = [], columns = [], { sourceColumnIndex, targetColumnIndex } = {}) => {
  if (!(sourceColumnIndex >= 0) || !(targetColumnIndex >= 0)) {
    return { groupings: [], nodeCount: 0 }
  }
  const nodeIds = new Set()
  rows.forEach((row) => {
    nodeIds.add(formatNodeName(row[sourceColumnIndex]))
    nodeIds.add(formatNodeName(row[targetColumnIndex]))
  })

  const excluded = [sourceColumnIndex, targetColumnIndex]
  const sourceGroups = findNodeGroupColumns(rows, columns, sourceColumnIndex, excluded)
  const targetGroups = findNodeGroupColumns(rows, columns, targetColumnIndex, excluded)
  const groupings = []
  for (let i = 0; i < Math.max(sourceGroups.length, targetGroups.length); i++) {
    const grouping = {
      sourceColumnIndex: sourceGroups[i] ?? sourceColumnIndex,
      targetColumnIndex: targetGroups[i] ?? targetColumnIndex,
    }
    if (!groupings.some((other) => isSameGrouping(other, grouping))) {
      groupings.push(grouping)
    }
  }
  const isNamedForOthers = (grouping) =>
    isNamedForOtherColumn(columns, grouping.sourceColumnIndex, sourceColumnIndex) &&
    isNamedForOtherColumn(columns, grouping.targetColumnIndex, targetColumnIndex)
  const named = groupings.filter((grouping) => !isNamedForOthers(grouping))
  return { groupings: named.length ? named : groupings, nodeCount: nodeIds.size }
}

export const isSameGrouping = (a, b) =>
  a === b || (!!a && !!b && a.sourceColumnIndex === b.sourceColumnIndex && a.targetColumnIndex === b.targetColumnIndex)

// "Organization" when both sides group by an organization, otherwise both columns' names. `shortName: false`
// always gives both names.
export const getGroupingLabel = (
  columns = [],
  { sourceColumnIndex, targetColumnIndex } = {},
  { shortName = true } = {},
) => {
  const source = columns[sourceColumnIndex]
  const target = columns[targetColumnIndex]
  const sourceName = source?.display_name || source?.name || ''
  const targetName = target?.display_name || target?.name || ''
  if (sourceColumnIndex === targetColumnIndex) {
    return sourceName
  }
  const shared = getNameAfterFirstWord(source)
  if (shortName && shared && shared === getNameAfterFirstWord(target)) {
    return shared
  }
  return `${sourceName} / ${targetName}`
}

// The Group by options, each with its label. Only the first (best) is called by the name its columns share, so
// no two read alike; the others say both columns.
export const labelGroupings = (columns = [], groupings = []) =>
  groupings.map((grouping, i) => ({ ...grouping, label: getGroupingLabel(columns, grouping, { shortName: i === 0 }) }))

// What a group's members are called: "Wallets" when the source and target are both wallets
export const getMemberLabel = (columns = [], { sourceColumnIndex, targetColumnIndex } = {}) => {
  const getLastWord = (column) => `${column?.display_name || column?.name || ''}`.trim().split(/\s+/).pop()
  const sourceWord = getLastWord(columns[sourceColumnIndex])
  return sourceWord && sourceWord === getLastWord(columns[targetColumnIndex]) ? `${sourceWord}s` : 'members'
}

// Which nodes are in each group, and each node's group: a source node is in its row's source group, and a
// target node in its target group. A node in more than one (the few the grouping allows) is kept in its first
// group in `groupOf`, and listed in each in `members`.
export const getGroupMembership = (rows = [], nodeColumns, grouping) => {
  const members = new Map()
  const groupOf = new Map()
  if (!grouping) {
    return { members, groupOf }
  }
  const add = (member, group) => {
    if (!members.has(group)) {
      members.set(group, new Set())
    }
    members.get(group).add(member)
    if (!groupOf.has(member)) {
      groupOf.set(member, group)
    }
  }
  rows.forEach((row) => {
    add(formatNodeName(row[nodeColumns.sourceColumnIndex]), formatNodeName(row[grouping.sourceColumnIndex]))
    add(formatNodeName(row[nodeColumns.targetColumnIndex]), formatNodeName(row[grouping.targetColumnIndex]))
  })
  return { members, groupOf }
}

// Opening a group draws its members in its place. A member is drawn under its own name, unless that's also the
// name of a group: then it gets an id of its own, so the two aren't drawn as one node.
export const getMemberNodeId = (member, groupNames) => (groupNames?.has(member) ? `${member} (member)` : member)

// What one end of a row is drawn as: its group, or with the group open, its member. `openGroups` holds the open
// groups, the member (node) columns, and every group's name: { groups, sourceColumnIndex, targetColumnIndex,
// groupNames }.
export const getDrawnEnd = (row, groupId, side, openGroups) => {
  if (!openGroups?.groups.size || !openGroups.groups.has(groupId)) {
    return groupId
  }
  const memberColumnIndex = side === 'source' ? openGroups.sourceColumnIndex : openGroups.targetColumnIndex
  return getMemberNodeId(formatNodeName(row[memberColumnIndex]), openGroups.groupNames)
}

// Opening a group with a very large membership draws only its largest members, by the weight through them
export const MAX_OPEN_GROUP_MEMBERS = 200

// A group's `max` largest members by the weight through them (sent and received, by size), and how many it has.
// `nodeColumns` are the member columns (and the weight); `grouping` the group columns.
export const getLargestMembers = (rows = [], nodeColumns, grouping, group, max = MAX_OPEN_GROUP_MEMBERS) => {
  const weights = new Map()
  const { weightColumnIndex } = nodeColumns
  const add = (member, row) => {
    const weight =
      weightColumnIndex === null || weightColumnIndex === undefined ? 1 : parseFloat(row[weightColumnIndex]) || 1
    weights.set(member, (weights.get(member) ?? 0) + Math.abs(weight))
  }
  rows.forEach((row) => {
    if (formatNodeName(row[grouping.sourceColumnIndex]) === group) {
      add(formatNodeName(row[nodeColumns.sourceColumnIndex]), row)
    }
    if (formatNodeName(row[grouping.targetColumnIndex]) === group) {
      add(formatNodeName(row[nodeColumns.targetColumnIndex]), row)
    }
  })
  const members = Array.from(weights.keys())
  if (members.length > max) {
    members.sort((a, b) => weights.get(b) - weights.get(a))
  }
  return { members: new Set(members.slice(0, max)), total: members.length }
}

// Whether a row is drawn with groups open: not when one of its ends is a member an open group leaves out (see
// getLargestMembers; `openGroups.shownMembers` holds each open group's drawn members). `groupColumns` are the
// group columns.
export const isDrawnRow = (row, groupColumns, openGroups) => {
  if (!openGroups?.shownMembers) {
    return true
  }
  const isShown = (groupColumnIndex, memberColumnIndex) => {
    const shown = openGroups.shownMembers.get(formatNodeName(row[groupColumnIndex]))
    return !shown || shown.members.has(formatNodeName(row[memberColumnIndex]))
  }
  return (
    isShown(groupColumns.sourceColumnIndex, openGroups.sourceColumnIndex) &&
    isShown(groupColumns.targetColumnIndex, openGroups.targetColumnIndex)
  )
}
