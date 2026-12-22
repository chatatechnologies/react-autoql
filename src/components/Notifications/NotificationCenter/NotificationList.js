import React from 'react'
import PropTypes from 'prop-types'

import { Icon } from '../../Icon'
import { Spinner } from '../../Spinner'
import SelectCircle from './SelectCircle'
import {
  formatNotificationListTime,
  formatNotificationTime,
  getNotificationMessage,
  getNotificationTitle,
  isCompositeNotification,
  isNotificationError,
  isNotificationUnread,
} from './notificationHelpers'

const SKELETON_ROWS = 6
// Start the next page while the user is still this far from the bottom
const LOAD_MORE_THRESHOLD = 240

export default class NotificationList extends React.Component {
  static propTypes = {
    notifications: PropTypes.arrayOf(PropTypes.shape({})).isRequired,
    activeId: PropTypes.string,
    isLoading: PropTypes.bool,
    isFetchingMore: PropTypes.bool,
    hasMore: PropTypes.bool,
    isSelecting: PropTypes.bool,
    selectedIds: PropTypes.instanceOf(Set),
    showProjectName: PropTypes.bool,
    onRowClick: PropTypes.func.isRequired,
    onLoadMore: PropTypes.func,
  }

  static defaultProps = {
    activeId: undefined,
    isLoading: false,
    isFetchingMore: false,
    hasMore: false,
    isSelecting: false,
    selectedIds: new Set(),
    showProjectName: true,
    onLoadMore: () => {},
  }

  componentDidUpdate = () => {
    // A short first page may not fill the panel, so no scroll event would ever ask for more
    this.loadMoreIfNeeded()
  }

  onScroll = () => this.loadMoreIfNeeded()

  loadMoreIfNeeded = () => {
    const { hasMore, isFetchingMore, isLoading, onLoadMore } = this.props
    const el = this.scrollRef
    // clientHeight is 0 until the panel is laid out; nothing is "near the bottom" yet
    if (!el || !el.clientHeight || !hasMore || isFetchingMore || isLoading) {
      return
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_THRESHOLD) {
      onLoadMore()
    }
  }

  rowRefs = []

  // Up/Down move through the list (and open the row, outside select mode); Home/End jump
  onKeyDown = (e) => {
    const { notifications, isSelecting, onRowClick, onLoadMore, hasMore } = this.props
    const index = this.rowRefs.indexOf(document.activeElement)
    if (index === -1) {
      return
    }

    let next
    if (e.key === 'ArrowDown') {
      next = Math.min(index + 1, notifications.length - 1)
      if (index === notifications.length - 1 && hasMore) {
        onLoadMore()
      }
    } else if (e.key === 'ArrowUp') {
      next = Math.max(index - 1, 0)
    } else if (e.key === 'Home') {
      next = 0
    } else if (e.key === 'End') {
      next = notifications.length - 1
    } else {
      return
    }

    e.preventDefault()
    if (next === index) {
      return
    }
    this.rowRefs[next]?.focus()
    this.rowRefs[next]?.scrollIntoView?.({ block: 'nearest' })
    if (!isSelecting) {
      onRowClick(notifications[next], next)
    }
  }

  renderSkeleton = () => (
    <div className='react-autoql-notifications-list-skeleton' aria-hidden='true'>
      {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
        <div key={i} className='react-autoql-notifications-row is-skeleton'>
          <span className='react-autoql-notifications-skeleton-line is-title' />
          <span className='react-autoql-notifications-skeleton-line' />
        </div>
      ))}
    </div>
  )

  renderRow = (notification, index) => {
    const { activeId, isSelecting, selectedIds, showProjectName, onRowClick } = this.props
    const isActive = !isSelecting && notification.id === activeId
    const isUnread = isNotificationUnread(notification)
    const isError = isNotificationError(notification)
    const isSelected = selectedIds.has(notification.id)
    const title = getNotificationTitle(notification)
    const projectName = showProjectName ? notification.project?.name : undefined

    const className = [
      'react-autoql-notifications-row',
      isActive && 'is-active',
      isUnread && 'is-unread',
      isError && 'is-error',
      isSelected && 'is-selected',
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <li key={notification.id}>
        <button
          ref={(r) => (this.rowRefs[index] = r)}
          type='button'
          className={className}
          aria-current={isActive ? 'true' : undefined}
          aria-pressed={isSelecting ? isSelected : undefined}
          aria-label={isSelecting ? `Select ${title}` : undefined}
          onClick={(e) => onRowClick(notification, index, e)}
        >
          {isSelecting ? (
            <span className='react-autoql-notifications-row-check'>
              <SelectCircle checked={isSelected} />
            </span>
          ) : (
            <span
              className='react-autoql-notifications-row-dot'
              role={isUnread ? 'img' : undefined}
              aria-label={isUnread ? 'Unread' : undefined}
            />
          )}
          <span className='react-autoql-notifications-row-body'>
            <span className='react-autoql-notifications-row-top'>
              <span className='react-autoql-notifications-row-title'>
                {isError && <Icon type='warning-triangle' />}
                {!isError && isCompositeNotification(notification) && <Icon type='layers' />}
                <span>{title}</span>
              </span>
              <time
                className='react-autoql-notifications-row-time'
                title={formatNotificationTime(notification.created_at)}
              >
                {formatNotificationListTime(notification.created_at)}
              </time>
            </span>
            {getNotificationMessage(notification) && (
              <span className='react-autoql-notifications-row-message'>{getNotificationMessage(notification)}</span>
            )}
            {projectName && (
              <span className='react-autoql-notifications-row-meta'>
                <span className='react-autoql-notifications-project-chip'>{projectName}</span>
              </span>
            )}
          </span>
        </button>
      </li>
    )
  }

  render = () => {
    const { notifications, isLoading, isFetchingMore } = this.props
    this.rowRefs.length = notifications.length

    return (
      <div className='react-autoql-notifications-list' ref={(r) => (this.scrollRef = r)} onScroll={this.onScroll}>
        {isLoading ? (
          this.renderSkeleton()
        ) : (
          <ul aria-label='Notifications' onKeyDown={this.onKeyDown}>
            {notifications.map(this.renderRow)}
          </ul>
        )}
        {isFetchingMore && (
          <div className='react-autoql-notifications-list-more'>
            <Spinner />
          </div>
        )}
      </div>
    )
  }
}
