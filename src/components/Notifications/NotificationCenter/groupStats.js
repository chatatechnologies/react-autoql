import dayjs from '../../../js/dayjsWithPlugins'
import { getAlertFrequencyText } from '../Alerts/alertHelpers'
import { getNotificationTitle, isNotificationError, isNotificationUnread } from './notificationHelpers'

const HOUR = 3600
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY

// Fewer triggers than this draw as dots on a time line: bars would be mostly empty
export const MIN_TRIGGERS_FOR_BARS = 8
const MAX_BUCKETS = 60
const UNITS = ['hour', 'day', 'week', 'month']
const UNIT_SECONDS = { hour: HOUR, day: DAY, week: WEEK, month: MONTH }

export const toUnix = (timestamp) => {
  if (typeof timestamp === 'number') {
    return timestamp
  }
  const date = dayjs(timestamp)
  return date.isValid() ? date.unix() : undefined
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

export const getGroupKey = (notification) =>
  notification?.payload?.data_alert_id ? `alert-${notification.payload.data_alert_id}` : `title-${notification?.title}`

// One group per Data Alert, newest activity first. The feed is newest first, so each group is too.
export const groupNotifications = (notifications = []) => {
  const groups = new Map()
  notifications.forEach((notification) => {
    const key = getGroupKey(notification)
    if (!groups.has(key)) {
      groups.set(key, { key, dataAlertId: notification?.payload?.data_alert_id, notifications: [] })
    }
    groups.get(key).notifications.push(notification)
  })

  return [...groups.values()]
    .map((group) => {
      const sorted = [...group.notifications].sort((a, b) => (toUnix(b.created_at) ?? 0) - (toUnix(a.created_at) ?? 0))
      // An error notification is titled "Data Alert Error"; the Alert's own title reads better
      const titled = sorted.find((n) => !isNotificationError(n)) ?? sorted[0]
      return {
        ...group,
        notifications: sorted,
        title: titled?.title || getNotificationTitle(titled),
        // Set on the Alert with its title, so it is the same on every notification unless the Alert was edited
        message: titled && !isNotificationError(titled) ? titled.message ?? '' : '',
        project: sorted[0]?.project,
        unreadCount: sorted.filter(isNotificationUnread).length,
        lastTriggered: toUnix(sorted[0]?.created_at),
      }
    })
    .sort((a, b) => (b.lastTriggered ?? 0) - (a.lastTriggered ?? 0))
}

const median = (values) => {
  if (!values.length) {
    return undefined
  }
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Gaps between consecutive triggers, in seconds
const getGaps = (times) => times.slice(1).map((time, i) => times[i] - time)

// "About daily", "About every 3 weeks": the typical gap, not an average over a window nobody picked
export const describeGap = (seconds) => {
  if (seconds === undefined) {
    return undefined
  }
  if (seconds < 20 * HOUR) {
    const perDay = Math.max(2, Math.round(DAY / Math.max(seconds, 1)))
    return perDay > 24 ? 'Many times a day' : `About ${perDay} times a day`
  }
  if (seconds < 1.5 * DAY) {
    return 'About daily'
  }
  if (seconds < 5.5 * DAY) {
    return `About every ${Math.round(seconds / DAY)} days`
  }
  if (seconds < 10 * DAY) {
    return 'About weekly'
  }
  if (seconds < 24 * DAY) {
    return `About every ${Math.round(seconds / WEEK)} weeks`
  }
  if (seconds < 45 * DAY) {
    return 'About monthly'
  }
  return `About every ${Math.round(seconds / MONTH)} months`
}

export const formatDuration = (seconds) => {
  if (seconds < DAY) {
    return plural(Math.max(1, Math.round(seconds / HOUR)), 'hour')
  }
  if (seconds < 2 * WEEK) {
    return plural(Math.round(seconds / DAY), 'day')
  }
  if (seconds < 2 * MONTH) {
    return plural(Math.round(seconds / WEEK), 'week')
  }
  return plural(Math.round(seconds / MONTH), 'month')
}

// The bucket follows both how much history is loaded and how often the Alert fires:
// an hourly Alert over two days gets hours, a monthly one gets months even in a short window.
export const pickUnit = (windowSeconds, typicalGap) => {
  let index = windowSeconds <= 2 * DAY ? 0 : windowSeconds <= 60 * DAY ? 1 : windowSeconds <= 365 * DAY ? 2 : 3
  if (typicalGap !== undefined) {
    if (typicalGap >= 25 * DAY) {
      index = Math.max(index, 3)
    } else if (typicalGap >= 6 * DAY) {
      index = Math.max(index, 2)
    } else if (typicalGap >= 20 * HOUR) {
      index = Math.max(index, 1)
    }
  }
  while (index < UNITS.length - 1 && windowSeconds / UNIT_SECONDS[UNITS[index]] > MAX_BUCKETS) {
    index++
  }
  return UNITS[index]
}

export const formatBucket = (start, unit, now = dayjs()) => {
  if (unit === 'hour') {
    return `${start.isSame(now, 'day') ? 'Today' : start.format('MMM D')}, ${start.format('ha')}`
  }
  if (unit === 'day') {
    return start.isSame(now, 'year') ? start.format('ddd, MMM D') : start.format('MMM D, YYYY')
  }
  if (unit === 'week') {
    return `Week of ${start.format(start.isSame(now, 'year') ? 'MMM D' : 'MMM D, YYYY')}`
  }
  return start.format('MMMM YYYY')
}

export const buildBuckets = (times, windowStart, now, unit) => {
  const buckets = []
  let start = dayjs.unix(windowStart).startOf(unit)
  const end = dayjs.unix(now)
  while (!start.isAfter(end) && buckets.length < MAX_BUCKETS * 2) {
    const next = start.add(1, unit)
    buckets.push({ start: start.unix(), end: next.unix(), count: 0 })
    start = next
  }
  times.forEach((time) => {
    const bucket = buckets.find((b) => time >= b.start && time < b.end)
    if (bucket) {
      bucket.count++
    }
  })
  return buckets
}

// The hour most triggers land in, when most of them share one (a daily schedule, say)
const getUsualHour = (times) => {
  const counts = {}
  times.forEach((time) => {
    const hour = dayjs.unix(time).hour()
    counts[hour] = (counts[hour] ?? 0) + 1
  })
  const [hour, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? []
  return count / times.length >= 0.6 ? { hour: Number(hour), count } : undefined
}

const formatLast = (time, now) => {
  const date = dayjs.unix(time)
  const today = dayjs.unix(now)
  if (date.isSame(today, 'day')) {
    return 'Today'
  }
  if (date.isSame(today.subtract(1, 'day'), 'day')) {
    return 'Yesterday'
  }
  return date.format(date.isSame(today, 'year') ? 'MMM D' : 'MMM D, YYYY')
}

const getTimes = (group) => group.notifications.map((n) => toUnix(n.created_at)).filter((t) => t !== undefined)

// One Alert's buckets over the loaded window; the unit follows the window and its typical gap
export const getGroupBuckets = (group, windowStart, now = dayjs().unix()) => {
  const times = getTimes(group)
  const start = Math.min(windowStart ?? now, ...times)
  const gaps = getGaps(times)
  const typicalGap = gaps.length >= 2 ? median(gaps) : undefined
  const unit = pickUnit(Math.max(now - start, HOUR), typicalGap)
  return { unit, buckets: buildBuckets(times, start, now, unit) }
}

/**
 * What the detail panel shows for one Alert's notifications.
 * windowStart is the oldest loaded notification across every Alert: quiet stretches count too.
 * Tiles and chart adapt to how many triggers there are and how far apart they fall.
 */
export const getGroupStats = ({ group, windowStart, now = dayjs().unix(), dataAlert }) => {
  const times = group.notifications.map((n) => toUnix(n.created_at)).filter((t) => t !== undefined)
  const count = times.length
  const start = Math.min(windowStart ?? now, ...times)
  const windowSeconds = Math.max(now - start, HOUR)
  const since = `since ${dayjs
    .unix(start)
    .format(dayjs.unix(start).isSame(dayjs.unix(now), 'year') ? 'MMM D' : 'MMM D, YYYY')}`
  const gaps = getGaps(times)
  // Two gaps at least, or a single gap says little about a pattern
  const typicalGap = gaps.length >= 2 ? median(gaps) : undefined
  const tiles = []

  tiles.push({
    key: 'total',
    label: 'Triggered',
    value: count === 1 ? 'Once' : count === 2 ? 'Twice' : `${count} times`,
    detail: since,
  })

  if (count) {
    tiles.push({
      key: 'last',
      label: 'Last triggered',
      value: formatLast(times[0], now),
      detail: `at ${dayjs.unix(times[0]).format('h:mma')}`,
    })
  }

  if (typicalGap !== undefined) {
    tiles.push({ key: 'cadence', label: 'How often', value: describeGap(typicalGap), detail: 'typical gap' })
  } else if (gaps.length === 1) {
    tiles.push({ key: 'gap', label: 'Time between', value: formatDuration(gaps[0]), detail: 'the two triggers' })
  }

  const { unit, buckets } = getGroupBuckets(group, windowStart, now)
  const filled = buckets.filter((b) => b.count > 0)
  const chartKind = count <= 1 ? 'none' : count < MIN_TRIGGERS_FOR_BARS || filled.length < 4 ? 'dots' : 'bars'

  const usual = count >= 5 ? getUsualHour(times) : undefined
  const counts = filled.map((b) => b.count)
  const varies = chartKind === 'bars' && Math.max(...counts) > 1 && Math.max(...counts) !== Math.min(...counts)

  if (usual && unit !== 'hour') {
    tiles.push({
      key: 'usual',
      label: 'Usually triggers',
      value: `Around ${dayjs().hour(usual.hour).format('ha')}`,
      detail: `${usual.count} of ${count} times`,
    })
  } else if (varies) {
    const busiest = filled.reduce((best, b) => (b.count > best.count ? b : best), filled[0])
    tiles.push({
      key: 'busiest',
      label: `Busiest ${unit}`,
      value: formatBucket(dayjs.unix(busiest.start), unit, dayjs.unix(now)),
      detail: plural(busiest.count, 'notification'),
    })
  } else if (gaps.length >= 2) {
    const longest = Math.max(...gaps)
    const index = gaps.indexOf(longest)
    tiles.push({
      key: 'longest',
      label: 'Longest quiet stretch',
      value: formatDuration(longest),
      detail: `${dayjs.unix(times[index + 1]).format('MMM D')} – ${dayjs.unix(times[index]).format('MMM D')}`,
    })
  }

  // The Alert's own setting explains a sparse history ("At most once a month")
  const frequency = dataAlert ? getAlertFrequencyText(dataAlert) : undefined
  if (frequency && frequency !== '-' && tiles.length < 4) {
    tiles.push({ key: 'frequency', label: 'Alert frequency', value: frequency, detail: '', isText: true })
  }

  return {
    count,
    since,
    windowStart: start,
    unit,
    chartKind,
    buckets,
    // Dot positions along the loaded window, 0 (oldest) to 1 (now)
    dots: times.map((time) => ({ time, position: (time - start) / windowSeconds })),
    tiles: tiles.slice(0, 4),
  }
}

// The list row's sparkline: the same buckets for every Alert, so rows compare at a glance
// The list row's sparkline: exactly the detail chart's buckets, so the small and big charts
// always have the same shape. Every row spans the same window, so rows still line up in time.
export const getSparkline = (group, windowStart, now = dayjs().unix()) =>
  getGroupBuckets(group, windowStart, now).buckets.map((b) => b.count)

export const formatLoadedSpan = (windowStart, now = dayjs().unix()) => {
  const start = dayjs.unix(windowStart)
  const end = dayjs.unix(now)
  const sameYear = start.isSame(end, 'year')
  return `${start.format(sameYear ? 'MMM D' : 'MMM D, YYYY')} – ${end.format(sameYear ? 'MMM D' : 'MMM D, YYYY')}`
}
