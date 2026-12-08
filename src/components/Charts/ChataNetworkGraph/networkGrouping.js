import { ColumnTypes } from 'autoql-fe-utils'

// Grouping a large network's nodes by a column that describes each of them, eg. each wallet's organization:
// one node per organization, with the links between their wallets added up. Grouping by a pair of columns is
// the same as drawing the network with them as its source and target, so the chart only swaps the columns it
// draws from, and everything else (tooltips, drilldowns, playing over time, the largest nodes) works on the
// groups unchanged. Kept apart from the chart so it can be tested without a DOM.

// The share of nodes that must have a single value in a column for it to describe them. Not all of them, so a
// few wallets with a second organization (a data slip, or a move) don't hide the grouping.
export const GROUP_MIN_CONSISTENCY = 0.95

// Same node names as the chart's processNetworkData, so a group's members are the nodes it's drawn from, and
// rows land on the links they're drawn as. Shared by the chart, grouping and replay.
export const formatNodeName = (name) => (typeof name === 'string' ? name.trim() : String(name || 'Unknown'))

// A row's weight: its amount (zero, or a value that isn't a number, counts as 0), or 1 with no weight column
export const getRowWeight = (row, weightColumnIndex) => {
  if (weightColumnIndex === null || weightColumnIndex === undefined || weightColumnIndex === -1) {
    return 1
  }
  const weight = parseFloat(row?.[weightColumnIndex])
  return Number.isFinite(weight) ? weight : 0
}

// The leading part of a column's name, before its first space, to break ties between equally good columns
// (eg. Sender Organization for Sender Wallet). A plain string comparison: no words are looked for.
const getLeadingName = (column) =>
  `${column?.display_name || column?.name || ''}`.trim().split(/\s+/)[0]?.toLowerCase() || ''

const isGroupableColumn = (column) => column?.type === ColumnTypes.STRING && column.is_visible !== false

// How well each visible text column (but the excluded ones) groups the nodes in a node column: the share of
// nodes with one value in it in all their rows (`consistency`), how many values it has, and whether any node
// has more than one (`splitsNodes`). Only nodes in more than one row count towards consistency: a node seen once
// has one value in every column, which says nothing (an event id would look like it groups them).
const measureGroupColumns = (rows = [], columns = [], nodeColumnIndex, excludedColumnIndices = []) => {
  if (!rows.length || nodeColumnIndex === undefined || nodeColumnIndex === null || nodeColumnIndex < 0) {
    return { candidates: [], nodeCount: 0, repeatedCount: 0 }
  }
  const indices = columns
    .map((column, index) => index)
    .filter((index) => !excludedColumnIndices.includes(index) && isGroupableColumn(columns[index]))
  if (!indices.length) {
    return { candidates: [], nodeCount: 0, repeatedCount: 0 }
  }

  // Per node: its rows, and per candidate its first value and whether every row has it
  const nodes = new Map()
  rows.forEach((row) => {
    const id = formatNodeName(row[nodeColumnIndex])
    let node = nodes.get(id)
    if (!node) {
      node = { rowCount: 0, values: indices.map((index) => row[index]), consistent: indices.map(() => true) }
      nodes.set(id, node)
    }
    node.rowCount += 1
    indices.forEach((index, i) => {
      if (node.consistent[i] && row[index] !== node.values[i]) {
        node.consistent[i] = false
      }
    })
  })

  const allNodes = Array.from(nodes.values())
  const repeated = allNodes.filter((node) => node.rowCount > 1)
  const nodeLeadingName = getLeadingName(columns[nodeColumnIndex])
  const candidates = indices.map((index, i) => ({
    index,
    consistency: repeated.length ? repeated.filter((node) => node.consistent[i]).length / repeated.length : 0,
    valueCount: new Set(allNodes.map((node) => node.values[i])).size,
    splitsNodes: allNodes.some((node) => !node.consistent[i]),
    sharesName: !!nodeLeadingName && getLeadingName(columns[index]) === nodeLeadingName,
  }))
  return { candidates, nodeCount: nodes.size, repeatedCount: repeated.length }
}

// A column describes the nodes when nearly every node (GROUP_MIN_CONSISTENCY) has one value in it, and it has
// fewer values than there are nodes, but more than one. With no node seen twice nothing describes them.
const describesNodes = (candidate, nodeCount, repeatedCount) =>
  repeatedCount > 0 &&
  candidate.consistency >= GROUP_MIN_CONSISTENCY &&
  candidate.valueCount >= 2 &&
  candidate.valueCount < nodeCount

// Best first, by the data: the most consistent within the nodes, then the fewest values. A column named like
// the node column (the same leading name) only breaks a tie, then column order.
const compareGroupColumns = (a, b) =>
  b.consistency - a.consistency || a.valueCount - b.valueCount || b.sharesName - a.sharesName || a.index - b.index

// Columns that describe the nodes in a node column, best first
export const findNodeGroupColumns = (rows = [], columns = [], nodeColumnIndex, excludedColumnIndices = []) => {
  const { candidates, nodeCount, repeatedCount } = measureGroupColumns(
    rows,
    columns,
    nodeColumnIndex,
    excludedColumnIndices,
  )
  return candidates
    .filter((candidate) => describesNodes(candidate, nodeCount, repeatedCount))
    .sort(compareGroupColumns)
    .map(({ index }) => index)
}

// What one side's nodes can be grouped by: every visible text column (but the excluded ones), those that describe
// the nodes first, best first, then the others in column order. Each says whether it describes them and whether
// some node falls in more than one of its groups.
export const getGroupByOptions = (rows = [], columns = [], nodeColumnIndex, excludedColumnIndices = []) => {
  const { candidates, nodeCount, repeatedCount } = measureGroupColumns(
    rows,
    columns,
    nodeColumnIndex,
    excludedColumnIndices,
  )
  const describing = candidates
    .filter((candidate) => describesNodes(candidate, nodeCount, repeatedCount))
    .sort(compareGroupColumns)
  const others = candidates.filter((candidate) => !describing.includes(candidate))
  return [
    ...describing.map(({ index, splitsNodes }) => ({ index, describes: true, splitsNodes })),
    ...others.map(({ index, splitsNodes }) => ({ index, describes: false, splitsNodes })),
  ]
}

// How the network can be grouped: each side's options (see getGroupByOptions; never the node columns), the
// default (each side's best describing column; a side with none keeps its own column; null when neither side
// has one), and how many nodes the network has ungrouped, which decides whether it opens grouped. Grouping by a
// pair of columns is drawing the network with them as its source and target.
export const findNetworkGroupings = (rows = [], columns = [], { sourceColumnIndex, targetColumnIndex } = {}) => {
  if (!(sourceColumnIndex >= 0) || !(targetColumnIndex >= 0)) {
    return { sourceOptions: [], targetOptions: [], defaultGrouping: null, nodeCount: 0 }
  }
  const nodeIds = new Set()
  rows.forEach((row) => {
    nodeIds.add(formatNodeName(row[sourceColumnIndex]))
    nodeIds.add(formatNodeName(row[targetColumnIndex]))
  })

  const excluded = [sourceColumnIndex, targetColumnIndex]
  const sourceOptions = getGroupByOptions(rows, columns, sourceColumnIndex, excluded)
  const targetOptions = getGroupByOptions(rows, columns, targetColumnIndex, excluded)
  const bestSource = sourceOptions[0]?.describes ? sourceOptions[0].index : undefined
  const bestTarget = targetOptions[0]?.describes ? targetOptions[0].index : undefined
  const defaultGrouping =
    bestSource === undefined && bestTarget === undefined
      ? null
      : { sourceColumnIndex: bestSource ?? sourceColumnIndex, targetColumnIndex: bestTarget ?? targetColumnIndex }
  return { sourceOptions, targetOptions, defaultGrouping, nodeCount: nodeIds.size }
}

// Whether a grouping can be drawn: each side is one of its options or its own node column, and at least one
// side is grouped. A saved grouping that isn't falls back to the default.
export const isAvailableGrouping = (grouping, { sourceOptions = [], targetOptions = [] } = {}, nodeColumns = {}) => {
  if (!grouping || typeof grouping !== 'object') {
    return false
  }
  const { sourceColumnIndex, targetColumnIndex } = grouping
  const isSourceGrouped = sourceColumnIndex !== nodeColumns.sourceColumnIndex
  const isTargetGrouped = targetColumnIndex !== nodeColumns.targetColumnIndex
  return (
    (isSourceGrouped || isTargetGrouped) &&
    (!isSourceGrouped || sourceOptions.some((option) => option.index === sourceColumnIndex)) &&
    (!isTargetGrouped || targetOptions.some((option) => option.index === targetColumnIndex))
  )
}

export const isSameGrouping = (a, b) =>
  a === b || (!!a && !!b && a.sourceColumnIndex === b.sourceColumnIndex && a.targetColumnIndex === b.targetColumnIndex)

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
    weights.set(member, (weights.get(member) ?? 0) + Math.abs(getRowWeight(row, weightColumnIndex)))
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
