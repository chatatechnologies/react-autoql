import {
  addNetworkActivity,
  aggregateNetworkRows,
  getFrameTotals,
  getPeriodRows,
  getReplayDots,
  getRowEdge,
  resolveNetworkColumns,
} from './networkReplay'

const columns = [
  { name: 'sender', type: 'STRING' },
  { name: 'receiver', type: 'STRING' },
  { name: 'amount', type: 'DOLLAR_AMT' },
]
const networkColumns = { sourceColumnIndex: 0, targetColumnIndex: 1, weightColumnIndex: 2 }

describe('getRowEdge', () => {
  test('names nodes and weighs rows as the chart draws them', () => {
    expect(getRowEdge([' Alice ', 'Bob', '25.5'], networkColumns)).toEqual({
      source: 'Alice',
      target: 'Bob',
      weight: 25.5,
    })
    // A zero amount, or one that doesn't parse, is 0: it isn't counted in totals or over a minimum amount
    expect(getRowEdge(['Alice', 'Bob', 0], networkColumns).weight).toBe(0)
    expect(getRowEdge(['Alice', 'Bob', 'n/a'], networkColumns).weight).toBe(0)
  })

  test("a period's total leaves out zero amounts", () => {
    const frames = [
      {
        rows: [
          ['Alice', 'Bob', 0],
          ['Alice', 'Bob', 0],
        ],
      },
      { rows: [['Alice', 'Bob', 5]] },
    ]
    expect(getFrameTotals(frames, false, networkColumns)).toEqual([0, 5])
  })

  test('weighs each row as 1 with no weight column', () => {
    expect(getRowEdge(['Alice', 'Bob', 50], { ...networkColumns, weightColumnIndex: null }).weight).toBe(1)
  })
})

describe('resolveNetworkColumns', () => {
  test('keeps picked columns', () => {
    expect(
      resolveNetworkColumns(columns, { sourceColumnIndex: 1, targetColumnIndex: 0, weightColumnIndex: 2 }),
    ).toEqual({ sourceColumnIndex: 1, targetColumnIndex: 0, weightColumnIndex: 2 })
  })

  test('the Count option weighs each row as 1', () => {
    expect(
      resolveNetworkColumns(columns, {
        sourceColumnIndex: 0,
        targetColumnIndex: 1,
        weightColumnIndex: 2,
        countAsWeight: true,
      }).weightColumnIndex,
    ).toBeNull()
  })
})

describe('aggregateNetworkRows', () => {
  test('adds up each link and node', () => {
    const { links, nodes } = aggregateNetworkRows(
      [
        ['Alice', 'Bob', 10],
        ['Alice', 'Bob', 5],
        ['Bob', 'Carol', 2],
      ],
      networkColumns,
    )
    expect(links.get('Alice->Bob')).toEqual({ source: 'Alice', target: 'Bob', weight: 15, count: 2 })
    expect(links.get('Bob->Carol')).toEqual({ source: 'Bob', target: 'Carol', weight: 2, count: 1 })
    const bob = nodes.get('Bob')
    expect(bob.amountReceived).toBe(15)
    expect(bob.amountSent).toBe(2)
    expect(bob.totalTransfers).toBe(3)
    expect(Array.from(bob.neighbors).sort()).toEqual(['Alice', 'Carol'])
  })
})

describe('getPeriodRows', () => {
  const january = ['Alice', 'Bob', 10]
  const february = ['Bob', 'Carol', 5]
  const march = ['Carol', 'Dan', 1]

  test('each period is its own rows', () => {
    const frames = [{ rows: [january] }, { rows: [february] }, { rows: [march] }]
    expect(getPeriodRows(frames, 1, false)).toEqual([february])
  })

  test("a running total's new rows are the ones past the previous period's", () => {
    const frames = [{ rows: [january] }, { rows: [january, february] }, { rows: [january, february, march] }]
    expect(getPeriodRows(frames, 0, true)).toEqual([january])
    expect(getPeriodRows(frames, 2, true)).toEqual([march])
  })
})

describe('getFrameTotals', () => {
  const frames = [
    {
      rows: [
        ['Alice', 'Bob', 10],
        ['Bob', 'Carol', 5],
      ],
    },
    { rows: [] },
    { rows: [['Carol', 'Dan', 1]] },
  ]

  test('adds up the weight in each period, with empty periods at 0', () => {
    expect(getFrameTotals(frames, false, networkColumns)).toEqual([15, 0, 1])
  })

  test('counts rows with no weight column', () => {
    expect(getFrameTotals(frames, false, { ...networkColumns, weightColumnIndex: null })).toEqual([2, 0, 1])
  })

  test('adds up to each period for a running total', () => {
    const cumulativeFrames = [frames[0], { rows: frames[0].rows }, { rows: [...frames[0].rows, ...frames[2].rows] }]
    expect(getFrameTotals(cumulativeFrames, true, networkColumns)).toEqual([15, 15, 16])
  })
})

describe('getReplayDots', () => {
  test('gives the busiest links dots first, up to the limit', () => {
    const activity = aggregateNetworkRows(
      [
        ['A', 'B', 1],
        ['C', 'D', 30],
        ['E', 'F', 7],
      ],
      networkColumns,
    )
    expect(getReplayDots(activity, 2)).toEqual([
      { key: 'C->D', weight: 30 },
      { key: 'E->F', weight: 7 },
    ])
  })

  test('gives the rarest links dots first: the fewest transfers in the whole result, then the busiest', () => {
    const activity = aggregateNetworkRows(
      [
        ['A', 'B', 1],
        ['C', 'D', 30],
        ['E', 'F', 7],
        ['G', 'H', 2],
      ],
      networkColumns,
    )
    const counts = { 'A->B': 1, 'C->D': 50, 'E->F': 4, 'G->H': 1 }
    expect(getReplayDots(activity, 3, { getCount: (key) => counts[key] })).toEqual([
      { key: 'G->H', weight: 2 },
      { key: 'A->B', weight: 1 },
      { key: 'E->F', weight: 7 },
    ])
    // Only links that are drawn get one, still up to the limit
    expect(getReplayDots(activity, 2, { getCount: (key) => counts[key], include: (key) => key !== 'G->H' })).toEqual([
      { key: 'A->B', weight: 1 },
      { key: 'E->F', weight: 7 },
    ])
  })
})

describe('addNetworkActivity', () => {
  const january = aggregateNetworkRows(
    [
      ['Alice', 'Bob', 10],
      ['Bob', 'Carol', 5],
    ],
    networkColumns,
  )
  const february = aggregateNetworkRows(
    [
      ['Alice', 'Bob', 2],
      ['Dan', 'Erin', 1],
    ],
    networkColumns,
  )

  test('adds a period to a running total, the same as counting every row so far', () => {
    const total = addNetworkActivity(january, february)
    const counted = aggregateNetworkRows(
      [
        ['Alice', 'Bob', 10],
        ['Bob', 'Carol', 5],
        ['Alice', 'Bob', 2],
        ['Dan', 'Erin', 1],
      ],
      networkColumns,
    )
    expect(total.links).toEqual(counted.links)
    expect(total.nodes).toEqual(counted.nodes)
  })

  // React can work a memo out twice, so adding to a total must give the same answer both times
  test("doesn't change the total it's given", () => {
    addNetworkActivity(january, february)
    expect(january.links.get('Alice->Bob')).toEqual(expect.objectContaining({ weight: 10, count: 1 }))
    expect(january.nodes.get('Alice').amountSent).toBe(10)
    expect(january.links.has('Dan->Erin')).toBe(false)
  })
})
