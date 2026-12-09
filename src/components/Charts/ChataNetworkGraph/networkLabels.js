// Node names on the network graph, placed on screen. A label goes under its node at a fixed font size, so it's
// the same size at any zoom (drawn outside the zoomed group, see the chart's label layer). Groups (eg.
// organizations) are labelled first, then individual nodes, biggest first. A label is left out when it would
// overlap a label already placed or another node, or not be wholly inside the plot area: so packed nodes get
// labels only once zoomed in far enough to spread them apart, and of two labels that would collide, the
// smaller node's is the one left out. A group's label that has no room under its node goes above or beside it.
// Kept apart from the chart so it can be tested without a DOM.

export const NODE_LABEL_FONT_SIZE = 11
// A rough average glyph width, so text isn't measured in the DOM (as the treemap does)
const CHAR_WIDTH = NODE_LABEL_FONT_SIZE * 0.6
const GROUP_CHAR_WIDTH = NODE_LABEL_FONT_SIZE * 0.68
export const NODE_LABEL_MAX_WIDTH = 120
const LINE_HEIGHT = NODE_LABEL_FONT_SIZE + 3
// Between the node's edge and the top of its label
const LABEL_GAP = 2
// Labels and nodes are looked up by the cells of a grid this size, so each check only looks nearby
const CELL_SIZE = 64

// A long name is shortened with "…" to the widest a label may be
export const getNodeLabelText = (name, charWidth = CHAR_WIDTH) => {
  const text = `${name ?? ''}`
  const maxChars = Math.floor(NODE_LABEL_MAX_WIDTH / charWidth)
  return text.length <= maxChars ? text : `${text.substring(0, maxChars - 1)}…`
}

export const boxesOverlap = (a, b) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

const circleOverlapsBox = (circle, box) => {
  const dx = circle.x - Math.max(box.left, Math.min(circle.x, box.left + box.width))
  const dy = circle.y - Math.max(box.top, Math.min(circle.y, box.top + box.height))
  return dx * dx + dy * dy < circle.r * circle.r
}

const makeGrid = () => {
  const cells = new Map()
  const eachCell = ({ left, top, width, height }, callback) => {
    for (let cx = Math.floor(left / CELL_SIZE); cx <= Math.floor((left + width) / CELL_SIZE); cx++) {
      for (let cy = Math.floor(top / CELL_SIZE); cy <= Math.floor((top + height) / CELL_SIZE); cy++) {
        callback(`${cx},${cy}`)
      }
    }
  }
  return {
    add: (box, item) =>
      eachCell(box, (key) => {
        if (!cells.has(key)) {
          cells.set(key, [])
        }
        cells.get(key).push(item)
      }),
    some: (box, test) => {
      let found = false
      eachCell(box, (key) => {
        found = found || !!cells.get(key)?.some(test)
      })
      return found
    },
  }
}

// Between a node's edge and a label beside it
const SIDE_GAP = 4

// Where a label can go around its node, in the order tried: under it, and for a group, which should always be
// named where there's room, above it, then to its right and its left
const getLabelBoxes = (d, labelWidth) => {
  const below = { left: d.x - labelWidth / 2, top: d.y + d.r + LABEL_GAP, width: labelWidth, height: LINE_HEIGHT }
  if (!d.isGroup) {
    return [below]
  }
  const beside = { top: d.y - LINE_HEIGHT / 2, width: labelWidth, height: LINE_HEIGHT }
  return [
    below,
    { ...below, top: d.y - d.r - LABEL_GAP - LINE_HEIGHT },
    { ...beside, left: d.x + d.r + SIDE_GAP },
    { ...beside, left: d.x - d.r - SIDE_GAP - labelWidth },
  ]
}

// `candidates`: the nodes on screen, `{ id, name, x, y, r, size, isGroup }` in screen pixels (r is the radius
// drawn). `width` / `height`: the plot area; `reserved`: areas labels must keep clear of (eg. the buttons, the
// timeline); `obstacles`: other small boxes they must keep clear of (eg. the groups' member counts).
// Returns the labels to draw, `{ id, text, x, y, fontSize }` (x is the middle, y the baseline) with their
// boxes (`left`, `top`, `width`, `height`).
export const placeNodeLabels = (candidates, { width, height, reserved = [], obstacles = [] }) => {
  const isInView = (box) =>
    box.left >= 0 && box.top >= 0 && box.left + box.width <= width && box.top + box.height <= height
  const nodes = makeGrid()
  candidates.forEach((d) => nodes.add({ left: d.x - d.r, top: d.y - d.r, width: 2 * d.r, height: 2 * d.r }, d))
  const ordered = candidates
    .slice()
    .sort((a, b) => (b.isGroup ? 1 : 0) - (a.isGroup ? 1 : 0) || b.size - a.size || (a.id < b.id ? -1 : 1))
  const labels = makeGrid()
  obstacles.forEach((box) => labels.add(box, box))
  const placed = []
  ordered.forEach((d) => {
    const text = getNodeLabelText(d.name, d.isGroup ? GROUP_CHAR_WIDTH : CHAR_WIDTH)
    if (!text) {
      return
    }
    const labelWidth = text.length * (d.isGroup ? GROUP_CHAR_WIDTH : CHAR_WIDTH)
    const box = getLabelBoxes(d, labelWidth).find(
      (option) =>
        isInView(option) &&
        !reserved.some((area) => boxesOverlap(area, option)) &&
        !labels.some(option, (other) => boxesOverlap(other, option)) &&
        !nodes.some(option, (other) => other !== d && circleOverlapsBox(other, option)),
    )
    if (!box) {
      return
    }
    const label = {
      id: d.id,
      text,
      isGroup: !!d.isGroup,
      x: box.left + labelWidth / 2,
      y: box.top + NODE_LABEL_FONT_SIZE - 1,
      fontSize: NODE_LABEL_FONT_SIZE,
      ...box,
    }
    labels.add(box, label)
    placed.push(label)
  })
  return placed
}
