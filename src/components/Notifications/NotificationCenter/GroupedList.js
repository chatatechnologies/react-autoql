import React from 'react'
import PropTypes from 'prop-types'

import { Icon } from '../../Icon'
import { formatNotificationListTime, isCompositeNotification } from './notificationHelpers'
import { getSparkline } from './groupStats'

const SKELETON_ROWS = 6

// Grouped view's list: one row per Data Alert with its trigger count and a sparkline
export default class GroupedList extends React.Component {
  static propTypes = {
    groups: PropTypes.arrayOf(PropTypes.object).isRequired,
    activeKey: PropTypes.string,
    windowStart: PropTypes.number,
    now: PropTypes.number,
    isLoading: PropTypes.bool,
    showProjectName: PropTypes.bool,
    onGroupClick: PropTypes.func.isRequired,
  }

  static defaultProps = {
    activeKey: undefined,
    windowStart: undefined,
    now: undefined,
    isLoading: false,
    showProjectName: true,
  }

  rowRefs = []

  onKeyDown = (e) => {
    const { groups, onGroupClick } = this.props
    const index = this.rowRefs.indexOf(document.activeElement)
    if (index === -1) {
      return
    }

    let next
    if (e.key === 'ArrowDown') {
      next = Math.min(index + 1, groups.length - 1)
    } else if (e.key === 'ArrowUp') {
      next = Math.max(index - 1, 0)
    } else if (e.key === 'Home') {
      next = 0
    } else if (e.key === 'End') {
      next = groups.length - 1
    } else {
      return
    }

    e.preventDefault()
    if (next === index) {
      return
    }
    this.rowRefs[next]?.focus()
    this.rowRefs[next]?.scrollIntoView?.({ block: 'nearest' })
    onGroupClick(groups[next])
  }

  renderSparkline = (group) => {
    const { windowStart, now } = this.props
    if (windowStart === undefined) {
      return null
    }
    const counts = getSparkline(group, windowStart, now)
    const max = Math.max(...counts, 1)
    return (
      <span className={`react-autoql-notifications-spark${counts.length > 30 ? ' is-dense' : ''}`} aria-hidden='true'>
        {counts.map((count, i) => (
          <span
            key={i}
            className={count ? 'is-filled' : undefined}
            style={{ height: count ? `${Math.max(15, Math.round((count / max) * 100))}%` : undefined }}
          />
        ))}
      </span>
    )
  }

  renderRow = (group, index) => {
    const { activeKey, showProjectName, onGroupClick } = this.props
    const isActive = group.key === activeKey
    const total = group.notifications.length
    const last = formatNotificationListTime(group.lastTriggered)
    const projectName = showProjectName ? group.project?.name : undefined

    return (
      <li key={group.key}>
        <button
          ref={(r) => (this.rowRefs[index] = r)}
          type='button'
          className={`react-autoql-notifications-row is-group${isActive ? ' is-active' : ''}${
            group.unreadCount ? ' is-unread' : ''
          }`}
          aria-current={isActive ? 'true' : undefined}
          aria-label={`${group.title}, ${total} notification${total === 1 ? '' : 's'}${
            group.unreadCount ? `, ${group.unreadCount} unread` : ''
          }`}
          onClick={() => onGroupClick(group)}
        >
          <span className='react-autoql-notifications-row-body'>
            <span className='react-autoql-notifications-row-top'>
              <span className='react-autoql-notifications-row-title'>
                {isCompositeNotification(group.notifications[0]) && <Icon type='layers' />}
                <span>{group.title}</span>
              </span>
              {group.unreadCount > 0 && (
                <span className='react-autoql-notifications-group-new'>{group.unreadCount} new</span>
              )}
            </span>
            {group.message && <span className='react-autoql-notifications-row-message'>{group.message}</span>}
            {(projectName || last) && (
              <span className='react-autoql-notifications-row-meta'>
                {projectName && <span className='react-autoql-notifications-project-chip'>{projectName}</span>}
                {last && <span>last {last}</span>}
              </span>
            )}
          </span>
          <span className='react-autoql-notifications-group-side' aria-hidden='true'>
            <span className='react-autoql-notifications-group-count'>{total}</span>
            {this.renderSparkline(group)}
          </span>
        </button>
      </li>
    )
  }

  render = () => {
    const { groups, isLoading } = this.props
    this.rowRefs.length = groups.length

    return (
      <div className='react-autoql-notifications-list'>
        {isLoading ? (
          <div className='react-autoql-notifications-list-skeleton' aria-hidden='true'>
            {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
              <div key={i} className='react-autoql-notifications-row is-skeleton'>
                <span className='react-autoql-notifications-skeleton-line is-title' />
                <span className='react-autoql-notifications-skeleton-line' />
              </div>
            ))}
          </div>
        ) : (
          <ul aria-label='Alerts' onKeyDown={this.onKeyDown}>
            {groups.map(this.renderRow)}
          </ul>
        )}
      </div>
    )
  }
}
