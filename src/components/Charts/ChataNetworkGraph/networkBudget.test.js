import {
  MAX_PAUSED_LINKS,
  MAX_PLAYING_LINKS,
  getBudgetedLinks,
  getExtraNodePositions,
  rankLinksByRarity,
} from './networkBudget'

// A period's links: key → { source, target, weight }
const makeLinks = (entries) =>
  new Map(entries.map(([source, target, weight]) => [`${source}->${target}`, { source, target, weight }]))

describe('rankLinksByRarity', () => {
  test('puts the pairs with the fewest transfers in the whole result first, then the larger in the period', () => {
    const links = makeLinks([
      ['A', 'B', 100],
      ['A', 'C', 1],
      ['A', 'D', 5],
      ['A', 'E', -50],
    ])
    const counts = { 'A->B': 40, 'A->C': 1, 'A->D': 1, 'A->E': 3 }
    expect(rankLinksByRarity(links, (key) => counts[key])).toEqual(['A->D', 'A->C', 'A->E', 'A->B'])
  })
})

describe('getBudgetedLinks', () => {
  test('under the budget, every link and both its ends are shown', () => {
    const links = makeLinks([
      ['A', 'B', 1],
      ['B', 'C', 2],
    ])
    const budget = getBudgetedLinks(links, 10, () => 1)
    expect(Array.from(budget.links)).toEqual(['A->B', 'B->C'])
    expect(Array.from(budget.nodes).sort()).toEqual(['A', 'B', 'C'])
  })

  test('over the budget, the rarest are kept, and only their ends are shown', () => {
    const links = makeLinks(Array.from({ length: 10 }, (_, i) => [`S ${i}`, `T ${i}`, i + 1]))
    // Pairs 0-4 are frequent, 5-9 rare
    const budget = getBudgetedLinks(links, 3, (key) => (Number(key.split(' ')[1].split('-')[0]) < 5 ? 20 : 1))
    expect(Array.from(budget.links)).toEqual(['S 9->T 9', 'S 8->T 8', 'S 7->T 7'])
    expect(Array.from(budget.nodes).sort()).toEqual(['S 7', 'S 8', 'S 9', 'T 7', 'T 8', 'T 9'])
  })

  test('playing shows up to 500 links; paused, up to 3,000', () => {
    expect(MAX_PLAYING_LINKS).toBe(500)
    expect(MAX_PAUSED_LINKS).toBe(3000)
    const links = makeLinks(Array.from({ length: 3200 }, (_, i) => ['Hub', `T ${i}`, i]))
    expect(getBudgetedLinks(links, MAX_PLAYING_LINKS, () => 1).links.size).toBe(500)
    const paused = getBudgetedLinks(links, MAX_PAUSED_LINKS, () => 1)
    expect(paused.links.size).toBe(3000)
    // The largest of equally rare links
    expect(paused.links.has('Hub->T 3199')).toBe(true)
    expect(paused.links.has('Hub->T 199')).toBe(false)
  })
})

describe('getExtraNodePositions', () => {
  const drawnNodes = [
    { id: 'A', x: 0, y: 0, originalRadius: 10 },
    { id: 'B', x: 400, y: 0, originalRadius: 10 },
    { id: 'C', x: 200, y: 300, originalRadius: 10 },
  ]
  const links = [
    // X has one transfer with A and three with B: it goes beside B
    { source: 'A', target: 'X', count: 1 },
    { source: 'X', target: 'B', count: 3 },
    { source: 'B', target: 'Y', count: 1 },
    // Z and W have no drawn neighbour
    { source: 'Z', target: 'W', count: 2 },
    { source: 'A', target: 'B', count: 9 },
  ]
  const nodeIds = ['A', 'B', 'C', 'X', 'Y', 'Z', 'W']

  test('an extra node goes in a small ring around the drawn node it has the most transfers with', () => {
    const positions = getExtraNodePositions(drawnNodes, nodeIds, links)
    expect(positions.has('A')).toBe(false)
    const distanceTo = (id, node) => Math.hypot(positions.get(id).x - node.x, positions.get(id).y - node.y)
    expect(distanceTo('X', drawnNodes[1])).toBeLessThan(60)
    expect(distanceTo('X', drawnNodes[1])).toBeGreaterThan(10)
    expect(distanceTo('Y', drawnNodes[1])).toBeLessThan(60)
    // Not on top of each other
    expect(positions.get('X')).not.toEqual(positions.get('Y'))
  })

  test('an extra node with no drawn neighbour goes on a ring outside the drawn graph', () => {
    const positions = getExtraNodePositions(drawnNodes, nodeIds, links)
    ;['Z', 'W'].forEach((id) => {
      const { x, y } = positions.get(id)
      expect(x < 0 || x > 400 || y < 0 || y > 300).toBe(true)
    })
    expect(positions.get('Z')).not.toEqual(positions.get('W'))
  })

  test('is worked out the same way every time', () => {
    expect(getExtraNodePositions(drawnNodes, nodeIds, links)).toEqual(getExtraNodePositions(drawnNodes, nodeIds, links))
  })
})
