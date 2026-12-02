import { getFocusedElements, getFocusTransfers, MAX_FOCUS_TRANSFERS } from './networkFocus'
import { getDrawnEnd, getMemberNodeId } from './networkGrouping'

const links = [
  { key: 'A->B', source: 'A', target: 'B' },
  { key: 'B->C', source: 'B', target: 'C' },
  { key: 'D->E', source: 'D', target: 'E' },
]

describe('getFocusedElements', () => {
  test('a node keeps itself, its links and their other ends', () => {
    const focused = getFocusedElements({ kind: 'node', id: 'B' }, links)
    expect([...focused.nodes].sort()).toEqual(['A', 'B', 'C'])
    expect([...focused.links].sort()).toEqual(['A->B', 'B->C'])
  })

  test('a link keeps only itself and its two ends', () => {
    const focused = getFocusedElements({ kind: 'link', source: 'A', target: 'B' }, links)
    expect([...focused.nodes].sort()).toEqual(['A', 'B'])
    expect([...focused.links]).toEqual(['A->B'])
  })

  test('an open group stands for its drawn members', () => {
    const focused = getFocusedElements({ kind: 'node', id: 'Org' }, links, (id) => (id === 'Org' ? ['D'] : [id]))
    expect([...focused.nodes].sort()).toEqual(['D', 'E'])
  })

  test('nothing focused, nothing dimmed', () => {
    expect(getFocusedElements(null, links)).toBeNull()
  })
})

describe('getFocusTransfers', () => {
  const columns = { sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 3 }
  const rows = [
    ['A', 'B', '2024-01-10', 1],
    ['B', 'A', null, 2],
    ['A', 'C', '2024-03-01', 3],
    ['C', 'D', '2024-04-01', 4],
    ['A', 'B', '2024-02-10', 5],
  ]

  test("a node's transfers, newest first, those with no time last, saying who with and which way", () => {
    const { transfers, total } = getFocusTransfers(
      rows,
      { kind: 'node', id: 'A' },
      {
        matchColumns: columns,
        timeColumnIndex: 2,
      },
    )
    expect(total).toBe(4)
    expect(transfers.map((transfer) => transfer.row[3])).toEqual([3, 5, 1, 2])
    expect(transfers.map((transfer) => [transfer.counterparty, transfer.sent])).toEqual([
      ['C', true],
      ['B', true],
      ['B', true],
      ['B', false],
    ])
    expect(transfers[0].key).toBe('A->C')
  })

  test("a link's transfers are the ones along it", () => {
    const { transfers } = getFocusTransfers(
      rows,
      { kind: 'link', source: 'A', target: 'B' },
      {
        matchColumns: columns,
        timeColumnIndex: 2,
      },
    )
    expect(transfers.map((transfer) => transfer.row[3])).toEqual([5, 1])
  })

  test('without a time column, in the order of the data, up to the most there can be', () => {
    const many = Array.from({ length: MAX_FOCUS_TRANSFERS + 10 }, (_, i) => ['A', `N ${i}`, null, i])
    const { transfers, total } = getFocusTransfers(many, { kind: 'node', id: 'A' }, { matchColumns: columns })
    expect(total).toBe(MAX_FOCUS_TRANSFERS + 10)
    expect(transfers).toHaveLength(MAX_FOCUS_TRANSFERS)
    expect(transfers[0].row[3]).toBe(0)
  })

  test("an open group's transfers are its members', each on the link it's drawn as", () => {
    // Wallets (0, 1) in organizations (2, 3); Acme is open
    const walletRows = [
      ['w1', 'w2', 'Acme', 'Globex'],
      ['w3', 'w1', 'Globex', 'Acme'],
      ['w4', 'w5', 'Globex', 'Globex'],
    ]
    const groupColumns = { sourceColumnIndex: 2, targetColumnIndex: 3, weightColumnIndex: null }
    const drawnColumns = {
      ...groupColumns,
      openGroups: {
        groups: new Set(['Acme']),
        sourceColumnIndex: 0,
        targetColumnIndex: 1,
        groupNames: new Set(['Acme', 'Globex']),
      },
    }
    const { transfers } = getFocusTransfers(
      walletRows,
      { kind: 'node', id: 'Acme' },
      {
        matchColumns: groupColumns,
        drawnColumns,
      },
    )
    expect(transfers.map((transfer) => transfer.key)).toEqual(['w1->Globex', 'Globex->w1'])
  })
})

describe('drawing open groups', () => {
  const openGroups = {
    groups: new Set(['Acme']),
    sourceColumnIndex: 0,
    targetColumnIndex: 1,
    groupNames: new Set(['Acme', 'w9']),
  }

  test('an end in an open group is drawn as its member, anything else as its group', () => {
    expect(getDrawnEnd(['w1', 'w2'], 'Acme', 'source', openGroups)).toBe('w1')
    expect(getDrawnEnd(['w1', 'w2'], 'Acme', 'target', openGroups)).toBe('w2')
    expect(getDrawnEnd(['w1', 'w2'], 'Globex', 'source', openGroups)).toBe('Globex')
    expect(getDrawnEnd(['w1', 'w2'], 'Acme', 'source', undefined)).toBe('Acme')
  })

  test('a member named like a group is drawn apart from it', () => {
    expect(getMemberNodeId('w9', openGroups.groupNames)).not.toBe('w9')
    expect(getMemberNodeId('w1', openGroups.groupNames)).toBe('w1')
  })
})
