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
  test("two groups whose labels would overlap: the bigger one's label is under it, the smaller's goes elsewhere", () => {
    const labels = placeNodeLabels(
      [
        node('Small Org', 300, 200, 8, { isGroup: true }),
        node('Big Org', 330, 204, 20, { isGroup: true }),
        node('Far Org', 100, 80, 5, { isGroup: true }),
      ],
      bounds,
    )
    expect(labels.map((label) => label.text).sort()).toEqual(['Big Org', 'Far Org', 'Small Org'])
    const big = labels.find((label) => label.id === 'Big Org')
    const small = labels.find((label) => label.id === 'Small Org')
    expect(big.x).toBe(330)
    expect(big.top).toBeGreaterThan(204)
    expect(boxesOverlap(big, small)).toBe(false)
  })

  test("two groups with no room for the smaller one's label: only the bigger one is labelled", () => {
    const labels = placeNodeLabels(
      [node('Small Org', 300, 200, 4, { isGroup: true }), node('Big Org', 306, 202, 20, { isGroup: true })],
      bounds,
    )
    expect(labels.map((label) => label.text)).toEqual(['Big Org'])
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

describe('K8 every group is labelled where there is room for its label', () => {
  test('a group with no room under it is labelled above it, or else beside it', () => {
    // Each top group has another right under it, too close for a label between them
    const candidates = [
      node('Acme', 200, 150, 10, { isGroup: true }),
      node('Globex', 200, 178, 10, { isGroup: true }),
      node('Initech', 400, 150, 10, { isGroup: true }),
      node('Umbrella', 400, 178, 10, { isGroup: true }),
    ]
    const labels = placeNodeLabels(candidates, bounds)
    expect(labels.map((label) => label.id).sort()).toEqual(['Acme', 'Globex', 'Initech', 'Umbrella'])
    const acme = labels.find((label) => label.id === 'Acme')
    expect(acme.top + acme.height).toBeLessThanOrEqual(150 - 10)
    // Under its node where there's room, as before
    const globex = labels.find((label) => label.id === 'Globex')
    expect(globex.top).toBeGreaterThanOrEqual(178 + 10)
    expect(globex.x).toBe(200)

    // No room above either: beside it
    const [beside] = placeNodeLabels([node('Acme', 200, 150, 10, { isGroup: true })], {
      ...bounds,
      reserved: [
        { left: 150, top: 100, width: 100, height: 40 },
        { left: 150, top: 160, width: 100, height: 40 },
      ],
    })
    expect(beside.left >= 210 || beside.left + beside.width <= 190).toBe(true)
  })

  test('labels keep clear of obstacles such as member counts, and of each other', () => {
    const count = { left: 190, top: 165, width: 20, height: 12 }
    const labels = placeNodeLabels([node('Acme', 200, 150, 10, { isGroup: true })], { ...bounds, obstacles: [count] })
    expect(labels).toHaveLength(1)
    expect(boxesOverlap(labels[0], count)).toBe(false)
  })

  test('an individual node is still only labelled under it', () => {
    const labels = placeNodeLabels([node('Wallet 1', 200, 150, 10), node('Wallet 2', 200, 178, 10)], bounds)
    expect(labels.map((label) => label.id)).toEqual(['Wallet 2'])
  })
})
