import {
  findNetworkGroupings,
  findNodeGroupColumns,
  getGroupByOptions,
  getGroupMembership,
  getDrawnEnd,
  getLargestMembers,
  getMoreNodeId,
  isAvailableGrouping,
  isSameGrouping,
} from './networkGrouping'
import { aggregateNetworkRows } from './networkReplay'

// The columns of a real transfers query
const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const columns = [
  column('t_main.date', 'Date', 'DATE'),
  column('t_main.provider_wallet', 'Provider Wallet'),
  column('a0_provider.organization', 'Provider Organization'),
  column('t_main.sender_wallet', 'Sender Wallet'),
  column('a0_sender.organization', 'Sender Organization'),
  column('t_main.amount_sent', 'Amount Sent', 'QUANTITY'),
  column('t_main.receiver_wallet', 'Receiver Wallet'),
  column('a0_receiver.organization', 'Receiver Organization'),
  column('t_main.event_id', 'Event Id'),
]
const nodeColumns = { sourceColumnIndex: 3, targetColumnIndex: 6, weightColumnIndex: 5 }
const ORGS = ['Acme', 'Globex', 'Initech', 'Umbrella']

// 40 senders and 40 receivers, each in two transfers, with someone different each time. Each wallet has one
// organization; the provider, its organization and the event id change from one transfer to the next.
const makeRows = (walletCount = 40) =>
  Array.from({ length: walletCount * 2 }, (_, i) => {
    const s = i % walletCount
    const r = i < walletCount ? (i * 7 + 3) % walletCount : (i * 11 + 5) % walletCount
    const firstHalf = i < walletCount
    return [
      firstHalf ? '2024-01-10T00:00:00.000Z' : '2024-02-10T00:00:00.000Z',
      `P ${i % 7}`,
      ORGS[(s + (firstHalf ? 0 : 1)) % 4],
      `S ${s}`,
      ORGS[s % 4],
      1 + (i % 10),
      `R ${r}`,
      ORGS[(r + 1) % 4],
      `event-${i}`,
    ]
  })

describe('findNodeGroupColumns', () => {
  const rows = makeRows()

  test('finds the organization of each wallet', () => {
    expect(findNodeGroupColumns(rows, columns, 3, [3, 6])).toEqual([4])
    expect(findNodeGroupColumns(rows, columns, 6, [3, 6])).toEqual([7])
  })

  test('rejects a column that changes within a node, the node columns, and number and date columns', () => {
    const found = findNodeGroupColumns(rows, columns, 3, [3, 6])
    // Provider Organization and Event Id change between a sender's transfers
    expect(found).not.toContain(2)
    expect(found).not.toContain(8)
    expect(found).not.toContain(3)
    expect(found).not.toContain(6)
    expect(found).not.toContain(0)
    expect(found).not.toContain(5)
  })

  test('a date or number column that would group the nodes is still not offered', () => {
    // Every sender's transfers on one day, and of one amount
    const sameDay = rows.map((row) => [`2024-01-0${(Number(row[3].slice(2)) % 9) + 1}`, ...row.slice(1)])
    const dateString = [{ ...columns[0], type: 'DATE_STRING' }, ...columns.slice(1)]
    expect(findNodeGroupColumns(sameDay, dateString, 3, [3, 6])).toEqual([4])
    const sameAmount = rows.map((row) => [...row.slice(0, 5), Number(row[3].slice(2)) % 3, ...row.slice(6)])
    expect(findNodeGroupColumns(sameAmount, columns, 3, [3, 6])).toEqual([4])
  })

  test('a few nodes in two groups still group; more than that does not', () => {
    // 1 of 40 senders (2.5%) in two organizations
    const oneOff = rows.map((row, i) => (i === 0 ? [...row.slice(0, 4), 'Other', ...row.slice(5)] : row))
    expect(findNodeGroupColumns(oneOff, columns, 3, [3, 6])).toEqual([4])
    // 4 of 40 (10%)
    const several = rows.map((row, i) => (i < 4 ? [...row.slice(0, 4), 'Other', ...row.slice(5)] : row))
    expect(findNodeGroupColumns(several, columns, 3, [3, 6])).toEqual([])
  })

  test('nodes seen only once say nothing about whether a column groups them', () => {
    // Every sender in one transfer: the event id is "consistent" for each, but that's no evidence
    const once = makeRows().slice(0, 40)
    expect(findNodeGroupColumns(once, columns, 3, [3, 6])).toEqual([])
  })

  test("a column with as many values as there are nodes, or only one, doesn't group them", () => {
    const copy = rows.map((row) => [...row.slice(0, 4), row[3], ...row.slice(5)])
    expect(findNodeGroupColumns(copy, columns, 3, [3, 6])).toEqual([])
    const single = rows.map((row) => [...row.slice(0, 4), 'Acme', ...row.slice(5)])
    expect(findNodeGroupColumns(single, columns, 3, [3, 6])).toEqual([])
  })

  test("a hidden column isn't offered", () => {
    const hidden = columns.map((col, i) => (i === 4 ? { ...col, is_visible: false } : col))
    expect(findNodeGroupColumns(rows, hidden, 3, [3, 6])).toEqual([])
  })
})

describe('findNetworkGroupings', () => {
  test('groups by the sender and receiver organizations, and counts the nodes', () => {
    const { defaultGrouping, nodeCount } = findNetworkGroupings(makeRows(), columns, nodeColumns)
    expect(defaultGrouping).toEqual({ sourceColumnIndex: 4, targetColumnIndex: 7 })
    expect(nodeCount).toBe(80)
  })

  test('nothing to group by', () => {
    expect(findNetworkGroupings([], columns, nodeColumns).defaultGrouping).toBeNull()
  })
})

// Transfers within one organization: the sender, receiver and provider are all its wallets, so every
// organization column describes every wallet, as on the user's query
const makeInternalRows = (walletCount = 40) =>
  Array.from({ length: walletCount * 2 }, (_, i) => {
    const s = i % walletCount
    const r = (s + (i < walletCount ? 4 : 8)) % walletCount
    const org = ORGS[s % 4]
    return ['2024-01-10T00:00:00.000Z', `P ${i % 7}`, org, `S ${s}`, org, 1 + (i % 10), `R ${r}`, org, `event-${i}`]
  })

describe('getGroupMembership', () => {
  test('each group knows its wallets, and each wallet its group', () => {
    const rows = makeRows()
    const { members, groupOf } = getGroupMembership(rows, nodeColumns, { sourceColumnIndex: 4, targetColumnIndex: 7 })
    // Senders S 0, S 4, ... S 36 are Acme, and receivers R 3, R 7, ... R 39
    expect(members.get('Acme').size).toBe(20)
    expect(members.get('Acme').has('S 4')).toBe(true)
    expect(members.get('Acme').has('R 3')).toBe(true)
    expect(groupOf.get('S 4')).toBe('Acme')
    expect(groupOf.get('R 3')).toBe('Acme')
  })

  test('a link between two groups sums the transfers between their members', () => {
    const rows = makeRows()
    const grouped = { ...nodeColumns, sourceColumnIndex: 4, targetColumnIndex: 7 }
    const { links } = aggregateNetworkRows(rows, grouped)
    const [from, to] = [rows[1][4], rows[1][7]]
    const between = rows.filter((row) => row[4] === from && row[7] === to)
    expect(between.length).toBeGreaterThan(1)
    expect(links.get(`${from}->${to}`).weight).toBe(between.reduce((sum, row) => sum + row[5], 0))
  })
})

describe('getLargestMembers', () => {
  test('an open group draws its largest members by the weight through them, and knows how many it has', () => {
    const rows = makeRows()
    const grouping = { sourceColumnIndex: 4, targetColumnIndex: 7 }
    const weights = new Map()
    const add = (member, weight) => weights.set(member, (weights.get(member) ?? 0) + Math.abs(weight))
    rows.forEach((row) => {
      if (row[4] === 'Acme') add(row[3], row[5])
      if (row[7] === 'Acme') add(row[6], row[5])
    })
    const expected = Array.from(weights.keys())
      .sort((a, b) => weights.get(b) - weights.get(a))
      .slice(0, 5)
    const largest = getLargestMembers(rows, nodeColumns, grouping, 'Acme', 5)
    expect(largest.total).toBe(20)
    expect(Array.from(largest.members).sort()).toEqual(expected.sort())

    // A group within the limit draws every member
    expect(getLargestMembers(rows, nodeColumns, grouping, 'Acme', 200).members.size).toBe(20)
  })
})

test('isSameGrouping', () => {
  expect(
    isSameGrouping({ sourceColumnIndex: 4, targetColumnIndex: 7 }, { sourceColumnIndex: 4, targetColumnIndex: 7 }),
  ).toBe(true)
  expect(
    isSameGrouping({ sourceColumnIndex: 4, targetColumnIndex: 7 }, { sourceColumnIndex: 4, targetColumnIndex: 6 }),
  ).toBe(false)
  expect(isSameGrouping(null, null)).toBe(true)
  expect(isSameGrouping(null, { sourceColumnIndex: 4, targetColumnIndex: 7 })).toBe(false)
})

describe('H2 getGroupByOptions', () => {
  test('H2 every visible text column but the node columns, the ones that describe the nodes first', () => {
    const rows = makeRows()
    const senders = getGroupByOptions(rows, columns, 3, [3, 6])
    expect(senders.map((option) => option.index)).toEqual([4, 1, 2, 7, 8])
    expect(senders.map((option) => option.describes)).toEqual([true, false, false, false, false])
    // Each says whether some node falls in more than one of its groups
    expect(senders.map((option) => option.splitsNodes)).toEqual([false, true, true, true, true])
    expect(getGroupByOptions(rows, columns, 6, [3, 6]).map((option) => option.index)).toEqual([7, 1, 2, 4, 8])
  })

  test('H2 the default groups each side by its best column, and a side with none keeps its own', () => {
    expect(findNetworkGroupings(makeRows(), columns, nodeColumns).defaultGrouping).toEqual({
      sourceColumnIndex: 4,
      targetColumnIndex: 7,
    })
    const rows = makeRows().map((row) => [...row.slice(0, 7), row[8], row[8]])
    expect(findNetworkGroupings(rows, columns, nodeColumns).defaultGrouping).toEqual({
      sourceColumnIndex: 4,
      targetColumnIndex: 6,
    })
    expect(findNetworkGroupings(makeRows().slice(0, 40), columns, nodeColumns).defaultGrouping).toBeNull()
  })

  test('H2 any offered column on either side is a grouping to draw; anything else is not', () => {
    const options = findNetworkGroupings(makeRows(), columns, nodeColumns)
    expect(isAvailableGrouping({ sourceColumnIndex: 2, targetColumnIndex: 6 }, options, nodeColumns)).toBe(true)
    expect(isAvailableGrouping({ sourceColumnIndex: 7, targetColumnIndex: 4 }, options, nodeColumns)).toBe(true)
    // Not a text column, hidden, gone, or not grouped at all
    expect(isAvailableGrouping({ sourceColumnIndex: 5, targetColumnIndex: 7 }, options, nodeColumns)).toBe(false)
    expect(isAvailableGrouping({ sourceColumnIndex: 4, targetColumnIndex: 99 }, options, nodeColumns)).toBe(false)
    expect(isAvailableGrouping({ sourceColumnIndex: 3, targetColumnIndex: 6 }, options, nodeColumns)).toBe(false)
  })
})

describe('H5 ranked by the data, not by words', () => {
  test('H5 fewer values first, whatever the columns are called', () => {
    const withRegion = [...columns, column('a0_sender.region', 'Region')]
    const regionRows = makeRows().map((row) => [...row, Number(row[3].slice(2)) % 2 ? 'East' : 'West'])
    expect(findNodeGroupColumns(regionRows, withRegion, 3, [3, 6])).toEqual([9, 4])
  })

  test('H5 a column more consistent within its nodes ranks before one with fewer values', () => {
    // A region per sender with 2 values, but 1 sender of 40 in both
    const withRegion = [...columns, column('a0_sender.region', 'Region')]
    const regionRows = makeRows().map((row, i) => [...row, i === 0 || Number(row[3].slice(2)) % 2 ? 'East' : 'West'])
    expect(findNodeGroupColumns(regionRows, withRegion, 3, [3, 6])).toEqual([4, 9])
  })

  test('H5 a shared leading word only breaks a tie: every organization describes every wallet', () => {
    expect(findNodeGroupColumns(makeInternalRows(), columns, 3, [3, 6])).toEqual([4, 2, 7])
    expect(findNodeGroupColumns(makeInternalRows(), columns, 6, [3, 6])).toEqual([7, 2, 4])
    expect(findNetworkGroupings(makeInternalRows(), columns, nodeColumns).defaultGrouping).toEqual({
      sourceColumnIndex: 4,
      targetColumnIndex: 7,
    })
  })

  test('H5 names with no shared leading word rank by the data alone', () => {
    const named = columns.map((col, i) => ({ ...col, display_name: `列${i}` }))
    expect(findNodeGroupColumns(makeInternalRows(), named, 3, [3, 6])).toEqual([2, 4, 7])
  })

  test('H5 no word-based helpers are left: no member label, no synthesized grouping names', () => {
    const grouping = require('./networkGrouping')
    expect(grouping.getMemberLabel).toBeUndefined()
    expect(grouping.labelGroupings).toBeUndefined()
    expect(grouping.getGroupingLabel).toBeUndefined()
  })
})

describe('the "+N more" node of an open group', () => {
  test('L2 a member an open group leaves out is drawn as its "+N more" node; one it draws, as itself', () => {
    const rows = makeRows()
    const grouping = { sourceColumnIndex: 4, targetColumnIndex: 7 }
    const largest = getLargestMembers(rows, nodeColumns, grouping, 'Acme', 5)
    // The ones left out, largest first
    expect(largest.hidden).toHaveLength(15)
    expect(largest.hidden.some((member) => largest.members.has(member))).toBe(false)
    const openGroups = {
      groups: new Set(['Acme']),
      sourceColumnIndex: 3,
      targetColumnIndex: 6,
      groupNames: new Set(ORGS),
      shownMembers: new Map([['Acme', largest]]),
    }
    const drawn = rows.find((row) => row[4] === 'Acme' && largest.members.has(row[3]))
    const hidden = rows.find((row) => row[4] === 'Acme' && !largest.members.has(row[3]))
    expect(getDrawnEnd(drawn, 'Acme', 'source', openGroups)).toBe(drawn[3])
    expect(getDrawnEnd(hidden, 'Acme', 'source', openGroups)).toBe(getMoreNodeId('Acme'))
    // Every member fits: no "+N more"
    const all = getLargestMembers(rows, nodeColumns, grouping, 'Acme', 200)
    expect(all.hidden).toEqual([])
    const allShown = { ...openGroups, shownMembers: new Map([['Acme', all]]) }
    expect(getDrawnEnd(hidden, 'Acme', 'source', allShown)).toBe(hidden[3])
  })
})
