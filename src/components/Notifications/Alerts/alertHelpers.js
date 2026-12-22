import {
  CONTINUOUS_TYPE,
  CUSTOM_TYPE,
  DATA_ALERT_ENABLED_STATUSES,
  DEFAULT_EVALUATION_FREQUENCY,
  PERIODIC_TYPE,
  RESET_PERIOD_OPTIONS,
  SCHEDULED_TYPE,
  SCHEDULE_FREQUENCY_OPTIONS,
  formatNextScheduleDate,
  formatResetDate,
  resetDateIsFuture,
} from 'autoql-fe-utils'

import {
  COMPOSITE_PROJECT_ID,
  isChainedCompositeAlert,
  isCompositeAlert,
} from '../CompositeAlerts/CombinedAlertModal/combinedAlertHelpers'

export { isCompositeAlert }

// Shared row logic for the Alerts components (MyAlerts, BrowseAlerts, AlertsTable).
// Behaviour matches DataAlertRow / DataAlertListItem; only the presentation is new.

// Same set DataAlertRow treats as errors.
const ERROR_STATUSES = ['GENERAL_ERROR', 'EVALUATION_ERROR', 'UNRECOVERABLE']

export const isCustomAlert = (dataAlert) => dataAlert?.type === CUSTOM_TYPE
export const isAlertEnabled = (status) => DATA_ALERT_ENABLED_STATUSES.includes(status)
export const alertHasError = (status) => ERROR_STATUSES.includes(status)

export const getAlertProjectName = (dataAlert) =>
  isCompositeAlert(dataAlert) ? 'Composite' : dataAlert?.project?.name ?? ''

// The project whose token opens this alert's editor. A composite (custom filtered) alert
// lives under the 'composite' project, so its first term's project is used, as the
// webapp's My Alerts page did.
export const getAlertEditProjectId = (dataAlert) =>
  isCompositeAlert(dataAlert) && dataAlert?.project?.id === COMPOSITE_PROJECT_ID
    ? dataAlert?.expression?.[0]?.project_id
    : dataAlert?.project?.id

export const getAlertFrequencyText = (dataAlert) => {
  const frequencyType = dataAlert?.notification_type
  if (frequencyType === SCHEDULED_TYPE) {
    const schedules = dataAlert?.schedules
    if (schedules?.length === 7) {
      return SCHEDULE_FREQUENCY_OPTIONS.DAY?.displayText
    }
    return SCHEDULE_FREQUENCY_OPTIONS[schedules?.[0]?.notification_period]?.displayText ?? '-'
  }
  if (frequencyType === CONTINUOUS_TYPE || frequencyType === PERIODIC_TYPE) {
    if (!dataAlert.reset_period) {
      return RESET_PERIOD_OPTIONS.NONE.displayText
    }
    return RESET_PERIOD_OPTIONS[dataAlert.reset_period]?.displayText ?? '-'
  }
  return '-'
}

export const getAlertNextCheckText = (dataAlert, status = dataAlert?.status) => {
  if (!dataAlert || alertHasError(status)) {
    return '-'
  }
  if (dataAlert.notification_type === SCHEDULED_TYPE) {
    return formatNextScheduleDate(dataAlert.schedules, true) ?? '-'
  }
  if (!dataAlert.reset_date || !resetDateIsFuture(dataAlert)) {
    return `< ${dataAlert.evaluation_frequency ?? DEFAULT_EVALUATION_FREQUENCY}m`
  }
  return formatResetDate(dataAlert, true)
}

// What the alert is doing right now. `canRestart` marks states the user can restart
// (initializeAlert); only custom alerts can be restarted.
export const getAlertState = (dataAlert, status = dataAlert?.status) => {
  const canRestart = isCustomAlert(dataAlert)

  if (alertHasError(status)) {
    return {
      key: 'error',
      label: 'Error',
      icon: 'warning-triangle',
      canRestart,
      tooltip: canRestart
        ? 'There was a problem with this Data Alert. Try restarting it. If the problem persists, please contact your system administrator.'
        : 'There was a problem with this Data Alert. For more information, please contact your system administrator.',
    }
  }

  if (dataAlert?.reset_date && resetDateIsFuture(dataAlert)) {
    return {
      key: 'triggered',
      label: 'Triggered',
      icon: 'lightning',
      canRestart,
      tooltip: `This Alert has been triggered for this cycle. You will not receive notifications until the start of the next cycle, ${formatResetDate(
        dataAlert,
      )}. You can change this in the Alert's settings.`,
      restartTooltip: 'Restart Alert cycle (this lets the Alert trigger again in the current frequency cycle)',
    }
  }

  if (status === 'ACTIVE' && dataAlert?.notification_type === SCHEDULED_TYPE) {
    const next = formatNextScheduleDate(dataAlert.schedules)
    return {
      key: 'scheduled',
      label: 'Scheduled',
      icon: 'calendar',
      canRestart: false,
      tooltip: next
        ? `This Alert runs on a schedule - a notification is scheduled for ${next}. If your data hasn't changed by then, you will not receive a notification.`
        : 'This Alert runs on a schedule',
    }
  }

  if (isAlertEnabled(status)) {
    return {
      key: 'live',
      label: 'Live',
      icon: 'live',
      canRestart: false,
      tooltip: 'This Alert is live - Whenever the conditions are met, you will be notified.',
    }
  }

  return {
    key: 'ready',
    label: 'Ready',
    icon: 'check',
    canRestart: false,
    tooltip: 'This Alert is ready to go live - you will start receiving notifications once you turn it on.',
  }
}

// Which editor opens for an alert. Only custom alerts can be edited here; a combined alert
// (two alerts joined) needs the combined editor, and a composite one the custom filtered editor.
export const getAlertEditTarget = (dataAlert) => {
  if (!isCustomAlert(dataAlert)) {
    return null
  }
  if (isChainedCompositeAlert(dataAlert)) {
    return 'combined'
  }
  if (isCompositeAlert(dataAlert)) {
    return 'customFiltered'
  }
  return 'edit'
}

export const alertMatchesSearch = (dataAlert, query) => {
  const q = query?.trim().toLowerCase()
  if (!q) {
    return true
  }
  return [dataAlert?.title, dataAlert?.description, getAlertProjectName(dataAlert)].some(
    (text) => typeof text === 'string' && text.toLowerCase().includes(q),
  )
}

// The on/off control for a row. Custom alerts are switched on and off; project alerts are
// subscribed to (updateDataAlertStatus routes PROJECT to subscribe/unsubscribe).
// An UNRECOVERABLE alert can't be switched, and an IDLE combined alert follows its base alert.
export const getAlertToggle = (dataAlert, status = dataAlert?.status) => {
  const isIdleComposite = status === 'IDLE' && String(dataAlert?.evaluation_mode ?? '').toUpperCase() === 'COMPOSITE'
  const checked = isAlertEnabled(status) || isIdleComposite
  const isProject = !isCustomAlert(dataAlert)

  let tooltip
  if (isIdleComposite) {
    tooltip = 'To turn this Alert off, turn off its base Alert.'
  } else if (status === 'UNRECOVERABLE') {
    tooltip = 'This Alert can’t be turned on until its error is fixed.'
  }

  return {
    checked,
    disabled: status === 'UNRECOVERABLE' || isIdleComposite,
    label: isProject ? (checked ? 'Subscribed' : 'Subscribe') : checked ? 'On' : 'Paused',
    ariaLabel: isProject ? 'Subscribed' : 'Alert on',
    tooltip,
  }
}

// The project an alert is grouped and filtered under: its project id, or 'composite' for
// combined / custom filtered alerts.
export const getAlertGroupKey = (dataAlert) =>
  isCompositeAlert(dataAlert) && dataAlert?.project?.id === COMPOSITE_PROJECT_ID
    ? COMPOSITE_PROJECT_ID
    : String(dataAlert?.project?.id ?? dataAlert?.project?.name ?? '')

// Groups alerts under their project, as the old My Alerts page did: projects by name, then
// combined / custom filtered alerts (which live under the 'composite' project) last.
// Alerts keep their order within a group.
export const getAlertGroups = (alerts = []) => {
  const groups = new Map()
  alerts.forEach((dataAlert) => {
    const key = getAlertGroupKey(dataAlert)
    const isComposite = key === COMPOSITE_PROJECT_ID
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label: isComposite ? 'Composite Alerts' : dataAlert?.project?.name || 'Other',
        isComposite,
        alerts: [],
      })
    }
    groups.get(key).alerts.push(dataAlert)
  })

  return [...groups.values()].sort((a, b) => {
    if (a.isComposite !== b.isComposite) {
      return a.isComposite ? 1 : -1
    }
    return a.label.localeCompare(b.label)
  })
}

// Whether an Alert belongs to a project: its own project, or for a composite Alert, any project
// one of its parts queries (so narrowing to a project still shows the composites built on it).
export const alertBelongsToProject = (dataAlert, projectId) => {
  const id = String(projectId)
  if (getAlertGroupKey(dataAlert) === id) {
    return true
  }
  return (
    getAlertGroupKey(dataAlert) === COMPOSITE_PROJECT_ID &&
    (dataAlert?.expression ?? []).some(
      (term) => term?.project_id !== undefined && term?.project_id !== null && String(term.project_id) === id,
    )
  )
}
