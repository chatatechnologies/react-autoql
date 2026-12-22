import React from 'react'
import PropTypes from 'prop-types'
import { initializeAlert, getAuthentication } from 'autoql-fe-utils'

import { Icon } from '../../Icon'
import { Button } from '../../Button'
import { LoadingDots } from '../../LoadingDots'
import { ConfirmPopover } from '../../ConfirmPopover'
import AlertActionsMenu from '../Alerts/AlertActionsMenu'
import { NotificationQueryResponse } from '../NotificationQueryResponse'
import {
  formatNotificationTime,
  getNotificationTitle,
  isCompositeNotification,
  isDataAlertActive,
  isDataAlertInErrorState,
  isNotificationError,
  isNotificationUnread,
} from './notificationHelpers'

// The right-hand panel: one notification's header, actions and data. Keyed by notification id
// by its parent, so restart state never leaks from one notification to the next.
export default class NotificationDetail extends React.Component {
  static propTypes = {
    notification: PropTypes.object.isRequired,
    dataAlert: PropTypes.object,
    dataAlertStatus: PropTypes.string,
    queryResponse: PropTypes.object,
    authentication: PropTypes.object,
    queryResponseProps: PropTypes.object,
    popoverParentElement: PropTypes.any,
    showBackButton: PropTypes.bool,
    backLabel: PropTypes.string,
    enableSettingsMenu: PropTypes.bool,
    enableNotificationsMenu: PropTypes.bool,
    onBack: PropTypes.func,
    onToggleRead: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onChangeDataAlertStatus: PropTypes.func,
    onEditDataAlert: PropTypes.func,
    onSuccessCallback: PropTypes.func,
    onErrorCallback: PropTypes.func,
    onDataAlertChange: PropTypes.func,
  }

  static defaultProps = {
    dataAlert: undefined,
    dataAlertStatus: undefined,
    queryResponse: undefined,
    authentication: {},
    queryResponseProps: {},
    popoverParentElement: undefined,
    showBackButton: false,
    backLabel: 'Notifications',
    enableSettingsMenu: true,
    enableNotificationsMenu: true,
    onBack: () => {},
    onChangeDataAlertStatus: () => {},
    onEditDataAlert: () => {},
    onSuccessCallback: () => {},
    onErrorCallback: () => {},
    onDataAlertChange: () => {},
  }

  state = { isRestarting: false, restarted: false }

  componentWillUnmount = () => {
    this.unmounted = true
  }

  restartAlert = () => {
    this.setState({ isRestarting: true })
    initializeAlert({ id: this.props.dataAlert?.id, ...getAuthentication(this.props.authentication) })
      .then(() => {
        if (!this.unmounted) {
          this.setState({ restarted: true })
        }
        this.props.onSuccessCallback('Restart successful! Your Data Alert is now active.')
      })
      .catch((error) => {
        console.error(error)
        this.props.onErrorCallback('Data Alert restart unsuccessful. Please try again in a few minutes.')
      })
      .finally(() => {
        if (!this.unmounted) {
          this.setState({ isRestarting: false })
        }
        this.props.onDataAlertChange()
      })
  }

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

  renderHeader = () => {
    const { notification, showBackButton, onBack, onToggleRead, onDelete, popoverParentElement } = this.props
    const title = getNotificationTitle(notification)
    const isUnread = isNotificationUnread(notification)
    const menuItems = this.getMenuItems()

    return (
      <div className='react-autoql-notification-detail-header'>
        {showBackButton && (
          <button type='button' className='react-autoql-notification-detail-back' onClick={onBack}>
            <Icon type='caret-left' />
            <span>{this.props.backLabel}</span>
          </button>
        )}
        <div className='react-autoql-notification-detail-heading'>
          <div className='react-autoql-notification-detail-titles'>
            <h2 className='react-autoql-notification-detail-title'>
              {isNotificationError(notification) && <Icon type='warning-triangle' />}
              {!isNotificationError(notification) && isCompositeNotification(notification) && <Icon type='layers' />}
              <span>{title}</span>
            </h2>
            <div className='react-autoql-notification-detail-meta'>
              {notification.project?.name && (
                <span className='react-autoql-notification-detail-project'>{notification.project.name}</span>
              )}
              <time>{formatNotificationTime(notification.created_at)}</time>
            </div>
          </div>
          <div className='react-autoql-notification-detail-actions'>
            <button
              type='button'
              className='react-autoql-notifications-icon-btn'
              aria-label={isUnread ? 'Mark as read' : 'Mark as unread'}
              data-tooltip-content={isUnread ? 'Mark as read' : 'Mark as unread'}
              data-tooltip-id={this.props.queryResponseProps?.tooltipID}
              onClick={onToggleRead}
            >
              <Icon type={isUnread ? 'mark-read' : 'mark-unread'} />
            </button>
            <ConfirmPopover
              title='Delete this notification?'
              confirmText='Delete'
              backText='Cancel'
              danger
              popoverParentElement={popoverParentElement}
              positions={['bottom', 'left', 'top', 'right']}
              align='end'
              onConfirm={onDelete}
            >
              <button
                type='button'
                className='react-autoql-notifications-icon-btn'
                aria-label='Delete notification'
                data-tooltip-content='Delete'
                data-tooltip-id={this.props.queryResponseProps?.tooltipID}
              >
                <Icon type='trash' />
              </button>
            </ConfirmPopover>
            {menuItems.length > 0 && <AlertActionsMenu alertTitle={title} items={menuItems} />}
          </div>
        </div>
      </div>
    )
  }

  renderError = () => {
    const { notification, dataAlert } = this.props
    const timestamp = formatNotificationTime(notification.created_at)

    if (dataAlert?.id && isDataAlertInErrorState(dataAlert)) {
      return (
        <div className='react-autoql-notification-detail-error'>
          <p>
            This Data Alert encountered an error{timestamp ? ` on ${timestamp}` : ''}. To resolve this issue, try
            restarting the Alert by clicking the button below.
          </p>
          <Button
            type='primary'
            icon={this.state.restarted ? 'check' : 'refresh'}
            loading={this.state.isRestarting}
            disabled={this.state.restarted}
            onClick={this.restartAlert}
          >
            {this.state.restarted ? 'Restarted' : 'Restart Alert'}
          </Button>
          <p className='react-autoql-notification-detail-error-hint'>
            If the problem persists, you may need to create a new Data Alert.
          </p>
        </div>
      )
    }

    return (
      <div className='react-autoql-notification-detail-error'>
        <p>
          This Data Alert encountered an error{timestamp ? ` on ${timestamp}` : ''}. It has since been{' '}
          {dataAlert?.id
            ? 'restarted and is no longer in an error state.'
            : 'deleted and no longer triggering notifications.'}{' '}
          Feel free to delete this notification.
        </p>
      </div>
    )
  }

  renderBody = () => {
    const { notification, queryResponse, authentication, queryResponseProps, popoverParentElement } = this.props

    if (isNotificationError(notification)) {
      return this.renderError()
    }

    if (!queryResponse) {
      return (
        <div className='react-autoql-notification-detail-loading'>
          <LoadingDots />
        </div>
      )
    }

    return (
      <div className='react-autoql-notification-detail-data'>
        <NotificationQueryResponse
          key={queryResponse?.data?.data?.query_id ?? notification.id}
          {...queryResponseProps}
          authentication={authentication}
          queryResponse={queryResponse}
          popoverParentElement={popoverParentElement}
          shouldRender
        />
      </div>
    )
  }

  render = () => (
    <section className='react-autoql-notification-detail' aria-label='Notification'>
      {this.renderHeader()}
      {this.renderBody()}
    </section>
  )
}
