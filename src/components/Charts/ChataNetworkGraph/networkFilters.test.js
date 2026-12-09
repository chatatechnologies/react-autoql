import { filterNetworkRows } from './networkFilters'

const networkColumns = { sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 2 }

// A hub, Alice, sending to everyone; Bob and Carol also send to each other; Dan → Erin is small and apart
const rows = [
  ['Alice', 'Bob', 100],
  ['Alice', 'Carol', 80],
  ['Alice', 'Dan', 5],
  ['Bob', 'Carol', 40],
  ['Carol', 'Bob', 30],
  ['Dan', 'Erin', 1],
]

describe('filterNetworkRows', () => {
  test('leaves a network that fits as it is', () => {
    const result = filterNetworkRows(rows, networkColumns, { maxNodes: 500 })
    expect(result.rows).toBe(rows)
    expect(result).toEqual(
      expect.objectContaining({ nodeCount: 5, totalNodeCount: 5, linkCount: 6, totalLinkCount: 6 }),
    )
  })

  test('keeps the largest nodes by everything sent and received, and the links between them', () => {
    // Alice 185, Bob 170, Carol 150, Dan 6, Erin 1
    const result = filterNetworkRows(rows, networkColumns, { maxNodes: 3 })
    expect(result.rows).toEqual([rows[0], rows[1], rows[3], rows[4]])
    expect(result).toEqual(
      expect.objectContaining({ nodeCount: 3, totalNodeCount: 5, linkCount: 4, totalLinkCount: 6 }),
    )
  })

  test('leaves out links under a minimum amount, and nodes left with none', () => {
    const result = filterNetworkRows(rows, networkColumns, { minAmount: 30 })
    expect(result.rows).toEqual([rows[0], rows[1], rows[3], rows[4]])
    expect(result.nodeCount).toBe(3)
  })

  test('the minimum amount is by size, so a large negative link is kept', () => {
    const negative = [['Fay', 'Gus', -500]]
    expect(filterNetworkRows([...rows, ...negative], networkColumns, { minAmount: 30 }).rows).toEqual([
      rows[0],
      rows[1],
      rows[3],
      rows[4],
      ...negative,
    ])
  })

  test('a link of zero amounts is under a minimum amount of 1', () => {
    const zero = [
      ['Fay', 'Gus', 0],
      ['Fay', 'Gus', '0'],
    ]
    expect(filterNetworkRows([...rows, ...zero], networkColumns, { minAmount: 1 }).rows).toEqual(rows)
  })

  test('the minimum amount is for all of a link, not each row', () => {
    const repeated = [
      ['Fay', 'Gus', 20],
      ['Fay', 'Gus', 20],
    ]
    expect(filterNetworkRows(repeated, networkColumns, { minAmount: 30 }).rows).toEqual(repeated)
  })

  test('leaves out nodes with fewer connections than the minimum', () => {
    // Erin has one connection, Dan two, everyone else three or two
    const result = filterNetworkRows(rows, networkColumns, { minConnections: 2 })
    expect(result.rows.some((row) => row.includes('Erin'))).toBe(false)
    expect(result.rows).toContain(rows[2])
  })

  test('with no weight column, the minimum amount counts rows', () => {
    const counted = { ...networkColumns, weightColumnIndex: null }
    const result = filterNetworkRows([...rows, ['Alice', 'Bob', 1]], counted, { minAmount: 2 })
    expect(result.rows).toEqual([rows[0], ['Alice', 'Bob', 1]])
  })

  test('L4 keeps the nodes of the rarest transfers, even when they are not among the largest', () => {
    // Twelve large wallets trading often, and two tiny ones trading once
    const big = Array.from({ length: 12 }, (_, i) => `Big ${i}`)
    const frequent = []
    big.forEach((a, i) => {
      for (let n = 0; n < 3; n++) {
        frequent.push([a, big[(i + 1) % 12], 1000 + i])
      }
    })
    const all = [...frequent, ['Tiny A', 'Tiny B', 1]]
    // 10 nodes: the 8 largest, and 2 for the rarest transfers
    const result = filterNetworkRows(all, networkColumns, { maxNodes: 10 })
    expect(result.nodeCount).toBe(10)
    expect(result.rows).toContainEqual(['Tiny A', 'Tiny B', 1])
  })
})
