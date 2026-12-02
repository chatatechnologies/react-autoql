import { findNetworkColumns } from 'autoql-fe-utils'
import { getDrawnEnd } from './networkGrouping'
import { compareByRarity } from './networkBudget'

// Playing the network over time: each period's links and nodes are drawn in full, everything else is faded,
// and a dot runs along each of the period's links. The layout is worked out once from all of the data, so
// nothing moves as the periods change. Kept apart from the chart so it can be tested without a DOM.

// Opacity of the links and nodes with nothing in the period being shown. Nodes stay a little more visible,
// so the shape of the network can still be made out.
export const REPLAY_FADED_OPACITY = 0.12
export const REPLAY_FADED_NODE_OPACITY = 0.22
// How long links and nodes take to fade in or out, at most (faster playback fades faster)
export const REPLAY_FADE_DURATION = 300
// The rarest links in a period get a dot; past this many the rest are only drawn in full
export const MAX_REPLAY_DOTS = 200

export const getLinkKey = (sourceId, targetId) => `${sourceId}->${targetId}`

export const getLinkEndId = (end) => (typeof end === 'object' && end !== null ? end.id : end)

// A drawn link's key, worked out once and kept on it
export const getLinkDatumKey = (link) => {
  if (link.replayKey === undefined) {
    link.replayKey = getLinkKey(getLinkEndId(link.source), getLinkEndId(link.target))
  }
  return link.replayKey
}

// Past this many links and nodes changing at once (eg. the first period, on a large graph), they change
// straight away: fading thousands at once is too much work for a frame
export const MAX_REPLAY_FADES = 400

// The columns the chart draws: picked ones, or the detected ones. A weightColumnIndex of null weights each row
// as 1 (the Count option, or no number column).
export const resolveNetworkColumns = (
  columns = [],
  { sourceColumnIndex, targetColumnIndex, weightColumnIndex, countAsWeight },
) => {
  const detected = findNetworkColumns(columns)
  const weight = countAsWeight ? null : weightColumnIndex ?? detected.weightColumnIndex
  return {
    sourceColumnIndex: sourceColumnIndex ?? detected.sourceColumnIndex,
    targetColumnIndex: targetColumnIndex ?? detected.targetColumnIndex,
    weightColumnIndex: weight === -1 ? null : weight,
  }
}

// Same node names and weights as the chart's processNetworkData, so a row lands on the link it's drawn as
const formatNodeName = (name) => (typeof name === 'string' ? name.trim() : String(name || 'Unknown'))

// With groups open (`openGroups`, see getDrawnEnd), an end in an open group is its member
export const getRowEdge = (row, { sourceColumnIndex, targetColumnIndex, weightColumnIndex, openGroups }) => {
  if (!row || sourceColumnIndex === -1 || targetColumnIndex === -1) {
    return null
  }
  return {
    source: getDrawnEnd(row, formatNodeName(row[sourceColumnIndex]), 'source', openGroups),
    target: getDrawnEnd(row, formatNodeName(row[targetColumnIndex]), 'target', openGroups),
    weight: weightColumnIndex === null || weightColumnIndex === undefined ? 1 : parseFloat(row[weightColumnIndex]) || 1,
  }
}

// What happened in some rows: per link, its ends, total weight and row count; per node, what it sent and received,
// its rows, and who it was connected to
export const aggregateNetworkRows = (rows = [], networkColumns) => {
  const links = new Map()
  const nodes = new Map()
  const getNode = (id) => {
    if (!nodes.has(id)) {
      nodes.set(id, { amountSent: 0, amountReceived: 0, totalTransfers: 0, neighbors: new Set() })
    }
    return nodes.get(id)
  }

  rows.forEach((row) => {
    const edge = getRowEdge(row, networkColumns)
    if (!edge) {
      return
    }
    const key = getLinkKey(edge.source, edge.target)
    const link = links.get(key) ?? { source: edge.source, target: edge.target, weight: 0, count: 0 }
    link.weight += edge.weight
    link.count += 1
    links.set(key, link)

    const source = getNode(edge.source)
    source.amountSent += edge.weight
    source.totalTransfers += 1
    source.neighbors.add(edge.target)
    const target = getNode(edge.target)
    target.amountReceived += edge.weight
    target.totalTransfers += 1
    target.neighbors.add(edge.source)
  })

  return { links, nodes }
}

// A running total with one more period added. The total it's given isn't changed (React can work a memo out
// twice): the maps are copied, and only what the period adds to is replaced.
export const addNetworkActivity = (total, period) => {
  const links = new Map(total.links)
  period.links.forEach((link, key) => {
    const before = links.get(key)
    links.set(
      key,
      before ? { ...before, weight: before.weight + link.weight, count: before.count + link.count } : { ...link },
    )
  })
  const nodes = new Map(total.nodes)
  period.nodes.forEach((node, id) => {
    const before = nodes.get(id)
    nodes.set(
      id,
      before
        ? {
            amountSent: before.amountSent + node.amountSent,
            amountReceived: before.amountReceived + node.amountReceived,
            totalTransfers: before.totalTransfers + node.totalTransfers,
            neighbors: new Set([...before.neighbors, ...node.neighbors]),
          }
        : { ...node, neighbors: new Set(node.neighbors) },
    )
  })
  return { links, nodes }
}

// The rows new in a period. A running total's frame holds every earlier row too, in order, so the new ones
// are the ones past the previous frame's.
export const getPeriodRows = (frames = [], frameIndex, cumulative) => {
  const frame = frames[frameIndex]
  if (!frame) {
    return []
  }
  if (!cumulative) {
    return frame.rows
  }
  return frame.rows.slice(frames[frameIndex - 1]?.rows.length ?? 0)
}

// The timeline's line: the weight (or rows, with Count) in each period, or up to it for a running total
export const getFrameTotals = (frames = [], cumulative, networkColumns) => {
  let runningTotal = 0
  return frames.map((_, frameIndex) => {
    const periodTotal = getPeriodRows(frames, frameIndex, cumulative).reduce((sum, row) => {
      const edge = getRowEdge(row, networkColumns)
      return edge ? sum + edge.weight : sum
    }, 0)
    runningTotal += periodTotal
    return cumulative ? runningTotal : periodTotal
  })
}

// The links that get a dot in a period, rarest first (see compareByRarity: the fewest transfers in the whole
// result, by `getCount`, then the busiest), only those `include` allows (eg. the ones drawn), up to `max`
export const getReplayDots = (periodActivity, max = MAX_REPLAY_DOTS, { getCount, include } = {}) => {
  if (!periodActivity) {
    return []
  }
  const dots = []
  periodActivity.links.forEach(({ weight }, key) => {
    if (!include || include(key)) {
      dots.push({ key, weight })
    }
  })
  dots.sort(compareByRarity(getCount))
  return dots.slice(0, max)
}
