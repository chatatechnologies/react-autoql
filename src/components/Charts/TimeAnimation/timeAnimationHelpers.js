import {
  ColumnTypes,
  PrecisionTypes,
  getDayJSObj,
  getStartOfWeek,
  getEndOfWeek,
  getWeekStartDay,
  formatElement,
  isColumnNumberType,
} from 'autoql-fe-utils'

// Chart-agnostic: turns a date column into an ordered list of frames (one per period), each holding
// the rows in that period. A chart renders a frame exactly as it renders its full data.

export const TIME_ANIMATION_SPEEDS = [0.25, 0.5, 1, 2, 4]
// How long each period is shown at 1×
export const TIME_ANIMATION_BASE_INTERVAL = 700
// Upper limit on frames, so a fine grouping over a long range can't build tens of thousands of frames. A
// day by the minute (1,440) fits.
export const MAX_TIME_ANIMATION_FRAMES = 1500

// Coarsest last. Enums are read inside functions (see CLAUDE.md), so these are plain strings.
const GROUPINGS = ['SECOND', 'MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR']
const GROUPING_LABELS = {
  SECOND: 'Second',
  MINUTE: 'Minute',
  HOUR: 'Hour',
  DAY: 'Day',
  WEEK: 'Week',
  MONTH: 'Month',
  QUARTER: 'Quarter',
  YEAR: 'Year',
}
// The grouping each sub-day precision steps by (milliseconds step by the second), and back again to label
// a period with
const SUB_DAY_PRECISION_GROUPINGS = {
  DATE_HOUR: 'HOUR',
  DATE_MINUTE: 'MINUTE',
  DATE_SECOND: 'SECOND',
  DATE_MILLISECOND: 'SECOND',
}
const SUB_DAY_GROUPING_PRECISIONS = { SECOND: 'DATE_SECOND', MINUTE: 'DATE_MINUTE', HOUR: 'DATE_HOUR' }

// Easings for tweens between frames (d3-ease isn't a direct dependency)
export const easeLinear = (t) => t
export const easeCubicInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export const getGroupingLabel = (grouping) => GROUPING_LABELS[grouping] ?? grouping

export const prefersReducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches

const isDateColumn = (column) => column?.type === ColumnTypes.DATE

// Date columns, or with includeNumberColumns number columns too (dates first), since things like a "Round"
// or "Year" number column can be stepped through. Date strings (eg. "March", "Monday") are cyclical, so
// they have no order to step through, and neither do other strings.
export const getTimeAnimationColumnOptions = (
  columns = [],
  excludedColumnIndices = [],
  includeNumberColumns = false,
) => {
  const visible = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column, index }) => column && column.is_visible !== false && !excludedColumnIndices.includes(index))
  const dates = visible.filter(({ column }) => isDateColumn(column))
  const numbers = includeNumberColumns
    ? visible.filter(({ column }) => !isDateColumn(column) && isColumnNumberType(column))
    : []
  return [...dates, ...numbers].map(({ index }) => index)
}

// Only a date column is stepped through without being picked. A number column (eg. "Round") has to be
// picked, since most number columns are measures, not points in time.
export const getDefaultTimeAnimationColumnIndex = (columns = [], columnOptionIndices = []) =>
  columnOptionIndices.find((index) => isDateColumn(columns[index]))

// The grouping that matches the column's own precision: the finest it can be stepped through, and the
// default. A date with no precision (or one that isn't known) is taken to be a day.
const getPrecisionGrouping = (column) => {
  const precision = column?.precision
  return SUB_DAY_PRECISION_GROUPINGS[precision] ?? (GROUPINGS.includes(precision) ? precision : PrecisionTypes.DAY)
}

// The grouping a precision is exactly (eg. DATE_HOUR is HOUR). Milliseconds, or a precision that isn't known,
// are no grouping exactly.
const getExactGrouping = (precision) =>
  precision === 'DATE_MILLISECOND'
    ? undefined
    : SUB_DAY_PRECISION_GROUPINGS[precision] ?? (GROUPINGS.includes(precision) ? precision : undefined)

// Groupings a column can be bucketed into: its own precision and coarser. Grouped (aggregated) data is
// locked to the query's own precision: re-bucketing it would add up values like averages that can't be added.
// With no grouping exactly its precision, each of its values is a frame.
export const getGroupingOptions = (column, isAggregated) => {
  if (!isDateColumn(column)) {
    return []
  }
  if (isAggregated) {
    const grouping = getExactGrouping(column.precision)
    return grouping ? [grouping] : []
  }
  return GROUPINGS.slice(GROUPINGS.indexOf(getPrecisionGrouping(column)))
}

const getRowDate = (row, columnIndex, column) => {
  const value = row?.[columnIndex]
  if (value === null || value === undefined || value === '') {
    return null
  }
  const date = getDayJSObj({ value, column })
  return date?.isValid?.() ? date : null
}

const getBucketStart = (date, grouping, column) => {
  if (grouping === 'WEEK') {
    return getStartOfWeek(date, getWeekStartDay(column)).startOf('day')
  }
  return date.startOf(grouping.toLowerCase())
}

const getBucketEnd = (start, grouping, column) => {
  if (grouping === 'WEEK') {
    return getEndOfWeek(start, getWeekStartDay(column)).endOf('day')
  }
  return start.endOf(grouping.toLowerCase())
}

const getNextBucketStart = (start, grouping) => {
  if (grouping === 'WEEK') {
    return start.add(1, 'week')
  }
  return start.add(1, grouping.toLowerCase())
}

const countBuckets = (minDate, maxDate, grouping, column) => {
  let count = 0
  let start = getBucketStart(minDate, grouping, column)
  while (!start.isAfter(maxDate) && count <= MAX_TIME_ANIMATION_FRAMES) {
    count += 1
    start = getNextBucketStart(start, grouping)
  }
  return count
}

const getDateRange = (data, columnIndex, column) => {
  let minDate
  let maxDate
  data.forEach((row) => {
    const date = getRowDate(row, columnIndex, column)
    if (!date) {
      return
    }
    if (!minDate || date.isBefore(minDate)) {
      minDate = date
    }
    if (!maxDate || date.isAfter(maxDate)) {
      maxDate = date
    }
  })
  return { minDate, maxDate }
}

// Groupings that stay under the frame limit for this data, leaving out any that make only one period
// (nothing to step through), unless none make more
export const getAvailableGroupings = (data = [], columnIndex, column, isAggregated) => {
  const options = getGroupingOptions(column, isAggregated)
  const { minDate, maxDate } = getDateRange(data, columnIndex, column)
  if (!minDate) {
    return []
  }
  // Each grouping's periods are counted once: a fine grouping over a long range walks up to the frame limit
  const counts = new Map(options.map((grouping) => [grouping, countBuckets(minDate, maxDate, grouping, column)]))
  const underLimit = options.filter((grouping) => counts.get(grouping) <= MAX_TIME_ANIMATION_FRAMES)
  const steppable = underLimit.filter((grouping) => counts.get(grouping) > 1)
  return steppable.length ? steppable : underLimit
}

// The column's own precision; when that makes too many periods, the closest to it that doesn't. Pass
// `available` (from getAvailableGroupings) when it's already worked out, so it isn't again.
export const getDefaultGrouping = (
  data = [],
  columnIndex,
  column,
  isAggregated,
  available = getAvailableGroupings(data, columnIndex, column, isAggregated),
) => {
  if (!available.length) {
    return undefined
  }
  const precisionGrouping = getPrecisionGrouping(column)
  return available.includes(precisionGrouping) ? precisionGrouping : available[0]
}

const formatPeriod = (isoStart, column, grouping, dataFormatting) =>
  `${formatElement({
    element: isoStart,
    column: { ...column, precision: SUB_DAY_GROUPING_PRECISIONS[grouping] ?? grouping },
    config: dataFormatting,
  })}`

// One frame per period from the first date to the last, including empty periods so time moves at
// an even pace. Rows with no date belong to no period and are left out.
const buildDateFrames = ({ data, columnIndex, column, grouping, dataFormatting }) => {
  const { minDate, maxDate } = getDateRange(data, columnIndex, column)
  if (!minDate || !GROUPINGS.includes(grouping)) {
    return []
  }

  const frames = []
  const frameByKey = new Map()
  let start = getBucketStart(minDate, grouping, column)
  while (!start.isAfter(maxDate) && frames.length < MAX_TIME_ANIMATION_FRAMES) {
    const isoStart = start.toISOString()
    const frame = {
      key: isoStart,
      label: formatPeriod(isoStart, column, grouping, dataFormatting),
      start: isoStart,
      end: getBucketEnd(start, grouping, column).toISOString(),
      rawValue: undefined,
      rows: [],
    }
    frames.push(frame)
    frameByKey.set(isoStart, frame)
    start = getNextBucketStart(start, grouping)
  }

  data.forEach((row) => {
    const date = getRowDate(row, columnIndex, column)
    if (!date) {
      return
    }
    const frame = frameByKey.get(getBucketStart(date, grouping, column).toISOString())
    if (frame) {
      frame.rows.push(row)
      if (frame.rawValue === undefined) {
        frame.rawValue = row[columnIndex]
      }
    }
  })

  return frames
}

// Each distinct value is a frame: dates that can't be bucketed (eg. grouped data at an hourly precision)
// in date order, numbers (eg. a "Round" column) smallest first, anything else in first-appearance order.
const buildValueFrames = ({ data, columnIndex, column, dataFormatting }) => {
  const frameByKey = new Map()
  data.forEach((row) => {
    const value = row?.[columnIndex]
    if (value === null || value === undefined || value === '') {
      return
    }
    const key = `${value}`
    let frame = frameByKey.get(key)
    if (!frame) {
      frame = {
        key,
        label: `${formatElement({ element: value, column, config: dataFormatting }) ?? value}`,
        rawValue: value,
        rows: [],
        order: frameByKey.size,
        date: isDateColumn(column) ? getRowDate(row, columnIndex, column) : null,
      }
      frameByKey.set(key, frame)
    }
    frame.rows.push(row)
  })

  const frames = Array.from(frameByKey.values())
  if (frames.every((frame) => frame.date)) {
    frames.sort((a, b) => a.date.valueOf() - b.date.valueOf() || a.order - b.order)
  } else if (frames.every((frame) => Number.isFinite(Number(frame.rawValue)))) {
    frames.sort((a, b) => Number(a.rawValue) - Number(b.rawValue) || a.order - b.order)
  }
  return frames.map((frame) => ({ key: frame.key, label: frame.label, rawValue: frame.rawValue, rows: frame.rows }))
}

// Running totals: each frame holds every row up to and including its period
const accumulateFrames = (frames) => {
  let rows = []
  return frames.map((frame) => {
    rows = rows.concat(frame.rows)
    return { ...frame, rows }
  })
}

export const buildTimeFrames = ({ data = [], columns = [], columnIndex, grouping, cumulative, dataFormatting }) => {
  const column = columns[columnIndex]
  if (!data?.length || !column) {
    return []
  }

  // A date column with no grouping (eg. grouped data at an hourly precision, or no precision) steps
  // through its own date values instead
  const dateFrames = isDateColumn(column)
    ? buildDateFrames({ data, columnIndex, column, grouping, dataFormatting })
    : []
  const frames = dateFrames.length ? dateFrames : buildValueFrames({ data, columnIndex, column, dataFormatting })

  return cumulative ? accumulateFrames(frames) : frames
}

const getFrameFilter = ({ frames, frame, column, cumulative }) => {
  if (isDateColumn(column) && frame.start) {
    const start = cumulative ? frames[0].start : frame.start
    return { name: column.name, operator: 'between', value: `${start},${frame.end}`, column_type: ColumnTypes.DATE }
  }
  // A running total over values is a set of values, which a single filter can't express
  if (!isDateColumn(column) && !cumulative) {
    return { name: column.name, operator: '=', value: `${frame.rawValue}` }
  }
  return null
}

// What a drilldown in this frame has to add so it only returns the frame's period. Returns a groupBy
// when the period is exactly one of the query's own date values (grouped data, not running totals),
// a filter when it's a range the backend can filter on, or null when the frame can't be drilled into.
export const getFrameDrilldown = ({ frames, frameIndex, column, cumulative, isAggregated }) => {
  const frame = frames?.[frameIndex]
  if (!frame || !column?.name) {
    return null
  }

  if (isAggregated && !cumulative && column.groupable && frame.rawValue !== undefined) {
    return {
      groupBy: { name: column.name, drill_down: column.drill_down, value: `${frame.rawValue}` },
      filter: getFrameFilter({ frames, frame, column, cumulative }),
    }
  }

  const filter = getFrameFilter({ frames, frame, column, cumulative })
  return filter ? { groupBy: null, filter } : null
}

// The period a frame shows, for picking it out of rows already loaded (eg. a drilldown done on them rather
// than by the backend): a date range for a period of dates, or else the values stepped through to reach it
// (every one up to it for a running total). Unlike the backend's filter, this can be a running total over values.
export const getFramePeriod = ({ frames, frameIndex, columnIndex, column, cumulative }) => {
  const frame = frames?.[frameIndex]
  if (!frame || !column) {
    return null
  }
  if (frame.start) {
    return { columnIndex, start: cumulative ? frames[0].start : frame.start, end: frame.end }
  }
  const periodFrames = cumulative ? frames.slice(0, frameIndex + 1) : [frame]
  return { columnIndex, values: periodFrames.map((periodFrame) => `${periodFrame.rawValue}`) }
}

// Whether a row is in a period from getFramePeriod: a date when it falls in the range, as the frames bucket
// them, or a value when it's one of the period's
export const isRowInPeriod = (row, period, column) => {
  if (!period) {
    return true
  }
  if (period.values) {
    const value = row?.[period.columnIndex]
    return value !== null && value !== undefined && period.values.includes(`${value}`)
  }
  const date = getRowDate(row, period.columnIndex, column)
  if (!date) {
    return false
  }
  const time = date.valueOf()
  return time >= Date.parse(period.start) && time <= Date.parse(period.end)
}
