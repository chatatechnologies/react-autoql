import { aggregateNetworkRows, getLinkKey, getRowEdge } from './networkReplay'
import { rankLinksByRarity } from './networkBudget'

// A large network is cut down to what can be read, and drawn: its largest nodes by the weight through them, with
// a share kept for the nodes in the rarest transfers (so a one-off transfer between two small nodes is drawn),
// links of at least an amount, and nodes with at least a number of connections. Worked out once over all of the
// data, so playing over time only lights up and dims what's drawn: it never adds or takes away a node. Nothing
// is merged into "Other": the rest are left out, and the chart says how many are shown.

// How many nodes can be shown (null: all of them), and how many are by default
export const NETWORK_MAX_NODE_OPTIONS = [100, 250, 500, 1000, 2000, null]
export const DEFAULT_NETWORK_MAX_NODES = 500
export const NETWORK_MIN_CONNECTION_OPTIONS = [1, 2, 3, 5, 10]
// The share of the nodes shown kept for the nodes in the rarest transfers, rather than the largest
export const RARE_NODE_SHARE = 0.2

const isSet = (value) => value !== null && value !== undefined && value !== ''

// The rows of the links that are drawn, and how many nodes and links that is of all of them
export const filterNetworkRows = (rows = [], networkColumns, { maxNodes, minAmount, minConnections } = {}) => {
  const { links, nodes } = aggregateNetworkRows(rows, networkColumns)
  const all = {
    rows,
    nodeCount: nodes.size,
    linkCount: links.size,
    totalNodeCount: nodes.size,
    totalLinkCount: links.size,
  }

  const hasMinAmount = isSet(minAmount) && Number.isFinite(Number(minAmount))
  const hasMinConnections = minConnections > 1
  if (!hasMinAmount && !hasMinConnections && !(maxNodes && nodes.size > maxNodes)) {
    return all
  }

  // Links of at least the amount, and who each node is connected to through them
  const neighbors = new Map()
  const connect = (id, other) => {
    if (!neighbors.has(id)) {
      neighbors.set(id, new Set())
    }
    neighbors.get(id).add(other)
  }
  const amountLinks = []
  links.forEach((link, key) => {
    if (hasMinAmount && Math.abs(link.weight) < Number(minAmount)) {
      return
    }
    amountLinks.push(key)
    connect(link.source, link.target)
    connect(link.target, link.source)
  })

  // Nodes with enough connections, largest first by everything sent and received
  const getSize = (id) => Math.abs(nodes.get(id).amountSent) + Math.abs(nodes.get(id).amountReceived)
  const candidates = Array.from(neighbors.keys()).filter((id) => neighbors.get(id).size >= (minConnections || 1))
  candidates.sort((a, b) => getSize(b) - getSize(a))
  const isCut = !!maxNodes && candidates.length > maxNodes
  const keptNodes = new Set(isCut ? candidates.slice(0, maxNodes - Math.floor(maxNodes * RARE_NODE_SHARE)) : candidates)
  if (isCut) {
    // The rest go to the nodes in the rarest transfers (the fewest between the pair in the whole result, see
    // rankLinksByRarity), a pair at a time so their link is drawn; any room left goes to the next largest
    const isCandidate = new Set(candidates)
    const pairs = new Map()
    amountLinks.forEach((key) => {
      const link = links.get(key)
      if (isCandidate.has(link.source) && isCandidate.has(link.target)) {
        pairs.set(key, link)
      }
    })
    rankLinksByRarity(pairs, (key) => pairs.get(key).count).some((key) => {
      const { source, target } = pairs.get(key)
      const added = [source, target].filter((id) => !keptNodes.has(id))
      if (keptNodes.size + added.length <= maxNodes) {
        added.forEach((id) => keptNodes.add(id))
      }
      return keptNodes.size >= maxNodes
    })
    candidates.forEach((id) => keptNodes.size < maxNodes && keptNodes.add(id))
  }

  // A link is drawn when both its ends are; a node is drawn when one of its links is
  const shownLinks = new Set()
  const shownNodes = new Set()
  amountLinks.forEach((key) => {
    const { source, target } = links.get(key)
    if (keptNodes.has(source) && keptNodes.has(target)) {
      shownLinks.add(key)
      shownNodes.add(source)
      shownNodes.add(target)
    }
  })

  return {
    ...all,
    rows: rows.filter((row) => {
      const edge = getRowEdge(row, networkColumns)
      return edge && shownLinks.has(getLinkKey(edge.source, edge.target))
    }),
    nodeCount: shownNodes.size,
    linkCount: shownLinks.size,
  }
}
