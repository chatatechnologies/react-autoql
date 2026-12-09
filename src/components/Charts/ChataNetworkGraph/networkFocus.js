import { getLinkKey, getRowEdge } from './networkReplay'

// Investigating the network: a clicked node (or link) is focused, and everything but it, its links and the
// nodes at their other ends is dimmed; a panel lists its transfers. Kept apart from the chart so it can be
// tested without a DOM.

// How much an unfocused node or link is dimmed. Set as fill-opacity and stroke-opacity, not opacity, which
// playing over time uses: the two multiply, so something both unfocused and faded by playback stays dim, and
// either can be cleared without undoing the other. Attributes, so an exported PNG shows the focus too.
export const FOCUS_DIMMED_OPACITY = 0.15

// The panel lists up to this many transfers
export const MAX_FOCUS_TRANSFERS = 200

// The nodes and links that stay bright. `focus` is { kind: 'node', id } or { kind: 'link', source, target };
// `links` the drawn links' { key, source, target } ids; `getDrawnIds(id)` the drawn nodes standing for a node
// (an open group's members, otherwise just the node).
export const getFocusedElements = (focus, links = [], getDrawnIds = (id) => [id]) => {
  const nodes = new Set()
  const linkKeys = new Set()
  if (!focus) {
    return null
  }
  if (focus.kind === 'link') {
    const sources = new Set(getDrawnIds(focus.source))
    const targets = new Set(getDrawnIds(focus.target))
    sources.forEach((id) => nodes.add(id))
    targets.forEach((id) => nodes.add(id))
    links.forEach(({ key, source, target }) => {
      if (sources.has(source) && targets.has(target)) {
        linkKeys.add(key)
      }
    })
    return { nodes, links: linkKeys }
  }

  const centre = new Set(getDrawnIds(focus.id))
  centre.forEach((id) => nodes.add(id))
  links.forEach(({ key, source, target }) => {
    if (centre.has(source) || centre.has(target)) {
      linkKeys.add(key)
      nodes.add(source)
      nodes.add(target)
    }
  })
  return { nodes, links: linkKeys }
}

// A time value that sorts: numbers as they are, dates by their time
const getSortableTime = (value) => {
  if (value === null || value === undefined || value === '') {
    return null
  }
  if (typeof value === 'number') {
    return value
  }
  const number = Number(value)
  if (!Number.isNaN(number)) {
    return number
  }
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

// The focused node's (or link's) transfers, newest first by `timeColumnIndex` (in the data's order without one),
// up to `max`. `matchColumns` say which rows are the focus's: the drawn columns, or for an open group, the group
// columns, so its members' transfers are its own. `drawnColumns` give each transfer's drawn link, to light it
// up. Each transfer: its row, the drawn link's key, whether the focus sent or received it, and who with.
export const getFocusTransfers = (
  rows = [],
  focus,
  { matchColumns, drawnColumns, timeColumnIndex, max = MAX_FOCUS_TRANSFERS } = {},
) => {
  if (!focus || !matchColumns) {
    return { transfers: [], total: 0 }
  }
  const matched = []
  rows.forEach((row, index) => {
    const edge = getRowEdge(row, matchColumns)
    if (!edge) {
      return
    }
    let sent
    if (focus.kind === 'link') {
      if (edge.source !== focus.source || edge.target !== focus.target) {
        return
      }
      sent = true
    } else if (edge.source === focus.id) {
      sent = true
    } else if (edge.target === focus.id) {
      sent = false
    } else {
      return
    }
    matched.push({ row, index, sent })
  })

  if (timeColumnIndex !== undefined && timeColumnIndex !== null && timeColumnIndex >= 0) {
    matched.forEach((transfer) => {
      transfer.time = getSortableTime(transfer.row[timeColumnIndex])
    })
    // Newest first; rows without a time last, in the data's order
    matched.sort((a, b) => {
      if (a.time === b.time) {
        return a.index - b.index
      }
      if (a.time === null) {
        return 1
      }
      if (b.time === null) {
        return -1
      }
      return b.time - a.time
    })
  }

  const transfers = matched.slice(0, max).map(({ row, sent }) => {
    const drawn = getRowEdge(row, drawnColumns || matchColumns)
    return {
      row,
      sent,
      key: drawn ? getLinkKey(drawn.source, drawn.target) : null,
      counterparty: sent ? drawn?.target : drawn?.source,
    }
  })
  return { transfers, total: matched.length }
}
