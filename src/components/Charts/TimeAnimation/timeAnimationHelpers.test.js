import {
  buildTimeFrames,
  getAvailableGroupings,
  getDefaultGrouping,
  getDefaultTimeAnimationColumnIndex,
  getFrameDrilldown,
  getGroupingOptions,
  getTimeAnimationColumnOptions,
  MAX_TIME_ANIMATION_FRAMES,
} from './timeAnimationHelpers'

const dateColumn = { name: 'sale_date', type: 'DATE', precision: 'DAY', groupable: false }
const columns = [{ name: 'region', type: 'STRING' }, dateColumn, { name: 'amount', type: 'DOLLAR_AMT' }]

const data = [
  ['East', '2024-01-15T00:00:00.000Z', 10],
  ['West', '2024-01-20T00:00:00.000Z', 5],
  // February is empty
  ['East', '2024-03-02T00:00:00.000Z', 7],
  ['West', null, 100],
]

describe('getTimeAnimationColumnOptions', () => {
  test('offers visible date columns, minus the excluded ones', () => {
    const cols = [
      { type: 'STRING' },
      { type: 'DATE' },
      { type: 'DATE' },
      { type: 'DATE', is_visible: false },
      { type: 'QUANTITY' },
    ]
    expect(getTimeAnimationColumnOptions(cols)).toEqual([1, 2])
    expect(getTimeAnimationColumnOptions(cols, [1])).toEqual([2])
  })

  // Date strings like "March" or "Monday" come round again, so they have no order to step through
  test('never offers date string columns', () => {
    expect(getTimeAnimationColumnOptions([{ type: 'DATE_STRING' }, { type: 'DATE' }])).toEqual([1])
    expect(getTimeAnimationColumnOptions([{ type: 'DATE_STRING' }, { type: 'QUANTITY' }], [], true)).toEqual([1])
  })
})

describe('getDefaultTimeAnimationColumnIndex', () => {
  test('is the first date column', () => {
    const cols = [{ type: 'QUANTITY' }, { type: 'DATE' }, { type: 'DATE' }]
    expect(getDefaultTimeAnimationColumnIndex(cols, [1, 2, 0])).toBe(1)
  })

  test('is nothing without a date column, even with number columns to pick from', () => {
    expect(getDefaultTimeAnimationColumnIndex([{ type: 'QUANTITY' }, { type: 'DOLLAR_AMT' }], [0, 1])).toBeUndefined()
  })

  test('is nothing when the only date column is excluded', () => {
    expect(getDefaultTimeAnimationColumnIndex([{ type: 'DATE' }, { type: 'QUANTITY' }], [1])).toBeUndefined()
  })
})

describe('getTimeAnimationColumnOptions with number columns', () => {
  test('offers date columns first, then visible number columns, minus the excluded ones', () => {
    const cols = [
      { type: 'STRING' },
      { type: 'QUANTITY' },
      { type: 'DATE' },
      { type: 'QUANTITY', is_visible: false },
      { type: 'DOLLAR_AMT' },
      { type: 'DATE' },
    ]
    expect(getTimeAnimationColumnOptions(cols, [4], true)).toEqual([2, 5, 1])
  })

  test('never offers string columns', () => {
    expect(getTimeAnimationColumnOptions([{ type: 'STRING' }, { type: 'QUANTITY' }], [], true)).toEqual([1])
  })
})

describe('getGroupingOptions', () => {
  test('list data can be grouped into any period at or above the column precision', () => {
    expect(getGroupingOptions({ type: 'DATE', precision: 'DAY' }, false)).toEqual([
      'DAY',
      'WEEK',
      'MONTH',
      'QUARTER',
      'YEAR',
    ])
    expect(getGroupingOptions({ type: 'DATE', precision: 'MONTH' }, false)).toEqual(['MONTH', 'QUARTER', 'YEAR'])
  })

  test('times within a day can be stepped through from their own precision up', () => {
    const upFromDay = ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR']
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_MINUTE' }, false)).toEqual([
      'MINUTE',
      'HOUR',
      ...upFromDay,
    ])
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_SECOND' }, false)).toEqual([
      'SECOND',
      'MINUTE',
      'HOUR',
      ...upFromDay,
    ])
    // Milliseconds step by the second at the finest
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_MILLISECOND' }, false)[0]).toBe('SECOND')
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_HOUR' }, false)).toEqual(['HOUR', ...upFromDay])
  })

  test('dates with no time are not stepped through within a day', () => {
    expect(getGroupingOptions({ type: 'DATE' }, false)).toEqual(['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'])
  })

  test('grouped data is locked to the query precision', () => {
    expect(getGroupingOptions({ type: 'DATE', precision: 'MONTH' }, true)).toEqual(['MONTH'])
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_MINUTE' }, true)).toEqual(['MINUTE'])
  })

  // A coarser bucket would add up values like averages, and drill down on one of its values
  test('grouped data with no grouping exactly its precision steps through each value', () => {
    expect(getGroupingOptions({ type: 'DATE', precision: 'DATE_MILLISECOND' }, true)).toEqual([])
    expect(getGroupingOptions({ type: 'DATE', precision: 'NOT_A_PRECISION' }, true)).toEqual([])
    expect(getGroupingOptions({ type: 'DATE' }, true)).toEqual([])
  })

  test('date strings cannot be regrouped', () => {
    expect(getGroupingOptions({ type: 'DATE_STRING', precision: 'MONTHONLY' }, false)).toEqual([])
  })
})

describe('stepping through a single day', () => {
  // Today, by the minute, from 9:05 to 11:40
  const minuteColumn = { name: 'event_time', type: 'DATE', precision: 'DATE_MINUTE' }
  const minuteColumns = [{ name: 'region', type: 'STRING' }, minuteColumn]
  const today = [
    ['East', '2024-06-03T09:05:00.000Z'],
    ['West', '2024-06-03T09:50:00.000Z'],
    ['East', '2024-06-03T11:40:00.000Z'],
  ]

  test('offers the hour and the minute, not periods that make only one step', () => {
    expect(getAvailableGroupings(today, 1, minuteColumn, false)).toEqual(['MINUTE', 'HOUR'])
  })

  test("defaults to the column's precision, the minute", () => {
    expect(getDefaultGrouping(today, 1, minuteColumn, false)).toBe('MINUTE')
  })

  test('a whole day by the minute fits', () => {
    const wholeDay = [
      ['East', '2024-06-03T00:00:00.000Z'],
      ['West', '2024-06-03T23:59:00.000Z'],
    ]
    expect(getDefaultGrouping(wholeDay, 1, minuteColumn, false)).toBe('MINUTE')
    expect(
      buildTimeFrames({ data: wholeDay, columns: minuteColumns, columnIndex: 1, grouping: 'MINUTE' }),
    ).toHaveLength(1440)
  })

  test('by the second, a whole day is too many periods, so it defaults to the minute', () => {
    const wholeDay = [
      ['East', '2024-06-03T00:00:00.000Z'],
      ['West', '2024-06-03T23:59:59.000Z'],
    ]
    const secondColumn = { ...minuteColumn, precision: 'DATE_SECOND' }
    expect(getAvailableGroupings(wholeDay, 1, secondColumn, false)).toEqual(['MINUTE', 'HOUR'])
    expect(getDefaultGrouping(wholeDay, 1, secondColumn, false)).toBe('MINUTE')
  })

  test('one frame per hour, including empty hours', () => {
    const frames = buildTimeFrames({ data: today, columns: minuteColumns, columnIndex: 1, grouping: 'HOUR' })
    expect(frames.map((frame) => frame.rows.length)).toEqual([2, 0, 1])
    expect(frames[0].start).toBe('2024-06-03T09:00:00.000Z')
    expect(frames[0].end).toBe('2024-06-03T09:59:59.999Z')
    expect(frames[0].label).toMatch(/9:00/)
  })

  test('one frame per minute', () => {
    const frames = buildTimeFrames({ data: today, columns: minuteColumns, columnIndex: 1, grouping: 'MINUTE' })
    expect(frames).toHaveLength(156)
    expect(frames[0].label).toMatch(/9:05/)
  })
})

describe('buildTimeFrames', () => {
  test('one frame per period, including empty periods, leaving out rows with no date', () => {
    const frames = buildTimeFrames({ data, columns, columnIndex: 1, grouping: 'MONTH' })
    expect(frames.map((frame) => frame.label)).toEqual(['January 2024', 'February 2024', 'March 2024'])
    expect(frames.map((frame) => frame.rows.length)).toEqual([2, 0, 1])
    expect(frames[0].start).toBe('2024-01-01T00:00:00.000Z')
    expect(frames[0].end).toBe('2024-01-31T23:59:59.999Z')
  })

  test('running totals hold every row up to each period', () => {
    const frames = buildTimeFrames({ data, columns, columnIndex: 1, grouping: 'MONTH', cumulative: true })
    expect(frames.map((frame) => frame.rows.length)).toEqual([2, 2, 3])
  })

  test('reads epoch-second dates', () => {
    const epochData = [
      ['East', 1705276800, 1],
      ['East', 1709337600, 1],
    ] // Jan 15 and Mar 2 2024
    const frames = buildTimeFrames({ data: epochData, columns, columnIndex: 1, grouping: 'QUARTER' })
    expect(frames).toHaveLength(1)
    expect(frames[0].rows).toHaveLength(2)
  })

  test('date strings make one frame per distinct value, in first-appearance order', () => {
    const cols = [{ name: 'month', type: 'DATE_STRING', precision: 'MONTHONLY' }]
    const frames = buildTimeFrames({ data: [['March'], ['April'], ['March']], columns: cols, columnIndex: 0 })
    expect(frames.map((frame) => frame.rawValue)).toEqual(['March', 'April'])
    expect(frames[0].rows).toHaveLength(2)
  })

  test('any other column makes one frame per distinct value, in first-appearance order', () => {
    const frames = buildTimeFrames({ data, columns, columnIndex: 0, grouping: 'MONTH' })
    expect(frames.map((frame) => frame.rawValue)).toEqual(['East', 'West'])
    expect(frames[0].rows).toHaveLength(2)
  })

  test('a number column steps through its values smallest first, leaving out blanks', () => {
    const cols = [{ name: 'round', type: 'QUANTITY' }]
    const frames = buildTimeFrames({ data: [[3], [1], [null], [2], [1]], columns: cols, columnIndex: 0 })
    expect(frames.map((frame) => frame.rawValue)).toEqual([1, 2, 3])
    expect(frames[0].rows).toHaveLength(2)
  })
})

describe('groupings by frame count', () => {
  const longData = [
    ['East', '2000-01-01T00:00:00.000Z', 1],
    ['East', '2024-01-01T00:00:00.000Z', 1],
  ]

  test('leaves out groupings that would make too many frames', () => {
    // 24 years: about 8,800 days, but 1,253 weeks
    const available = getAvailableGroupings(longData, 1, dateColumn, false)
    expect(available).toEqual(['WEEK', 'MONTH', 'QUARTER', 'YEAR'])
    const weekFrames = buildTimeFrames({ data: longData, columns, columnIndex: 1, grouping: 'WEEK' })
    expect(weekFrames.length).toBeLessThanOrEqual(MAX_TIME_ANIMATION_FRAMES)
  })

  test('leaves out groupings that would make only one period', () => {
    // January to March 2024: one quarter and one year
    expect(getAvailableGroupings(data, 1, dateColumn, false)).toEqual(['DAY', 'WEEK', 'MONTH'])
  })

  test('keeps every grouping when none makes more than one period', () => {
    const oneDay = [['East', '2024-01-15T00:00:00.000Z', 1]]
    expect(getAvailableGroupings(oneDay, 1, dateColumn, false)).toEqual(['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'])
  })

  test("defaults to the column's own precision", () => {
    expect(getDefaultGrouping(data, 1, dateColumn, false)).toBe('DAY')
    expect(getDefaultGrouping(data, 1, { ...dateColumn, precision: 'MONTH' }, false)).toBe('MONTH')
    // No precision is taken to be a day
    expect(getDefaultGrouping(data, 1, { ...dateColumn, precision: undefined }, false)).toBe('DAY')
  })

  test("defaults to the closest to the column's precision when that makes too many frames", () => {
    expect(getDefaultGrouping(longData, 1, dateColumn, false)).toBe('WEEK')
  })
})

describe('getFrameDrilldown', () => {
  test('list data filters to the frame period', () => {
    const frames = buildTimeFrames({ data, columns, columnIndex: 1, grouping: 'MONTH' })
    expect(getFrameDrilldown({ frames, frameIndex: 2, column: dateColumn })).toEqual({
      groupBy: null,
      filter: {
        name: 'sale_date',
        operator: 'between',
        value: '2024-03-01T00:00:00.000Z,2024-03-31T23:59:59.999Z',
        column_type: 'DATE',
      },
    })
  })

  test('running totals filter from the first period', () => {
    const frames = buildTimeFrames({ data, columns, columnIndex: 1, grouping: 'MONTH', cumulative: true })
    const { filter } = getFrameDrilldown({ frames, frameIndex: 2, column: dateColumn, cumulative: true })
    expect(filter.value).toBe('2024-01-01T00:00:00.000Z,2024-03-31T23:59:59.999Z')
  })

  test('grouped data groups by the query date value', () => {
    const groupedColumn = { name: 'month', type: 'DATE', precision: 'MONTH', groupable: true, drill_down: 'x' }
    const grouped = [['East', '2024-01-01T00:00:00.000Z', 10]]
    const frames = buildTimeFrames({
      data: grouped,
      columns: [columns[0], groupedColumn],
      columnIndex: 1,
      grouping: 'MONTH',
    })
    const drilldown = getFrameDrilldown({ frames, frameIndex: 0, column: groupedColumn, isAggregated: true })
    expect(drilldown.groupBy).toEqual({ name: 'month', drill_down: 'x', value: '2024-01-01T00:00:00.000Z' })
  })

  test('a value frame of any other column filters on its value', () => {
    const cols = [{ name: 'round', type: 'QUANTITY' }]
    const frames = buildTimeFrames({ data: [[1], [2]], columns: cols, columnIndex: 0 })
    expect(getFrameDrilldown({ frames, frameIndex: 1, column: cols[0], cumulative: false })).toEqual({
      groupBy: null,
      filter: { name: 'round', operator: '=', value: '2' },
    })
  })

  test('a running total over date strings cannot be drilled into', () => {
    const cols = [{ name: 'month', type: 'DATE_STRING' }]
    const frames = buildTimeFrames({ data: [['March'], ['April']], columns: cols, columnIndex: 0, cumulative: true })
    expect(getFrameDrilldown({ frames, frameIndex: 1, column: cols[0], cumulative: true })).toBeNull()
  })
})
