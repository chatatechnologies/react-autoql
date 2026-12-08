import {
  MAX_PAUSED_LINKS,
  MAX_PLAYING_LINKS,
  getBudgetedLinks,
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
