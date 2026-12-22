import dayjs from '../../../js/dayjsWithPlugins'
import { describeGap, getGroupStats, getSparkline, groupNotifications, pickUnit } from './groupStats'

const NOW = dayjs('2026-12-21T12:00:00')
const now = NOW.unix()

let nextId = 0
const notification = (date, extra = {}) => ({
  id: `n${nextId++}`,
  title: 'Daily Fraud Watch',
  message: 'Claims flagged',
  state: 'DISMISSED',
  created_at: date.unix(),
  payload: { data_alert_id: 'a1' },
  ...extra,
})

const groupOf = (dates, extra) => groupNotifications(dates.map((d) => notification(d, extra)))[0]
const tile = (stats, key) => stats.tiles.find((t) => t.key === key)

describe('groupNotifications', () => {
  test('groups by Data Alert, newest activity first, and counts unread', () => {
    const groups = groupNotifications([
      notification(NOW.subtract(3, 'day'), { payload: { data_alert_id: 'old' }, title: 'Old' }),
      notification(NOW.subtract(1, 'hour'), {
        payload: { data_alert_id: 'new' },
        title: 'New',
        state: 'UNACKNOWLEDGED',
      }),
      notification(NOW.subtract(2, 'hour'), { payload: { data_alert_id: 'new' }, title: 'New' }),
    ])
    expect(groups.map((g) => g.title)).toEqual(['New', 'Old'])
    expect(groups[0].notifications).toHaveLength(2)
    expect(groups[0].unreadCount).toBe(1)
  })

  test('uses the Alert title, not "Data Alert Error", when the newest one is an error', () => {
    const [group] = groupNotifications([
      notification(NOW, { payload: { data_alert_id: 'a1', outcome: 'ERROR' } }),
      notification(NOW.subtract(1, 'day')),
    ])
    expect(group.title).toBe('Daily Fraud Watch')
  })
})

describe('getGroupStats adapts to how often an Alert triggers', () => {
  test('daily at 7am: per-day bars and the usual time', () => {
    const dates = Array.from({ length: 30 }, (_, i) => NOW.subtract(i, 'day').hour(7).minute(0))
    const stats = getGroupStats({ group: groupOf(dates), windowStart: dates[29].unix(), now })
    expect(stats.unit).toBe('day')
    expect(stats.chartKind).toBe('bars')
    expect(tile(stats, 'cadence').value).toBe('About daily')
    expect(tile(stats, 'usual')).toMatchObject({ value: 'Around 7am', detail: '30 of 30 times' })
  })

  test('several a day at varying times: busiest day instead of a usual time', () => {
    const dates = []
    for (let day = 0; day < 20; day++) {
      const count = day === 4 ? 6 : 2 + (day % 2)
      for (let k = 0; k < count; k++) {
        dates.push(NOW.subtract(day, 'day').hour(8 + k * 2))
      }
    }
    const stats = getGroupStats({ group: groupOf(dates), windowStart: NOW.subtract(20, 'day').unix(), now })
    expect(stats.chartKind).toBe('bars')
    expect(tile(stats, 'cadence').value).toMatch(/times a day/)
    expect(tile(stats, 'busiest')).toMatchObject({ label: 'Busiest day', detail: '6 notifications' })
  })

  test('monthly: month buckets, dots, and "About monthly"', () => {
    const dates = Array.from({ length: 6 }, (_, i) => NOW.subtract(i, 'month').date(1).hour(8))
    const stats = getGroupStats({ group: groupOf(dates), windowStart: dates[5].unix(), now })
    expect(stats.unit).toBe('month')
    expect(stats.chartKind).toBe('dots')
    expect(stats.dots).toHaveLength(6)
    expect(tile(stats, 'cadence').value).toBe('About monthly')
    expect(tile(stats, 'total').value).toBe('6 times')
  })

  test('once: no chart, and the Alert setting explains why', () => {
    const stats = getGroupStats({
      group: groupOf([NOW.subtract(10, 'day')]),
      windowStart: NOW.subtract(30, 'day').unix(),
      now,
      dataAlert: { notification_type: 'CONTINUOUS', reset_period: 'MONTH' },
    })
    expect(stats.chartKind).toBe('none')
    expect(tile(stats, 'total').value).toBe('Once')
    expect(tile(stats, 'cadence')).toBeUndefined()
    expect(tile(stats, 'frequency').value).toBe('At most once a month')
  })

  test('twice: the time between them, not a made-up cadence', () => {
    const stats = getGroupStats({
      group: groupOf([NOW.subtract(2, 'day'), NOW.subtract(16, 'day')]),
      windowStart: NOW.subtract(30, 'day').unix(),
      now,
    })
    expect(tile(stats, 'cadence')).toBeUndefined()
    expect(tile(stats, 'gap').value).toBe('2 weeks')
    expect(stats.chartKind).toBe('dots')
  })

  test('the window starts at the oldest loaded notification, so quiet stretches count', () => {
    const stats = getGroupStats({
      group: groupOf([NOW.subtract(1, 'day')]),
      windowStart: NOW.subtract(40, 'day').unix(),
      now,
    })
    expect(stats.since).toBe(`since ${NOW.subtract(40, 'day').format('MMM D')}`)
  })

  test('never shows more than four tiles', () => {
    const dates = Array.from({ length: 30 }, (_, i) => NOW.subtract(i, 'day').hour(7))
    const stats = getGroupStats({
      group: groupOf(dates),
      windowStart: dates[29].unix(),
      now,
      dataAlert: { notification_type: 'CONTINUOUS', reset_period: 'DAY' },
    })
    expect(stats.tiles.length).toBeLessThanOrEqual(4)
  })
})

describe('helpers', () => {
  test('pickUnit follows the window and the gap', () => {
    expect(pickUnit(36 * 3600)).toBe('hour')
    expect(pickUnit(30 * 86400)).toBe('day')
    expect(pickUnit(30 * 86400, 8 * 86400)).toBe('week')
    expect(pickUnit(30 * 86400, 30 * 86400)).toBe('month')
    expect(pickUnit(3 * 365 * 86400)).toBe('month')
  })

  test('describeGap', () => {
    expect(describeGap(3 * 3600)).toBe('About 8 times a day')
    expect(describeGap(86400)).toBe('About daily')
    expect(describeGap(3 * 86400)).toBe('About every 3 days')
    expect(describeGap(7 * 86400)).toBe('About weekly')
    expect(describeGap(14 * 86400)).toBe('About every 2 weeks')
    expect(describeGap(31 * 86400)).toBe('About monthly')
    expect(describeGap(90 * 86400)).toBe('About every 3 months')
  })

  test("the sparkline has the detail chart's exact buckets", () => {
    const dates = Array.from({ length: 12 }, (_, i) => NOW.subtract(i, 'month').date(1).hour(8))
    const group = groupOf(dates)
    const windowStart = dates[11].unix()
    const stats = getGroupStats({ group, windowStart, now })
    expect(getSparkline(group, windowStart, now)).toEqual(stats.buckets.map((b) => b.count))
    expect(stats.unit).toBe('month')
  })
})
