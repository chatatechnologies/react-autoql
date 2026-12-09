// Playing a large network over time: what's drawn is decided once (see networkFilters.js), and a period only
// lights up and dims it. An isolated transfer to a small wallet matters more than one more transfer between two
// big ones, so a period's links are lit rarest first, within a budget: fewer while playing, so each period draws
// quickly, and more while paused on one. Kept apart from the chart so it can be tested without a DOM.

// How many of a period's links are drawn while playing, and while paused on it
export const MAX_PLAYING_LINKS = 500
export const MAX_PAUSED_LINKS = 3000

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
