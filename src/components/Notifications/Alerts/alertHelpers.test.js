import {
  alertHasError,
  alertMatchesSearch,
  getAlertEditProjectId,
  getAlertEditTarget,
  getAlertFrequencyText,
  getAlertGroups,
  getAlertNextCheckText,
  getAlertProjectName,
  getAlertState,
  getAlertToggle,
  isAlertEnabled,
} from './alertHelpers'

const FUTURE = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
const PAST = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()

// Shape taken from a real /data-alerts response.
const customAlert = (overrides = {}) => ({
  id: 'a1',
  title: 'Sales drop',
  message: 'Sales fell below target',
  description: null,
  type: 'CUSTOM',
  status: 'ACTIVE',
  notification_type: 'CONTINUOUS',
  evaluation_frequency: 5,
  evaluation_mode: 'SINGLE_PROJECT',
  reset_period: 'DAY',
  reset_date: null,
  time_zone: 'America/Edmonton',
  project: { id: 'retail-sales-llm', name: 'Retail Sales LLM' },
  expression: [],
  schedules: [],
  ...overrides,
})

describe('status helpers', () => {
  test('enabled statuses', () => {
    expect(['ACTIVE', 'RETRY', 'WAITING'].every(isAlertEnabled)).toBe(true)
    expect(isAlertEnabled('INACTIVE')).toBe(false)
  })

  test('error statuses', () => {
    expect(['GENERAL_ERROR', 'EVALUATION_ERROR', 'UNRECOVERABLE'].every(alertHasError)).toBe(true)
    expect(alertHasError('ACTIVE')).toBe(false)
    expect(alertHasError('INACTIVE')).toBe(false)
  })
})

describe('getAlertFrequencyText', () => {
  test('continuous with a reset period', () => {
    expect(getAlertFrequencyText(customAlert())).toBe('At most once a day')
  })

  test('continuous with no reset period', () => {
    expect(getAlertFrequencyText(customAlert({ reset_period: null }))).toBe('Continuous')
  })

  test('scheduled every day of the week reads as daily', () => {
    const schedules = Array.from({ length: 7 }, () => ({ notification_period: 'WEEK' }))
    expect(getAlertFrequencyText(customAlert({ notification_type: 'SCHEDULED', schedules }))).toBe('Scheduled daily')
  })

  test('scheduled monthly', () => {
    const alert = customAlert({ notification_type: 'SCHEDULED', schedules: [{ notification_period: 'MONTH' }] })
    expect(getAlertFrequencyText(alert)).toBe('Scheduled for the 1st of every month')
  })

  test('unknown type', () => {
    expect(getAlertFrequencyText(customAlert({ notification_type: undefined }))).toBe('-')
  })
})

describe('getAlertNextCheckText', () => {
  test('errored alerts have no next check', () => {
    expect(getAlertNextCheckText(customAlert({ status: 'UNRECOVERABLE' }))).toBe('-')
  })

  test('not triggered: checks every evaluation_frequency minutes', () => {
    expect(getAlertNextCheckText(customAlert({ evaluation_frequency: 10 }))).toBe('< 10m')
    expect(getAlertNextCheckText(customAlert({ reset_date: PAST }))).toBe('< 5m')
  })

  test('falls back to the default frequency', () => {
    expect(getAlertNextCheckText(customAlert({ evaluation_frequency: undefined }))).toBe('< 5m')
  })

  test('triggered: next check is the reset date', () => {
    const text = getAlertNextCheckText(customAlert({ reset_date: FUTURE }))
    expect(text).not.toBe('-')
    expect(text.startsWith('<')).toBe(false)
  })

  test('status override wins over the alert status', () => {
    expect(getAlertNextCheckText(customAlert(), 'GENERAL_ERROR')).toBe('-')
  })
})

describe('getAlertState', () => {
  test('error, restartable only for custom alerts', () => {
    expect(getAlertState(customAlert({ status: 'EVALUATION_ERROR' }))).toMatchObject({
      key: 'error',
      label: 'Error',
      canRestart: true,
    })
    expect(getAlertState(customAlert({ status: 'EVALUATION_ERROR', type: 'PROJECT' }))).toMatchObject({
      key: 'error',
      canRestart: false,
    })
  })

  test('triggered when the reset date is in the future', () => {
    const state = getAlertState(customAlert({ reset_date: FUTURE }))
    expect(state).toMatchObject({ key: 'triggered', label: 'Triggered', canRestart: true })
    expect(state.tooltip).toMatch(/next cycle/)
  })

  test('scheduled', () => {
    const alert = customAlert({ notification_type: 'SCHEDULED', schedules: [{ notification_period: 'DAY' }] })
    expect(getAlertState(alert)).toMatchObject({ key: 'scheduled', label: 'Scheduled', canRestart: false })
  })

  test('live for enabled statuses', () => {
    expect(getAlertState(customAlert({ status: 'WAITING' }))).toMatchObject({ key: 'live', label: 'Live' })
  })

  test('ready when paused', () => {
    expect(getAlertState(customAlert({ status: 'INACTIVE' }))).toMatchObject({ key: 'ready', label: 'Ready' })
  })
})

describe('getAlertEditTarget', () => {
  test('project alerts are not editable', () => {
    expect(getAlertEditTarget(customAlert({ type: 'PROJECT' }))).toBeNull()
  })

  test('plain custom alert', () => {
    expect(getAlertEditTarget(customAlert())).toBe('edit')
  })

  test('custom filtered (composite) alert', () => {
    const alert = customAlert({
      project: { id: 'composite' },
      expression: [{ term_type: 'QUERY', project_id: 'retail-sales-llm' }],
    })
    expect(getAlertEditTarget(alert)).toBe('customFiltered')
  })

  test('combined alert', () => {
    const alert = customAlert({
      evaluation_mode: 'COMPOSITE',
      project: { id: 'composite' },
      expression: [{ term_type: 'DATA_ALERT' }, { term_type: 'data_alert' }],
    })
    expect(getAlertEditTarget(alert)).toBe('combined')
  })
})

describe('project helpers', () => {
  test('project name', () => {
    expect(getAlertProjectName(customAlert())).toBe('Retail Sales LLM')
    expect(getAlertProjectName(customAlert({ project: { id: 'composite' } }))).toBe('Composite')
    expect(getAlertProjectName({})).toBe('')
  })

  test('edit project id comes from the first term for composite alerts', () => {
    expect(getAlertEditProjectId(customAlert())).toBe('retail-sales-llm')
    const composite = customAlert({ project: { id: 'composite' }, expression: [{ project_id: 'retail-sales-hybrid' }] })
    expect(getAlertEditProjectId(composite)).toBe('retail-sales-hybrid')
  })
})

describe('alertMatchesSearch', () => {
  test('empty query matches everything', () => {
    expect(alertMatchesSearch(customAlert(), '')).toBe(true)
    expect(alertMatchesSearch(customAlert(), '   ')).toBe(true)
  })

  test('matches title, description and project, case-insensitive, not the hidden notification message', () => {
    expect(alertMatchesSearch(customAlert(), 'SALES DROP')).toBe(true)
    expect(alertMatchesSearch(customAlert(), 'below target')).toBe(false)
    expect(alertMatchesSearch(customAlert({ description: 'weekly check' }), 'weekly')).toBe(true)
    expect(alertMatchesSearch(customAlert(), 'retail sales llm')).toBe(true)
    expect(alertMatchesSearch(customAlert(), 'inventory')).toBe(false)
  })

  test('handles empty message and null description', () => {
    expect(alertMatchesSearch(customAlert({ message: '', description: null }), 'x')).toBe(false)
  })
})

describe('getAlertToggle', () => {
  test('custom alert on and paused', () => {
    expect(getAlertToggle(customAlert())).toMatchObject({ checked: true, disabled: false, label: 'On' })
    expect(getAlertToggle(customAlert({ status: 'INACTIVE' }))).toMatchObject({ checked: false, label: 'Paused' })
  })

  test('project alert reads as a subscription', () => {
    expect(getAlertToggle(customAlert({ type: 'PROJECT' }))).toMatchObject({ checked: true, label: 'Subscribed' })
    expect(getAlertToggle(customAlert({ type: 'PROJECT', status: 'INACTIVE' }))).toMatchObject({
      checked: false,
      label: 'Subscribe',
    })
  })

  test('unrecoverable alerts are locked off', () => {
    const toggle = getAlertToggle(customAlert({ status: 'UNRECOVERABLE' }))
    expect(toggle).toMatchObject({ checked: false, disabled: true })
    expect(toggle.tooltip).toBeTruthy()
  })

  test('idle combined alerts show on and are locked', () => {
    const toggle = getAlertToggle(customAlert({ status: 'IDLE', evaluation_mode: 'COMPOSITE' }))
    expect(toggle).toMatchObject({ checked: true, disabled: true })
    expect(toggle.tooltip).toMatch(/base Alert/)
  })
})

describe('getAlertGroups', () => {
  const llm = { id: 'llm', name: 'Retail LLM' }
  const hybrid = { id: 'hybrid', name: 'Retail Hybrid' }

  test('groups by project, sorted by name, composite last, order kept within a group', () => {
    const alerts = [
      customAlert({ id: '1', project: llm }),
      customAlert({ id: '2', project: { id: 'composite' } }),
      customAlert({ id: '3', project: hybrid }),
      customAlert({ id: '4', project: llm }),
    ]
    const groups = getAlertGroups(alerts)
    expect(groups.map((g) => g.label)).toEqual(['Retail Hybrid', 'Retail LLM', 'Composite Alerts'])
    expect(groups[1].alerts.map((a) => a.id)).toEqual(['1', '4'])
    expect(groups[2].alerts.map((a) => a.id)).toEqual(['2'])
  })

  test('two projects with the same name stay apart', () => {
    const groups = getAlertGroups([
      customAlert({ id: '1', project: { id: 'a', name: 'Sales' } }),
      customAlert({ id: '2', project: { id: 'b', name: 'Sales' } }),
    ])
    expect(groups).toHaveLength(2)
  })

  test('no alerts, no groups', () => {
    expect(getAlertGroups([])).toEqual([])
  })
})
