import React from 'react'
import PropTypes from 'prop-types'
import { getAuthentication, initializeAlert, updateDataAlertStatus } from 'autoql-fe-utils'

import { Icon } from '../../Icon'
import { Switch } from '../../Switch'
import { authenticationType } from '../../../props/types'
import AlertActionsMenu from './AlertActionsMenu'
import {
  getAlertEditTarget,
  getAlertFrequencyText,
  getAlertNextCheckText,
  getAlertProjectName,
  getAlertState,
  getAlertToggle,
  isCompositeAlert,
  isCustomAlert,
} from './alertHelpers'

export default class AlertsTableRow extends React.Component {
  static propTypes = {
    dataAlert: PropTypes.shape({
      id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
      type: PropTypes.string,
      status: PropTypes.string,
      title: PropTypes.string,
      message: PropTypes.string,
      description: PropTypes.string,
    }).isRequired,
    authentication: authenticationType,
    // (dataAlert) => authentication for that Alert's own project; falls back to `authentication`
    getAlertAuthentication: PropTypes.func,
    tooltipID: PropTypes.string,
    isNarrow: PropTypes.bool,
    showProject: PropTypes.bool,
    showActions: PropTypes.bool,
    // Combined alerts can only be edited when the host can open the combined editor
    canEditCombined: PropTypes.bool,
    canCreateCustomFiltered: PropTypes.bool,
    onEdit: PropTypes.func,
    onCreateCustomFiltered: PropTypes.func,
    onDelete: PropTypes.func,
    onStatusChange: PropTypes.func,
    onInitialize: PropTypes.func,
    onErrorCallback: PropTypes.func,
  }

  static defaultProps = {
    tooltipID: undefined,
    isNarrow: false,
    showProject: false,
    showActions: true,
    canEditCombined: true,
    canCreateCustomFiltered: false,
    onEdit: () => {},
    onCreateCustomFiltered: () => {},
    onDelete: () => {},
    onStatusChange: () => {},
    onInitialize: () => {},
    onErrorCallback: () => {},
  }

  state = {
    status: this.props.dataAlert?.status,
    isUpdatingStatus: false,
    isInitializing: false,
  }

  componentDidMount = () => {
    this._isMounted = true
  }

  componentDidUpdate = (prevProps) => {
    if (this.props.dataAlert?.status !== prevProps.dataAlert?.status) {
      this.setState({ status: this.props.dataAlert?.status })
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
  }

  getAuthentication = () => this.props.getAlertAuthentication?.(this.props.dataAlert) ?? this.props.authentication

  getAlert = () => ({ ...this.props.dataAlert, status: this.state.status })

  getEditTarget = () => {
    const target = getAlertEditTarget(this.props.dataAlert)
    if (target === 'combined' && !this.props.canEditCombined) {
      return null
    }
    return target
  }

  edit = (step, options) => {
    const target = this.getEditTarget()
    if (target) {
      this.props.onEdit(this.getAlert(), target, step, options)
    }
  }

  onRowClick = () => this.edit()

  onTitleClick = (e) => {
    e.stopPropagation()
    this.edit()
  }

  onToggle = (checked) => {
    const previousStatus = this.state.status
    const status = checked ? 'ACTIVE' : 'INACTIVE'
    this.setState({ status, isUpdatingStatus: true })

    updateDataAlertStatus({
      ...getAuthentication(this.getAuthentication()),
      dataAlertId: this.props.dataAlert.id,
      type: this.props.dataAlert.type,
      status,
    })
      .then(() => {
        if (!this._isMounted) {
          return
        }
        this.setState({ isUpdatingStatus: false })
        this.props.onStatusChange({ ...this.props.dataAlert, status })
      })
      .catch((error) => {
        console.error(error)
        if (this._isMounted) {
          this.setState({ status: previousStatus, isUpdatingStatus: false })
        }
        this.props.onErrorCallback(error)
      })
  }

  onRestart = (e) => {
    e.stopPropagation()
    if (this.state.isInitializing) {
      return
    }
    this.setState({ isInitializing: true })
    initializeAlert({ id: this.props.dataAlert?.id, ...getAuthentication(this.getAuthentication()) })
      .catch((error) => {
        console.error(error)
        this.props.onErrorCallback(error)
      })
      .finally(() => {
        if (this._isMounted) {
          this.setState({ isInitializing: false })
        }
        this.props.onInitialize(this.props.dataAlert)
      })
  }

  getActionItems = () => {
    const { dataAlert, canCreateCustomFiltered } = this.props
    const target = this.getEditTarget()
    const items = []

    if (target) {
      items.push({
        key: 'edit',
        label: 'Edit settings',
        icon: 'settings',
        onSelect: () => this.edit(undefined, { startInEditMode: true }),
      })
    }
    // Only the standard editor has a schedule step to jump to
    if (target === 'edit') {
      items.push({ key: 'schedule', label: 'Edit schedule', icon: 'calendar', onSelect: () => this.edit('schedule') })
    }
    if (canCreateCustomFiltered && !isCompositeAlert(dataAlert)) {
      items.push({
        key: 'custom-filtered',
        label: 'Create custom filtered Alert',
        icon: 'layers-plus',
        onSelect: () => this.props.onCreateCustomFiltered(this.getAlert()),
      })
    }
    if (isCustomAlert(dataAlert)) {
      items.push({
        key: 'delete',
        label: 'Delete',
        icon: 'trash',
        danger: true,
        onSelect: () => this.props.onDelete(this.getAlert()),
      })
    }

    return items
  }

  renderTitle = () => {
    const { dataAlert } = this.props
    const title = dataAlert?.title || 'Untitled Alert'

    return (
      <div className='react-autoql-alerts-title-cell'>
        {this.getEditTarget() ? (
          <button type='button' className='react-autoql-alerts-title' onClick={this.onTitleClick}>
            {title}
          </button>
        ) : (
          <span className='react-autoql-alerts-title'>{title}</span>
        )}
        {/* The description says what the Alert is for. The notification message isn't shown: it's
            what the notification says, and showing it here made the two easy to mistake */}
        {!!dataAlert?.description && <span className='react-autoql-alerts-message'>{dataAlert.description}</span>}
      </div>
    )
  }

  renderState = () => {
    const state = getAlertState(this.props.dataAlert, this.state.status)

    return (
      <span className={`react-autoql-alerts-state is-${state.key}`}>
        <span
          className='react-autoql-alerts-state-label'
          data-tooltip-id={this.props.tooltipID}
          data-tooltip-content={state.tooltip}
        >
          <Icon type={state.icon} />
          <span>{state.label}</span>
        </span>
        {state.canRestart && (
          <button
            type='button'
            className='react-autoql-alerts-restart-btn'
            aria-label='Restart Alert'
            data-tooltip-id={this.props.tooltipID}
            data-tooltip-content={state.restartTooltip ?? 'Restart Alert'}
            disabled={this.state.isInitializing}
            onClick={this.onRestart}
          >
            <Icon type='refresh' spinning={this.state.isInitializing} />
          </button>
        )}
      </span>
    )
  }

  renderToggle = () => {
    const toggle = getAlertToggle(this.props.dataAlert, this.state.status)

    return (
      <span
        className='react-autoql-alerts-toggle'
        onClick={(e) => e.stopPropagation()}
        data-tooltip-id={toggle.tooltip ? this.props.tooltipID : undefined}
        data-tooltip-content={toggle.tooltip}
      >
        <Switch
          checked={toggle.checked}
          disabled={toggle.disabled || this.state.isUpdatingStatus}
          onChange={this.onToggle}
          displaySwitchText={false}
          aria-label={`${toggle.ariaLabel}: ${this.props.dataAlert?.title ?? ''}`}
        />
        <span className='react-autoql-alerts-toggle-label'>{toggle.label}</span>
      </span>
    )
  }

  renderActions = () => <AlertActionsMenu alertTitle={this.props.dataAlert?.title} items={this.getActionItems()} />

  renderCard = () => {
    const { dataAlert, showProject, showActions } = this.props
    const toggle = getAlertToggle(dataAlert, this.state.status)

    return (
      <div
        className={`react-autoql-alerts-card${toggle.checked ? '' : ' is-off'}${
          this.getEditTarget() ? ' is-clickable' : ''
        }`}
        onClick={this.onRowClick}
        data-test='react-autoql-alerts-row'
      >
        <div className='react-autoql-alerts-card-header'>
          {this.renderTitle()}
          {showActions && <span onClick={(e) => e.stopPropagation()}>{this.renderActions()}</span>}
        </div>
        <dl className='react-autoql-alerts-card-meta'>
          {showProject && (
            <div>
              <dt>Project</dt>
              <dd>{getAlertProjectName(dataAlert)}</dd>
            </div>
          )}
          <div>
            <dt>Frequency</dt>
            <dd>{getAlertFrequencyText(dataAlert)}</dd>
          </div>
          <div>
            <dt>State</dt>
            <dd>{this.renderState()}</dd>
          </div>
          <div>
            <dt>Next check</dt>
            <dd>{getAlertNextCheckText(dataAlert, this.state.status)}</dd>
          </div>
        </dl>
        <div className='react-autoql-alerts-card-footer'>{this.renderToggle()}</div>
      </div>
    )
  }

  renderRow = () => {
    const { dataAlert, showProject, showActions } = this.props
    const toggle = getAlertToggle(dataAlert, this.state.status)

    return (
      <div
        role='row'
        className={`react-autoql-alerts-row${toggle.checked ? '' : ' is-off'}${
          this.getEditTarget() ? ' is-clickable' : ''
        }`}
        onClick={this.onRowClick}
        data-test='react-autoql-alerts-row'
      >
        <div role='cell'>{this.renderTitle()}</div>
        {showProject && (
          <div role='cell' className='react-autoql-alerts-muted'>
            {getAlertProjectName(dataAlert)}
          </div>
        )}
        <div role='cell' className='react-autoql-alerts-muted'>
          {getAlertFrequencyText(dataAlert)}
        </div>
        <div role='cell'>{this.renderState()}</div>
        <div role='cell' className='react-autoql-alerts-muted react-autoql-alerts-nowrap'>
          {getAlertNextCheckText(dataAlert, this.state.status)}
        </div>
        <div role='cell'>{this.renderToggle()}</div>
        {showActions && (
          <div role='cell' className='react-autoql-alerts-actions-cell' onClick={(e) => e.stopPropagation()}>
            {this.renderActions()}
          </div>
        )}
      </div>
    )
  }

  render = () => (this.props.isNarrow ? this.renderCard() : this.renderRow())
}
