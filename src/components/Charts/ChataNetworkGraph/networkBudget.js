// Playing a large network over time: the drawn graph is its largest nodes, laid out once, but a period can
// hold activity on nodes outside it ("extra" nodes), and an isolated transfer to a small wallet matters more
// than one more transfer between two big ones. So a period is drawn from all of the rows, rarest first, within
// a budget: fewer links while playing, so each period draws quickly, and more while paused on one. Extra nodes
// aren't laid out by the force simulation (too slow at thousands): each is placed beside the drawn node it has
// the most transfers with, once, so it's in the same place every time it appears. Kept apart from the chart so
// it can be tested without a DOM.

// How many of a period's links are drawn while playing, and while paused on it
export const MAX_PLAYING_LINKS = 500
export const MAX_PAUSED_LINKS = 3000

// Extra nodes around a drawn node: how far out the ring starts past its edge, and how much room each one gets
const EXTRA_RING_GAP = 8
const EXTRA_NODE_SPACING = 9
// Extra nodes with no drawn neighbour go on a ring this far outside the drawn graph
const OUTER_RING_MARGIN = 40

// Rarest first: the fewest transfers between the pair in the whole result, then the largest in the period (by
// size, so a large negative amount counts as large). `getCount(key)` gives a link's transfers in the result.
export const compareByRarity =
  (getCount = () => 0) =>
  (a, b) =>
    (getCount(a.key) ?? 0) - (getCount(b.key) ?? 0) || Math.abs(b.weight) - Math.abs(a.weight)

// A period's links (key → { weight }), rarest first
export const rankLinksByRarity = (links, getCount) => {
  const entries = []
  links.forEach(({ weight }, key) => entries.push({ key, weight }))
  entries.sort(compareByRarity(getCount))
  return entries.map(({ key }) => key)
}

// The links drawn for a period (key → { source, target, weight }): all of them up to `max`, otherwise the
// rarest; and the nodes at their ends
export const getBudgetedLinks = (links, max, getCount) => {
  const keys = links.size > max ? rankLinksByRarity(links, getCount).slice(0, max) : Array.from(links.keys())
  const nodes = new Set()
  keys.forEach((key) => {
    const { source, target } = links.get(key)
    nodes.add(source)
    nodes.add(target)
  })
  return { links: new Set(keys), nodes }
}

// Where each node outside the drawn graph goes, worked out from the drawn nodes' places ({ id, x, y,
// originalRadius }), every node's id, and every link ({ source, target, count }, by id). A node goes in a small
// ring around the drawn node it has the most transfers with, spread evenly like a sunflower's seeds, in the
// order the nodes are given; one with no drawn neighbour goes on a ring outside the drawn graph.
export const getExtraNodePositions = (drawnNodes = [], nodeIds = [], links = []) => {
  const drawn = new Map(drawnNodes.map((d) => [d.id, d]))

  // Per extra node, its transfers with each drawn node
  const transfers = new Map()
  links.forEach(({ source, target, count }) => {
    const sourceIsDrawn = drawn.has(source)
    if (sourceIsDrawn === drawn.has(target)) {
      return
    }
    const [extra, neighbour] = sourceIsDrawn ? [target, source] : [source, target]
    if (!transfers.has(extra)) {
      transfers.set(extra, new Map())
    }
    const counts = transfers.get(extra)
    counts.set(neighbour, (counts.get(neighbour) ?? 0) + (count ?? 1))
  })

  const around = new Map()
  const unplaced = []
  nodeIds.forEach((id) => {
    if (drawn.has(id)) {
      return
    }
    const counts = transfers.get(id)
    if (!counts) {
      unplaced.push(id)
      return
    }
    let best
    let bestCount = -Infinity
    counts.forEach((count, neighbour) => {
      if (count > bestCount) {
        best = neighbour
        bestCount = count
      }
    })
    if (!around.has(best)) {
      around.set(best, [])
    }
    around.get(best).push(id)
  })

  const positions = new Map()
  // Each seed gets the same area outside the drawn node's ring, however many there are
  around.forEach((ids, neighbourId) => {
    const neighbour = drawn.get(neighbourId)
    const inner = (neighbour.originalRadius || 0) + EXTRA_RING_GAP
    ids.forEach((id, i) => {
      const distance = Math.sqrt(inner * inner + (i + 0.5) * EXTRA_NODE_SPACING * EXTRA_NODE_SPACING)
      const angle = i * Math.PI * (3 - Math.sqrt(5))
      positions.set(id, { x: neighbour.x + distance * Math.cos(angle), y: neighbour.y + distance * Math.sin(angle) })
    })
  })

  if (unplaced.length) {
    // A loop, not Math.min(...): spreading thousands of values goes past Safari's argument limit
    let xMin = Infinity
    let xMax = -Infinity
    let yMin = Infinity
    let yMax = -Infinity
    drawn.forEach(({ x, y }) => {
      xMin = Math.min(xMin, x)
      xMax = Math.max(xMax, x)
      yMin = Math.min(yMin, y)
      yMax = Math.max(yMax, y)
    })
    const centre = drawn.size ? { x: (xMin + xMax) / 2, y: (yMin + yMax) / 2 } : { x: 0, y: 0 }
    const radius = (drawn.size ? Math.hypot(xMax - xMin, yMax - yMin) / 2 : 0) + OUTER_RING_MARGIN
    // As many as fit around the ring, then another ring outside it
    const perRing = Math.max(8, Math.floor((2 * Math.PI * radius) / EXTRA_NODE_SPACING))
    unplaced.forEach((id, i) => {
      const ring = Math.floor(i / perRing)
      const angle = (2 * Math.PI * (i % perRing)) / perRing + ring * 0.5
      const distance = radius + ring * EXTRA_NODE_SPACING
      positions.set(id, { x: centre.x + distance * Math.cos(angle), y: centre.y + distance * Math.sin(angle) })
    })
  }
  return positions
}
