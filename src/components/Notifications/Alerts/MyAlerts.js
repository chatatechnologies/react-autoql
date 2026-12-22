import React from 'react'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import _isEqual from 'lodash.isequal'
import { authenticationDefault, fetchDataAlerts, fetchSubscribedDataAlerts, getAuthentication } from 'autoql-fe-utils'

import { Tooltip } from '../../Tooltip'
import { ErrorBoundary } from '../../../containers/ErrorHOC'
import { withTheme } from '../../../theme'
import { authenticationType } from '../../../props/types'
import AlertsTable from './AlertsTable'
import AlertsToolbar from './AlertsToolbar'
import AlertModals from './AlertModals'
import {
  alertHasError,
  alertMatchesSearch,
  alertBelongsToProject,
  getAlertGroupKey,
  getAlertGroups,
  getAlertToggle,
  isCustomAlert,
} from './alertHelpers'

import './AlertsTable.scss'
import './Alerts.scss'

const ALL = '__all__'

const STATUS_OPTIONS = [
  { value: ALL, label: 'Any status' },
  { value: 'on', label: 'On' },
  { value: 'paused', label: 'Paused' },
  { value: 'error', label: 'Error' },
]

const matchesStatus = (dataAlert, status) => {
  if (status === ALL) {
    return true
  }
  if (status === 'error') {
    return alertHasError(dataAlert.status)
  }
  const { checked } = getAlertToggle(dataAlert)
  return status === 'on' ? checked : !checked && !alertHasError(dataAlert.status)
}

const mergeById = (...lists) => {
  const byId = new Map()
  lists.forEach((list) => (list ?? []).forEach((a) => !byId.has(a.id) && byId.set(a.id, a)))
  return [...byId.values()]
}

// Every alert the user has: their custom alerts (paused ones included) and the project
// alerts they subscribe to, across projects.
export class MyAlerts extends React.Component {
  COMPONENT_KEY = uuid()

  static propTypes = {
    authentication: authenticationType,
    // The user's projects, [{ id, name }]. Lets the project picker offer every project, not only
    // those that already have alerts. Without it the picker lists the projects found in the alerts.
    projects: PropTypes.arrayOf(
      PropTypes.shape({ id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]), name: PropTypes.string }),
    ),
    // Which project to show, chosen by the host (null = all projects). Leave it undefined to let
    // MyAlerts show its own project picker instead.
    selectedProjectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    // (projectId) => authentication, or a promise of one. Editors use the alert's own project.
    getAuthenticationForProject: PropTypes.func,
    // Change it to refetch (e.g. after an alert is created elsewhere)
    refreshKey: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    tooltipID: PropTypes.string,
    emptyMessage: PropTypes.node,
    onErrorCallback: PropTypes.func,
    onSuccessAlert: PropTypes.func,
    onDataAlertStatusChange: PropTypes.func,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    getAuthenticationForProject: undefined,
    projects: undefined,
    selectedProjectId: undefined,
    refreshKey: undefined,
    tooltipID: 'react-autoql-my-alerts-tooltip',
    emptyMessage: 'You don’t have any Alerts yet.',
    onErrorCallback: () => {},
    onSuccessAlert: () => {},
    onDataAlertStatusChange: () => {},
  }

  state = {
    loading: true,
    hasError: false,
    customAlerts: [],
    projectAlerts: [],
    search: '',
    filters: { project: ALL, status: ALL },
  }

  componentDidMount = () => {
    this._isMounted = true
    this.getAlerts()
  }

  componentDidUpdate = (prevProps) => {
    if (
      prevProps.refreshKey !== this.props.refreshKey ||
      !_isEqual(getAuthentication(this.props.authentication), getAuthentication(prevProps.authentication))
    ) {
      this.getAlerts()
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
  }

  getAlerts = () => {
    const auth = getAuthentication(this.props.authentication)
    const request = (this.request = (this.request ?? 0) + 1)

    // The unfiltered list has paused custom alerts; the subscribed list has the project alerts the user follows
    return Promise.all([fetchDataAlerts(auth), fetchSubscribedDataAlerts(auth)])
      .then(([all, subscribed]) => {
        if (!this._isMounted || request !== this.request) {
          return
        }
        this.setState({
          loading: false,
          hasError: false,
          // Both lists carry custom alerts: the unfiltered one adds paused ones, the subscribed one
          // spans the user's projects. Take both; the unfiltered copy wins on a repeat.
          customAlerts: mergeById(all?.data?.custom_alerts, subscribed?.data?.custom_alerts),
          projectAlerts: subscribed?.data?.project_alerts ?? [],
        })
      })
      .catch((error) => {
        console.error(error)
        if (!this._isMounted || request !== this.request) {
          return
        }
        this.setState({ loading: false, hasError: true })
      })
  }

  refresh = () => this.getAlerts()

  getAllAlerts = () => {
    const seen = new Set()
    return [...this.state.customAlerts, ...this.state.projectAlerts].filter((dataAlert) => {
      const key = `${dataAlert.type}-${dataAlert.id}`
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
  }

  getVisibleAlerts = (alerts) => {
    const { search, filters } = this.state
    return alerts.filter(
      (dataAlert) =>
        alertMatchesSearch(dataAlert, search) &&
        this.matchesProject(dataAlert) &&
        matchesStatus(dataAlert, filters.status),
    )
  }

  // Keep the row's new status locally so the status filter stays honest without a refetch
  onStatusChange = (dataAlert) => {
    const listKey = isCustomAlert(dataAlert) ? 'customAlerts' : 'projectAlerts'
    this.setState((state) => ({
      [listKey]: state[listKey].map((a) => (a.id === dataAlert.id ? { ...a, status: dataAlert.status } : a)),
    }))
    this.props.onDataAlertStatusChange(dataAlert)
  }

  onDelete = (dataAlertId) => {
    this.setState((state) => ({ customAlerts: state.customAlerts.filter((a) => a.id !== dataAlertId) }))
  }

  // With one project, a heading naming it adds nothing, so the list stays flat. It groups as soon
  // as there is more than one project to tell apart: the user's projects, or the alerts' own
  // projects (composite Alerts count as one) when the host doesn't pass the project list.
  isProjectControlled = () => this.props.selectedProjectId !== undefined

  matchesProject = (dataAlert) => {
    const projectId = this.isProjectControlled() ? this.props.selectedProjectId : this.state.filters.project
    if (projectId === null || projectId === ALL) {
      return true
    }
    return this.isProjectControlled()
      ? alertBelongsToProject(dataAlert, projectId)
      : getAlertGroupKey(dataAlert) === projectId
  }

  shouldGroup = (alerts) => {
    // One project chosen: its Alerts are a plain list (composites built on it get their own heading)
    if (this.isProjectControlled() && this.props.selectedProjectId !== null) {
      return getAlertGroups(alerts.filter(this.matchesProject)).length > 1
    }
    if ((this.props.projects?.length ?? 0) > 1) {
      return true
    }
    return getAlertGroups(alerts).length > 1
  }

  getProjectOptions = (alerts) => {
    const groups = getAlertGroups(alerts)
    const projects = this.props.projects
      ? this.props.projects.map((project) => ({ value: String(project.id), label: project.name || String(project.id) }))
      : groups.filter((group) => !group.isComposite).map((group) => ({ value: group.key, label: group.label }))
    const composite = groups.find((group) => group.isComposite)
    return [
      { value: ALL, label: 'All projects' },
      ...projects.sort((a, b) => a.label.localeCompare(b.label)),
      ...(composite ? [{ value: composite.key, label: composite.label }] : []),
    ]
  }

  onFilterChange = (key, value) => this.setState((state) => ({ filters: { ...state.filters, [key]: value } }))

  render = () => {
    const { loading, hasError, search, filters } = this.state
    const alerts = this.getAllAlerts()
    const visibleAlerts = this.getVisibleAlerts(alerts)
    const isFiltered = !!search.trim() || Object.values(filters).some((value) => value !== ALL)

    return (
      <ErrorBoundary>
        <div className='react-autoql-alerts react-autoql-my-alerts'>
          <AlertsToolbar
            search={search}
            onSearchChange={(value) => this.setState({ search: value })}
            onFilterChange={this.onFilterChange}
            filters={[
              !this.isProjectControlled() && {
                key: 'project',
                ariaLabel: 'Project',
                value: filters.project,
                options: this.getProjectOptions(alerts),
              },
              { key: 'status', ariaLabel: 'Status', value: filters.status, options: STATUS_OPTIONS },
            ]}
          />

          <AlertsTable
            alerts={visibleAlerts}
            groups={this.shouldGroup(alerts) ? getAlertGroups(visibleAlerts) : undefined}
            loading={loading}
            authentication={this.props.authentication}
            tooltipID={this.props.tooltipID}
            canCreateCustomFiltered
            emptyMessage={
              hasError ? 'Alerts couldn’t be loaded.' : isFiltered ? 'No Alerts match.' : this.props.emptyMessage
            }
            onEdit={(dataAlert, target, step, options) => this.modalsRef?.openEditor(dataAlert, target, step, options)}
            onCreateCustomFiltered={(dataAlert) => this.modalsRef?.openCustomFiltered(dataAlert)}
            onDelete={(dataAlert) => this.modalsRef?.openDelete(dataAlert)}
            onStatusChange={this.onStatusChange}
            onInitialize={this.refresh}
            onErrorCallback={this.props.onErrorCallback}
          />

          <AlertModals
            ref={(r) => (this.modalsRef = r)}
            authentication={this.props.authentication}
            getAuthenticationForProject={this.props.getAuthenticationForProject}
            customAlerts={this.state.customAlerts}
            tooltipID={this.props.tooltipID}
            onChange={this.refresh}
            onDelete={this.onDelete}
            onErrorCallback={this.props.onErrorCallback}
            onSuccessAlert={this.props.onSuccessAlert}
          />

          <Tooltip tooltipId={this.props.tooltipID} delayShow={500} />
        </div>
      </ErrorBoundary>
    )
  }
}

export default withTheme(MyAlerts)
