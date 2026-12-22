import React from 'react'
import PropTypes from 'prop-types'
import _isEqual from 'lodash.isequal'
import {
  authenticationDefault,
  fetchDataAlerts,
  getAllDataAlertsLabelsByProject,
  getAuthentication,
  getDataAlertsByLabel,
  getNotLabeledDataAlerts,
} from 'autoql-fe-utils'

import { Icon } from '../../Icon'
import { Tooltip } from '../../Tooltip'
import { ErrorBoundary } from '../../../containers/ErrorHOC'
import { withTheme } from '../../../theme'
import { authenticationType } from '../../../props/types'
import AlertsTable from './AlertsTable'
import AlertsToolbar from './AlertsToolbar'
import { alertMatchesSearch, getAlertGroups } from './alertHelpers'
import {
  getBrowseCacheEntry,
  getBrowseCacheKey,
  setBrowseCacheEntry,
  updateBrowseCacheAlert,
} from './browseAlertsCache'

import './AlertsTable.scss'
import './Alerts.scss'

const ALL = '__all__'
const UNLABELED = '__unlabeled__'
const URL_REGEX = /(https?:\/\/[^\s]+)/g

export const linkifyText = (text) =>
  String(text ?? '')
    .split(URL_REGEX)
    .map((part, i) =>
      i % 2 === 1 ? (
        <a key={i} href={part} target='_blank' rel='noopener noreferrer'>
          {part}
        </a>
      ) : (
        part
      ),
    )

// Shared (project) Alerts to subscribe to. One project at a time shows its label chips; with
// selectedProjectId null and more than one project, every project's Alerts load, grouped by project.
export class BrowseAlerts extends React.Component {
  static propTypes = {
    // The fallback token: used for a single project when getAuthenticationForProject isn't given
    authentication: authenticationType,
    // The user's projects, [{ id, name }]
    projects: PropTypes.arrayOf(
      PropTypes.shape({ id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]), name: PropTypes.string }),
    ),
    // null = all projects; an id = that project. Undefined = the authentication's own project.
    selectedProjectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    // (projectId) => authentication, or a promise of one
    getAuthenticationForProject: PropTypes.func,
    tooltipID: PropTypes.string,
    emptyMessage: PropTypes.node,
    onErrorCallback: PropTypes.func,
    onDataAlertStatusChange: PropTypes.func,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    projects: undefined,
    selectedProjectId: undefined,
    getAuthenticationForProject: undefined,
    tooltipID: 'react-autoql-browse-alerts-tooltip',
    emptyMessage: undefined,
    onErrorCallback: () => {},
    onDataAlertStatusChange: () => {},
  }

  state = this.getInitialState()

  getInitialState() {
    return {
      loading: true,
      hasError: false,
      alerts: [],
      auth: undefined, // the single project's token
      authByProject: {}, // all-projects mode: project id -> token
      labels: [],
      selectedLabel: ALL,
      labelAlerts: {}, // label id -> alerts, filled when a label is first opened
      labelLoading: false,
      labelError: false,
      search: '',
    }
  }

  componentDidMount = () => {
    this._isMounted = true
    this.load()
  }

  componentDidUpdate = (prevProps) => {
    const projectIds = (props) => (props.projects ?? []).map((p) => String(p.id))
    if (
      prevProps.selectedProjectId !== this.props.selectedProjectId ||
      !_isEqual(projectIds(prevProps), projectIds(this.props)) ||
      !_isEqual(getAuthentication(this.props.authentication), getAuthentication(prevProps.authentication))
    ) {
      this.setState(this.getInitialState(), this.load)
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
  }

  isAllProjects = () => this.props.selectedProjectId === null && (this.props.projects?.length ?? 0) > 1

  resolveAuthentication = async (projectId) => {
    const { getAuthenticationForProject, authentication } = this.props
    if (!getAuthenticationForProject || projectId === undefined || projectId === null) {
      return authentication
    }
    return getAuthenticationForProject(projectId)
  }

  // force: skip the cache and fetch again (the refresh button)
  load = ({ force = false } = {}) => {
    const request = (this.request = (this.request ?? 0) + 1)
    const isCurrent = () => this._isMounted && request === this.request
    return this.isAllProjects() ? this.loadAllProjects(isCurrent, force) : this.loadProject(isCurrent, force)
  }

  loadProject = async (isCurrent, force) => {
    const { selectedProjectId, projects } = this.props
    // One project and nothing chosen: that project
    const projectId = selectedProjectId ?? (projects?.length === 1 ? projects[0].id : undefined)

    let auth
    try {
      auth = await this.resolveAuthentication(projectId)
      if (!auth) {
        throw new Error('This project isn’t available to you.')
      }
    } catch (error) {
      console.error(error)
      if (isCurrent()) {
        this.setState({ loading: false, hasError: true })
      }
      return
    }
    if (!isCurrent()) {
      return
    }

    const key = getBrowseCacheKey(getAuthentication(auth), projectId)
    this.cacheKey = key
    let entry = force ? undefined : getBrowseCacheEntry(key)
    this.setState({ auth })

    if (entry?.alerts && entry?.labels) {
      this.setState({
        loading: false,
        hasError: false,
        alerts: entry.alerts,
        labels: entry.labels,
        labelAlerts: entry.labelAlerts ?? {},
      })
      return
    }

    const authParams = getAuthentication(auth)
    try {
      const [alertsResponse, labels] = await Promise.all([
        entry?.alerts ? null : fetchDataAlerts(authParams),
        // Labels only add grouping; if they fail the full list still works
        getAllDataAlertsLabelsByProject(authParams)
          .then((response) => response?.data?.data?.items ?? [])
          .catch((error) => {
            console.error(error)
            return []
          }),
      ])
      const alerts = entry?.alerts ?? alertsResponse?.data?.project_alerts ?? []
      entry = setBrowseCacheEntry(key, { alerts, labels, ...(force ? { labelAlerts: {} } : {}) })
      if (isCurrent()) {
        this.setState({ loading: false, hasError: false, alerts, labels, labelAlerts: entry.labelAlerts })
      }
    } catch (error) {
      console.error(error)
      if (isCurrent()) {
        this.setState({ loading: false, hasError: true })
      }
    }
  }

  // Each project with its own token, all at once; cached projects aren't fetched again.
  // A project that fails is reported and skipped.
  loadAllProjects = async (isCurrent, force) => {
    const results = await Promise.all(
      this.props.projects.map(async (project) => {
        try {
          // Tokens are cheap to resolve again: the host caches them
          const auth = await this.resolveAuthentication(project.id)
          if (!auth) {
            return { project, failed: true }
          }
          const key = getBrowseCacheKey(getAuthentication(auth), project.id)
          const cached = force ? undefined : getBrowseCacheEntry(key)
          if (cached?.alerts) {
            return { project, auth, alerts: cached.alerts }
          }
          const response = await fetchDataAlerts(getAuthentication(auth))
          const alerts = response?.data?.project_alerts ?? []
          // A forced reload also drops that project's labels, so they're fetched fresh when opened
          setBrowseCacheEntry(key, force ? { alerts, labels: undefined, labelAlerts: {} } : { alerts })
          return { project, auth, alerts }
        } catch (error) {
          console.error(error)
          return { project, failed: true }
        }
      }),
    )
    if (!isCurrent()) {
      return
    }

    const authByProject = {}
    const seen = new Set()
    const alerts = []
    results.forEach(({ project, auth, alerts: projectAlerts = [] }) => {
      if (auth) {
        authByProject[String(project.id)] = auth
      }
      projectAlerts.forEach((dataAlert) => {
        if (!seen.has(dataAlert.id)) {
          seen.add(dataAlert.id)
          alerts.push(dataAlert)
        }
      })
    })

    const failed = results.filter((result) => result.failed)
    const hasError = failed.length === results.length
    if (failed.length && !hasError) {
      this.props.onErrorCallback(
        new Error(`Alerts couldn’t be loaded for ${failed.map((result) => result.project.name).join(', ')}.`),
      )
    }
    this.setState({ loading: false, hasError, alerts, authByProject })
  }

  // Fetches what's on screen again: every project in All projects, or this project and its open label
  refresh = () => {
    const { selectedLabel } = this.state
    this.setState({ loading: true, labelAlerts: {} })
    return this.load({ force: true }).then(() => {
      if (!this.isAllProjects() && selectedLabel !== ALL) {
        this.loadLabel(selectedLabel)
      }
    })
  }

  loadLabel = (labelId) => {
    const cached = getBrowseCacheEntry(this.cacheKey)?.labelAlerts?.[labelId]
    if (cached) {
      this.setState((state) => ({ labelAlerts: { ...state.labelAlerts, [labelId]: cached } }))
      return
    }

    const auth = getAuthentication(this.state.auth)
    const key = this.cacheKey
    const request = this.request
    this.setState({ labelLoading: true, labelError: false })

    const fetchLabel =
      labelId === UNLABELED ? getNotLabeledDataAlerts(auth) : getDataAlertsByLabel({ ...auth, labelId })

    fetchLabel
      .then((response) => {
        const list = response?.data?.data?.project_alerts ?? []
        const entry = getBrowseCacheEntry(key)
        if (entry) {
          setBrowseCacheEntry(key, { labelAlerts: { ...entry.labelAlerts, [labelId]: list } })
        }
        if (!this._isMounted || request !== this.request) {
          return
        }
        this.setState((state) => ({ labelLoading: false, labelAlerts: { ...state.labelAlerts, [labelId]: list } }))
      })
      .catch((error) => {
        console.error(error)
        if (this._isMounted && request === this.request) {
          this.setState({ labelLoading: false, labelError: true })
        }
      })
  }

  selectLabel = (labelId) => {
    this.setState({ selectedLabel: labelId })
    if (labelId !== ALL && !this.state.labelAlerts[labelId]) {
      this.loadLabel(labelId)
    }
  }

  // Each row subscribes with its own project's token
  getAlertAuthentication = (dataAlert) =>
    this.isAllProjects() ? this.state.authByProject[String(dataAlert?.project?.id)] : this.state.auth

  // Subscribing changes the row's status; keep every copy in step, cached ones included
  onStatusChange = (dataAlert) => {
    const update = (list) => list?.map((a) => (a.id === dataAlert.id ? { ...a, status: dataAlert.status } : a))
    this.setState((state) => ({
      alerts: update(state.alerts),
      labelAlerts: Object.fromEntries(Object.entries(state.labelAlerts).map(([key, list]) => [key, update(list)])),
    }))
    updateBrowseCacheAlert({ id: dataAlert.id, status: dataAlert.status })
    this.props.onDataAlertStatusChange(dataAlert)
  }

  renderRefreshButton = () => (
    <button
      type='button'
      className='react-autoql-alerts-refresh-btn'
      aria-label='Refresh Alerts'
      data-tooltip-id={this.props.tooltipID}
      data-tooltip-content='Refresh Alerts'
      disabled={this.state.loading}
      onClick={this.refresh}
    >
      <Icon type='refresh' spinning={this.state.loading} />
    </button>
  )

  renderLabels = () => {
    const { labels, alerts, selectedLabel, loading } = this.state
    // Labels belong to one project, and are only worth showing when there are Alerts to sort
    if (this.isAllProjects() || loading || !labels.length || !alerts.length) {
      return null
    }
    const hasUnlabeled = alerts.some((dataAlert) => !dataAlert.label)

    const chips = [{ id: ALL, name: 'All' }, ...labels, hasUnlabeled && { id: UNLABELED, name: 'Unlabeled' }].filter(
      Boolean,
    )

    return (
      <div className='react-autoql-alerts-labels' role='group' aria-label='Labels'>
        {chips.map((label) => (
          <button
            key={label.id}
            type='button'
            className={`react-autoql-alerts-label-chip${selectedLabel === label.id ? ' is-selected' : ''}`}
            aria-pressed={selectedLabel === label.id}
            onClick={() => this.selectLabel(label.id)}
          >
            {label.name}
          </button>
        ))}
      </div>
    )
  }

  renderLabelDetails = () => {
    const label = this.state.labels.find((l) => l.id === this.state.selectedLabel)
    if (!label || (!label.description && !label.link)) {
      return null
    }

    return (
      <div className='react-autoql-alerts-label-details'>
        {!!label.description && <p>{linkifyText(label.description)}</p>}
        {!!label.link && (
          <a href={label.link} target='_blank' rel='noopener noreferrer'>
            <Icon type='info' />
            <span>More information</span>
          </a>
        )}
      </div>
    )
  }

  render = () => {
    const { loading, hasError, alerts, selectedLabel, labelAlerts, labelLoading, labelError, search } = this.state
    const isAllProjects = this.isAllProjects()
    const isLabel = !isAllProjects && selectedLabel !== ALL
    const listAlerts = isLabel ? labelAlerts[selectedLabel] ?? [] : alerts
    const isLoading = loading || (isLabel && labelLoading && !labelAlerts[selectedLabel])
    const visibleAlerts = listAlerts.filter((dataAlert) => alertMatchesSearch(dataAlert, search))
    const groups = isAllProjects ? getAlertGroups(visibleAlerts) : undefined

    let emptyMessage =
      this.props.emptyMessage ??
      (isAllProjects ? 'Your projects have no shared Alerts yet.' : 'This project has no shared Alerts yet.')
    if (hasError || (isLabel && labelError)) {
      emptyMessage = 'Alerts couldn’t be loaded.'
    } else if (search.trim()) {
      emptyMessage = 'No Alerts match.'
    } else if (isLabel) {
      emptyMessage = 'No Alerts have this label.'
    }

    return (
      <ErrorBoundary>
        <div className='react-autoql-alerts react-autoql-browse-alerts'>
          <AlertsToolbar search={search} onSearchChange={(value) => this.setState({ search: value })}>
            {this.renderRefreshButton()}
          </AlertsToolbar>
          {this.renderLabels()}
          {!isAllProjects && this.renderLabelDetails()}

          <AlertsTable
            alerts={visibleAlerts}
            groups={groups}
            loading={isLoading}
            authentication={this.state.auth ?? this.props.authentication}
            getAlertAuthentication={this.getAlertAuthentication}
            tooltipID={this.props.tooltipID}
            showActions={false}
            emptyMessage={emptyMessage}
            onStatusChange={this.onStatusChange}
            onErrorCallback={this.props.onErrorCallback}
          />

          <Tooltip tooltipId={this.props.tooltipID} delayShow={500} />
        </div>
      </ErrorBoundary>
    )
  }
}

export default withTheme(BrowseAlerts)
