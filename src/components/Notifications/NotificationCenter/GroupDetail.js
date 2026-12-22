import React from 'react'
import PropTypes from 'prop-types'

import dayjs from '../../../js/dayjsWithPlugins'
import { Icon } from '../../Icon'
import AlertActionsMenu from '../Alerts/AlertActionsMenu'
import { getAlertState } from '../Alerts/alertHelpers'
import { formatBucket, getGroupStats, toUnix } from './groupStats'
import {
  formatNotificationTime,
  getNotificationMessage,
  isCompositeNotification,
  isDataAlertActive,
  isNotificationError,
  isNotificationUnread,
} from './notificationHelpers'

const TIMELINE_LIMIT = 8

const formatDayLabel = (date) => {
  if (date.isSame(dayjs(), 'day')) {
    return 'Today'
  }
  if (date.isSame(dayjs().subtract(1, 'day'), 'day')) {
    return 'Yesterday'
  }
  return date.format(date.isSame(dayjs(), 'year') ? 'ddd, MMM D' : 'ddd, MMM D, YYYY')
}

// Grouped view's right panel: one Data Alert's trigger history. Keyed by group by its parent.
export default class GroupDetail extends React.Component {
  static propTypes = {
    group: PropTypes.object.isRequired,
    dataAlert: PropTypes.object,
    dataAlertStatus: PropTypes.string,
    windowStart: PropTypes.number,
    now: PropTypes.number,
    canLoadOlder: PropTypes.bool,
    isLoadingOlder: PropTypes.bool,
    showBackButton: PropTypes.bool,
    enableSettingsMenu: PropTypes.bool,
    enableNotificationsMenu: PropTypes.bool,
    tooltipID: PropTypes.string,
    onBack: PropTypes.func,
    onLoadOlder: PropTypes.func,
    onMarkGroupRead: PropTypes.func.isRequired,
    onOpenNotification: PropTypes.func.isRequired,
    onChangeDataAlertStatus: PropTypes.func,
    onEditDataAlert: PropTypes.func,
  }

  static defaultProps = {
    dataAlert: undefined,
    dataAlertStatus: undefined,
    windowStart: undefined,
    now: undefined,
    canLoadOlder: false,
    isLoadingOlder: false,
    showBackButton: false,
    enableSettingsMenu: true,
    enableNotificationsMenu: true,
    tooltipID: undefined,
    onBack: () => {},
    onLoadOlder: () => {},
    onChangeDataAlertStatus: () => {},
    onEditDataAlert: () => {},
  }

  state = { bucket: undefined, showAll: false }

  getStatus = () => this.props.dataAlertStatus ?? this.props.dataAlert?.status

  getMenuItems = () => {
    const { dataAlert, enableSettingsMenu, enableNotificationsMenu, onChangeDataAlertStatus, onEditDataAlert } =
      this.props
    const status = this.getStatus()
    const items = []
    if (status && enableNotificationsMenu) {
      const isActive = isDataAlertActive(status)
      items.push({
        key: 'status',
        label: isActive ? 'Turn off Alert' : 'Turn on Alert',
        icon: isActive ? 'notification-off' : 'notification',
        onSelect: () => onChangeDataAlertStatus(isActive ? 'INACTIVE' : 'ACTIVE'),
      })
    }
    if (dataAlert && enableSettingsMenu) {
      items.push({
        key: 'settings',
        label: 'Alert settings',
        icon: 'settings',
        onSelect: () => onEditDataAlert(dataAlert),
      })
    }
    return items
  }

  toggleBucket = (bucket) =>
    this.setState((state) => ({ bucket: state.bucket?.start === bucket.start ? undefined : bucket, showAll: false }))

  renderHeader = () => {
    const { group, dataAlert, showBackButton, onBack, onMarkGroupRead, tooltipID } = this.props
    const status = this.getStatus()
    const alertState = dataAlert || status ? getAlertState(dataAlert, status) : undefined
    const menuItems = this.getMenuItems()

    return (
      <div className='react-autoql-notification-detail-header'>
        {showBackButton && (
          <button type='button' className='react-autoql-notification-detail-back' onClick={onBack}>
            <Icon type='caret-left' />
            <span>Alerts</span>
          </button>
        )}
        <div className='react-autoql-notification-detail-heading'>
          <div className='react-autoql-notification-detail-titles'>
            <h2 className='react-autoql-notification-detail-title'>
              {isCompositeNotification(group.notifications[0]) && <Icon type='layers' />}
              <span>{group.title}</span>
            </h2>
            {group.message && <p className='react-autoql-notifications-group-message'>{group.message}</p>}
            <div className='react-autoql-notification-detail-meta'>
              {group.project?.name && (
                <span className='react-autoql-notification-detail-project'>{group.project.name}</span>
              )}
              {alertState && (
                <span
                  className={`react-autoql-notifications-alert-state is-${alertState.key}`}
                  data-tooltip-content={alertState.tooltip}
                  data-tooltip-id={tooltipID}
                >
                  <Icon type={alertState.icon} />
                  {alertState.label}
                </span>
              )}
            </div>
          </div>
          <div className='react-autoql-notification-detail-actions'>
            {group.unreadCount > 0 && (
              <button type='button' className='react-autoql-notifications-text-btn' onClick={onMarkGroupRead}>
                Mark {group.unreadCount} as read
              </button>
            )}
            {menuItems.length > 0 && <AlertActionsMenu alertTitle={group.title} items={menuItems} />}
          </div>
        </div>
      </div>
    )
  }

  renderTiles = (stats) => (
    <div className='react-autoql-notifications-stats'>
      {stats.tiles.map((tile) => (
        <div key={tile.key} className={`react-autoql-notifications-stat${tile.isText ? ' is-text' : ''}`}>
          <span className='react-autoql-notifications-stat-label'>{tile.label}</span>
          <span className='react-autoql-notifications-stat-value'>{tile.value}</span>
          {tile.detail && <span className='react-autoql-notifications-stat-detail'>{tile.detail}</span>}
        </div>
      ))}
    </div>
  )

  renderBars = (stats, now) => {
    const max = Math.max(...stats.buckets.map((b) => b.count), 1)
    const selected = this.state.bucket
    const { buckets, unit } = stats
    const axis = [buckets[0], buckets[Math.floor((buckets.length - 1) / 2)], buckets[buckets.length - 1]]

    return (
      <>
        <div className='react-autoql-notifications-chart-bars' role='group' aria-label={`Triggers per ${unit}`}>
          {buckets.map((bucket) => {
            const label = `${formatBucket(dayjs.unix(bucket.start), unit, now)}: ${bucket.count} notification${
              bucket.count === 1 ? '' : 's'
            }`
            const isDimmed = selected && selected.start !== bucket.start
            return (
              <button
                key={bucket.start}
                type='button'
                className='react-autoql-notifications-chart-bar-btn'
                aria-label={label}
                aria-pressed={selected?.start === bucket.start}
                data-tooltip-content={label}
                data-tooltip-id={this.props.tooltipID}
                disabled={!bucket.count}
                onClick={() => this.toggleBucket(bucket)}
              >
                <span
                  className={`react-autoql-notifications-chart-bar${bucket.count ? ' is-filled' : ''}${
                    isDimmed ? ' is-dimmed' : ''
                  }`}
                  style={{
                    height: bucket.count ? `${Math.max(6, Math.round((bucket.count / max) * 100))}%` : undefined,
                  }}
                />
              </button>
            )
          })}
        </div>
        <div className='react-autoql-notifications-chart-axis' aria-hidden='true'>
          {axis.map((bucket, i) => (
            <span key={i}>{formatBucket(dayjs.unix(bucket.start), unit, now)}</span>
          ))}
        </div>
      </>
    )
  }

  renderDots = (stats, now) => (
    <>
      <div className='react-autoql-notifications-chart-dots'>
        <span className='react-autoql-notifications-chart-dots-line' aria-hidden='true' />
        {stats.dots.map((dot) => {
          const label = formatNotificationTime(dot.time)
          return (
            <span
              key={dot.time}
              className='react-autoql-notifications-chart-dot'
              style={{ left: `${dot.position * 100}%` }}
              role='img'
              aria-label={label}
              data-tooltip-content={label}
              data-tooltip-id={this.props.tooltipID}
            />
          )
        })}
      </div>
      <div className='react-autoql-notifications-chart-axis' aria-hidden='true'>
        <span>{dayjs.unix(stats.windowStart).format('MMM D')}</span>
        <span>{now.isSame(dayjs.unix(stats.windowStart), 'day') ? '' : 'Today'}</span>
      </div>
    </>
  )

  renderChart = (stats) => {
    if (stats.chartKind === 'none') {
      return null
    }
    const now = dayjs.unix(this.props.now ?? dayjs().unix())
    const selected = this.state.bucket

    return (
      <div className='react-autoql-notifications-chart'>
        <div className='react-autoql-notifications-chart-heading'>
          <h3>{stats.chartKind === 'bars' ? `Triggers per ${stats.unit}` : 'When it triggered'}</h3>
          {selected && (
            <button
              type='button'
              className='react-autoql-notifications-chart-filter'
              aria-label='Show every notification'
              onClick={() => this.setState({ bucket: undefined })}
            >
              {formatBucket(dayjs.unix(selected.start), stats.unit, now)}
              <Icon type='close' />
            </button>
          )}
        </div>
        {stats.chartKind === 'bars' ? this.renderBars(stats, now) : this.renderDots(stats, now)}
      </div>
    )
  }

  renderCoverage = (stats) => {
    const { canLoadOlder, isLoadingOlder, onLoadOlder } = this.props
    if (!canLoadOlder || stats.count > 2) {
      return null
    }
    return (
      <div className='react-autoql-notifications-coverage'>
        <span>
          {stats.count === 1 ? 'Triggered once' : 'Triggered twice'} in the loaded history. Older notifications may show
          a pattern.
        </span>
        <button
          type='button'
          className='react-autoql-notifications-text-btn is-accent'
          disabled={isLoadingOlder}
          onClick={onLoadOlder}
        >
          Load older
        </button>
      </div>
    )
  }

  renderTimeline = () => {
    const { group, onOpenNotification } = this.props
    const { bucket, showAll } = this.state
    const inBucket = (n) => {
      const time = toUnix(n.created_at)
      return time >= bucket.start && time < bucket.end
    }
    const all = bucket ? group.notifications.filter(inBucket) : group.notifications
    const shown = showAll || bucket ? all : all.slice(0, TIMELINE_LIMIT)

    const days = []
    shown.forEach((notification) => {
      const date = dayjs.unix(toUnix(notification.created_at) ?? 0)
      const label = formatDayLabel(date)
      const last = days[days.length - 1]
      if (last?.label === label) {
        last.items.push(notification)
      } else {
        days.push({ label, items: [notification] })
      }
    })

    return (
      <div className='react-autoql-notifications-timeline'>
        <h3>{bucket ? `${all.length} notification${all.length === 1 ? '' : 's'}` : 'Recent notifications'}</h3>
        {days.map((day) => (
          <div key={day.label} className='react-autoql-notifications-timeline-day'>
            <span className='react-autoql-notifications-timeline-date'>{day.label}</span>
            {day.items.map((notification) => {
              const isUnread = isNotificationUnread(notification)
              return (
                <button
                  key={notification.id}
                  type='button'
                  className='react-autoql-notifications-timeline-entry'
                  onClick={() => onOpenNotification(notification)}
                >
                  <span
                    className={`react-autoql-notifications-row-dot${isUnread ? '' : ' is-read'}`}
                    role={isUnread ? 'img' : undefined}
                    aria-label={isUnread ? 'Unread' : undefined}
                  />
                  <time>{dayjs.unix(toUnix(notification.created_at) ?? 0).format('h:mma')}</time>
                  <span className='react-autoql-notifications-timeline-message'>
                    {isNotificationError(notification) && <Icon type='warning-triangle' />}
                    {/* The header already shows the Alert's message; only a different one is repeated here */}
                    {(isNotificationError(notification) || notification.message !== group.message) &&
                      getNotificationMessage(notification)}
                  </span>
                  <span className='react-autoql-notifications-timeline-open'>
                    {isNotificationError(notification) ? 'View error' : 'View data'}
                    <Icon type='caret-right' />
                  </span>
                </button>
              )
            })}
          </div>
        ))}
        {!bucket && !showAll && all.length > TIMELINE_LIMIT && (
          <button
            type='button'
            className='react-autoql-notifications-text-btn is-accent'
            onClick={() => this.setState({ showAll: true })}
          >
            Show all {all.length}
          </button>
        )}
      </div>
    )
  }

  render = () => {
    const { group, dataAlert, windowStart, now } = this.props
    const stats = getGroupStats({ group, windowStart, now, dataAlert })

    return (
      <div className='react-autoql-notification-detail react-autoql-notifications-group-detail'>
        {this.renderHeader()}
        <div className='react-autoql-notifications-group-body'>
          {this.renderTiles(stats)}
          {this.renderCoverage(stats)}
          {this.renderChart(stats)}
          {this.renderTimeline()}
        </div>
      </div>
    )
  }
}
