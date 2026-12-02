import {
  NODE_LABEL_FONT_SIZE,
  NODE_LABEL_MAX_WIDTH,
  boxesOverlap,
  getNodeLabelText,
  placeNodeLabels,
} from './networkLabels'

const bounds = { width: 700, height: 400 }
const node = (id, x, y, r = 6, props = {}) => ({ id, name: id, x, y, r, size: r, isGroup: false, ...props })

describe('getNodeLabelText', () => {
  test('a short name is kept; a long one is shortened with "…" to the widest label', () => {
    expect(getNodeLabelText('Acme')).toBe('Acme')
    const long = 'A very long organization name that goes on and on and on'
    const text = getNodeLabelText(long)
    expect(text.endsWith('…')).toBe(true)
    expect(text.length).toBeLessThan(long.length)
    expect(placeNodeLabels([node(long, 300, 200)], bounds)[0].width).toBeLessThanOrEqual(NODE_LABEL_MAX_WIDTH)
  })
})

describe('E3 labels never overlap: the smaller node is left out', () => {
  test('two groups whose labels would overlap: only the bigger one is labelled', () => {
    const labels = placeNodeLabels(
      [
        node('Small Org', 300, 200, 8, { isGroup: true }),
        node('Big Org', 330, 204, 20, { isGroup: true }),
        node('Far Org', 100, 80, 5, { isGroup: true }),
      ],
      bounds,
    )
    expect(labels.map((label) => label.text).sort()).toEqual(['Big Org', 'Far Org'])
  })

  test('groups are labelled before individual nodes, then biggest first', () => {
    const labels = placeNodeLabels(
      [node('Wallet 1', 300, 200, 10), node('Acme', 330, 200, 6, { isGroup: true })],
      bounds,
    )
    expect(labels.map((label) => label.id)).toEqual(['Acme'])
  })

  test('no two placed labels overlap, whatever the layout', () => {
    const candidates = Array.from({ length: 300 }, (_, i) =>
      node(`Node ${i}`, (i * 37) % 680, (i * 53) % 380, 2 + (i % 9), { isGroup: i % 3 === 0 }),
    )
    const labels = placeNodeLabels(candidates, bounds)
    expect(labels.length).toBeGreaterThan(0)
    labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => expect(boxesOverlap(a, b)).toBe(false)))
  })

  test('a label outside the plot area or over a reserved area is left out', () => {
    const labels = placeNodeLabels([node('Edge', 5, 200), node('Under buttons', 680, 50), node('Inside', 300, 300)], {
      ...bounds,
      reserved: [{ left: 650, top: 0, width: 50, height: 220 }],
    })
    expect(labels.map((label) => label.id)).toEqual(['Inside'])
  })
})

describe('E4 an individual node is labelled only when its label fits', () => {
  test('packed together, inner nodes are not labelled; spread out (zoomed in), they all are', () => {
    const grid = (spacing) =>
      Array.from({ length: 25 }, (_, i) =>
        node(`Wallet ${i}`, 250 + (i % 5) * spacing, 100 + Math.floor(i / 5) * spacing, 2),
      )
    const packed = placeNodeLabels(grid(12), bounds)
    // The middle node's label would sit on the node below it
    expect(packed.some((label) => label.id === 'Wallet 12')).toBe(false)
    expect(packed.length).toBeLessThan(25)
    const spread = placeNodeLabels(grid(12 * 6), { width: 1000, height: 1000 })
    expect(spread).toHaveLength(25)
  })

  test('a label is a constant size on screen: the font size is fixed and the box only depends on the text', () => {
    const [label] = placeNodeLabels([node('Wallet 7', 300, 200, 4)], bounds)
    expect(label.fontSize).toBe(NODE_LABEL_FONT_SIZE)
    const [bigger] = placeNodeLabels([node('Wallet 7', 300, 200, 40)], bounds)
    expect(bigger.width).toBe(label.width)
    expect(bigger.height).toBe(label.height)
  })
})
