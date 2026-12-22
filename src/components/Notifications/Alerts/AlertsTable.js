import React from 'react'
import PropTypes from 'prop-types'

import { authenticationType } from '../../../props/types'
import { observeContainer } from '../../Charts/measureObserver'
import AlertsTableRow from './AlertsTableRow'

import './AlertsTable.scss'

const SKELETON_COUNT = 4

// Below this the columns can't fit, so rows become stacked cards. Measured on the table
// itself, not the viewport: hosts often embed it in layouts narrower than the window.
const NARROW_WIDTH = 700

export default class AlertsTable extends React.Component {
  static propTypes = {
    alerts: PropTypes.arrayOf(PropTypes.shape({})),
    // Optional: [{ key, label, alerts }]. Rows render under a heading per group (e.g. getAlertGroups)
    groups: PropTypes.arrayOf(
      PropTypes.shape({
        key: PropTypes.string.isRequired,
        label: PropTypes.node,
        alerts: PropTypes.arrayOf(PropTypes.shape({})),
      }),
    ),
    authentication: authenticationType,
    // (dataAlert) => authentication for that Alert's own project; falls back to `authentication`
    getAlertAuthentication: PropTypes.func,
    tooltipID: PropTypes.string,
    loading: PropTypes.bool,
    emptyMessage: PropTypes.node,
    showProject: PropTypes.bool,
    showActions: PropTypes.bool,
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
    alerts: [],
    groups: undefined,
    tooltipID: undefined,
    loading: false,
    emptyMessage: 'No alerts.',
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

  state = { isNarrow: false }

  componentDidMount = () => {
    this._isMounted = true
    this.stopObserving = observeContainer(this.containerRef, ({ width }) => {
      // 0 means detached or hidden (an inactive tab); the next real measurement settles it
      if (!width) {
        return
      }
      const isNarrow = width < NARROW_WIDTH
      if (this._isMounted && isNarrow !== this.state.isNarrow) {
        this.setState({ isNarrow })
      }
    })
  }

  componentWillUnmount = () => {
    this._isMounted = false
    this.stopObserving?.()
  }

  getColumns = () => {
    const { showProject, showActions } = this.props
    return [
      { key: 'alert', label: 'Alert', width: 'minmax(220px, 3fr)' },
      showProject && { key: 'project', label: 'Project', width: 'minmax(110px, 1.2fr)' },
      { key: 'frequency', label: 'Frequency', width: 'minmax(130px, 1.4fr)' },
      { key: 'state', label: 'State', width: 'minmax(120px, 1fr)' },
      { key: 'next', label: 'Next check', width: 'minmax(110px, 1fr)' },
      { key: 'status', label: 'Status', width: '132px' },
      showActions && { key: 'actions', label: '', ariaLabel: 'Actions', width: '44px' },
    ].filter(Boolean)
  }

  renderSkeleton = (columns) =>
    Array.from({ length: SKELETON_COUNT }, (_, i) =>
      this.state.isNarrow ? (
        <div key={i} className='react-autoql-alerts-card is-skeleton' aria-hidden='true'>
          <span className='react-autoql-alerts-skeleton' />
          <span className='react-autoql-alerts-skeleton is-short' />
          <span className='react-autoql-alerts-skeleton is-medium' />
        </div>
      ) : (
        <div key={i} className='react-autoql-alerts-row is-skeleton' aria-hidden='true'>
          {columns.map((column, c) => (
            <div key={column.key}>
              {column.key !== 'actions' && (
                <span className={`react-autoql-alerts-skeleton${c === 0 ? '' : c % 2 ? ' is-medium' : ' is-short'}`} />
              )}
            </div>
          ))}
        </div>
      ),
    )

  renderRows = (alerts) => {
    const rowProps = this.props
    return alerts.map((dataAlert) => (
      <AlertsTableRow
        key={`${dataAlert.type}-${dataAlert.id}`}
        dataAlert={dataAlert}
        isNarrow={this.state.isNarrow}
        authentication={rowProps.authentication}
        getAlertAuthentication={rowProps.getAlertAuthentication}
        tooltipID={rowProps.tooltipID}
        showProject={rowProps.showProject}
        showActions={rowProps.showActions}
        canEditCombined={rowProps.canEditCombined}
        canCreateCustomFiltered={rowProps.canCreateCustomFiltered}
        onEdit={rowProps.onEdit}
        onCreateCustomFiltered={rowProps.onCreateCustomFiltered}
        onDelete={rowProps.onDelete}
        onStatusChange={rowProps.onStatusChange}
        onInitialize={rowProps.onInitialize}
        onErrorCallback={rowProps.onErrorCallback}
      />
    ))
  }

  getAlertCount = () => {
    const { groups, alerts } = this.props
    return groups ? groups.reduce((total, group) => total + (group.alerts?.length ?? 0), 0) : alerts.length
  }

  renderGroupHeading = (group) => {
    const content = <span className='react-autoql-alerts-group-label'>{group.label}</span>

    if (this.state.isNarrow) {
      return (
        <div key={`group-${group.key}`} className='react-autoql-alerts-group' role='heading' aria-level={3}>
          {content}
        </div>
      )
    }

    return (
      <div key={`group-${group.key}`} role='row' className='react-autoql-alerts-group'>
        <div role='rowheader' aria-colspan={this.getColumns().length}>
          {content}
        </div>
      </div>
    )
  }

  renderContent = () => {
    const { groups, alerts } = this.props
    if (!groups) {
      return this.renderRows(alerts)
    }
    return groups
      .filter((group) => group.alerts?.length)
      .map((group) => (
        <React.Fragment key={group.key}>
          {this.renderGroupHeading(group)}
          {this.renderRows(group.alerts)}
        </React.Fragment>
      ))
  }

  renderBody = () => {
    const { loading, emptyMessage } = this.props
    const columns = this.getColumns()

    if (!loading && !this.getAlertCount()) {
      return <div className='react-autoql-alerts-empty'>{emptyMessage}</div>
    }

    if (this.state.isNarrow) {
      return (
        <div className='react-autoql-alerts-cards'>{loading ? this.renderSkeleton(columns) : this.renderContent()}</div>
      )
    }

    return (
      // Header and rows share one scroll container so the columns stay aligned when it scrolls sideways
      <div className='react-autoql-alerts-table-scroll'>
        <div
          role='table'
          aria-busy={loading}
          className='react-autoql-alerts-table-grid'
          style={{ '--react-autoql-alerts-columns': columns.map((c) => c.width).join(' ') }}
        >
          <div role='row' className='react-autoql-alerts-header'>
            {columns.map((column) => (
              <div role='columnheader' key={column.key} aria-label={column.ariaLabel}>
                {column.label}
              </div>
            ))}
          </div>
          {loading ? this.renderSkeleton(columns) : this.renderContent()}
        </div>
      </div>
    )
  }

  render = () => (
    <div
      className={`react-autoql-alerts-table${this.state.isNarrow ? ' is-narrow' : ''}`}
      ref={(r) => (this.containerRef = r)}
    >
      {this.renderBody()}
    </div>
  )
}
