import {
  buildCombinedAlert,
  getAlertQueryText,
  getIntersectionPreview,
  getSuggestedJoinColumnPairs,
  isChainedCompositeAlert,
  isCompositeAlert,
  parseCombinedAlert,
} from '../combinedAlertHelpers'

const col = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const response = (columns, rows) => ({ data: { data: { columns, rows } } })

const cashDrag = response(
  [col('household_name', 'Household'), col('advisor_name', 'Advisor'), col('cash_pct', 'Cash %', 'PERCENT')],
  [
    ['Bennett Trust', 'J. Lee', 14.2],
    ['Chen Household', 'M. Ortiz', 11.8],
    ['Garcia Household', 'S. Brooks', 22.5],
    ['Hughes Trust', 'J. Lee', 12.1],
  ],
)

const dormant = response(
  [
    col('household_name', 'Household'),
    col('advisor_name', 'Advisor'),
    col('days', 'Days since last trade', 'QUANTITY'),
  ],
  [
    ['Alvarez Family', 'M. Ortiz', 104],
    ['Bennett Trust', 'J. Lee', 131],
    ['Garcia Household', 'S. Brooks', 122],
    ['Ibarra Family', 'M. Ortiz', 93],
    ['Jensen Household', 'J. Lee', 160],
  ],
)

const rmds = response(
  [col('client_name', 'Client'), col('household_name', 'Household'), col('rmd', 'Estimated RMD', 'DOLLAR_AMT')],
  [
    ['Ruth Hughes', 'Hughes Trust', 41200],
    ['Daniel Ibarra', 'Ibarra Family', 18900],
  ],
)

const fees = response([col('fees', 'Fees', 'DOLLAR_AMT')], [[1000]])

const term = (term_type, term_value, extra = {}) => ({ id: `t-${term_value}`, term_type, term_value, ...extra })

describe('isChainedCompositeAlert', () => {
  it('is true for a composite whose terms are all alerts', () => {
    const alert = { evaluation_mode: 'COMPOSITE', expression: [term('DATA_ALERT', 'a'), term('DATA_ALERT', 'b')] }
    expect(isChainedCompositeAlert(alert)).toBe(true)
  })

  it('is false for a custom filtered alert (alert + value)', () => {
    const alert = { evaluation_mode: 'COMPOSITE', expression: [term('DATA_ALERT', 'a'), term('DATA', 'Bennett Trust')] }
    expect(isCompositeAlert(alert)).toBe(true)
    expect(isChainedCompositeAlert(alert)).toBe(false)
  })

  it('is false for an ordinary alert', () => {
    expect(isChainedCompositeAlert({ evaluation_mode: 'SINGLE_PROJECT', expression: [term('QUERY', 'q')] })).toBe(false)
  })

  it('recognises a composite by its project when evaluation_mode is missing', () => {
    const alert = { project: { id: 'composite' }, expression: [term('data_alert', 'a'), term('DATA_ALERT', 'b')] }
    expect(isChainedCompositeAlert(alert)).toBe(true)
  })
})

describe('getSuggestedJoinColumnPairs', () => {
  it('suggests the shared ID-like column first', () => {
    const pairs = getSuggestedJoinColumnPairs(cashDrag, dormant)
    expect(pairs[0].key).toBe('household_name|household_name')
    expect(pairs[0].label).toBe('Household')
    expect(pairs[0].isUnique).toBe(true)
    expect(pairs[0].hasOverlap).toBe(true)
  })

  it('offers a repeating column, flagged as not unique', () => {
    const advisor = getSuggestedJoinColumnPairs(cashDrag, dormant).find(
      (pair) => pair.key === 'advisor_name|advisor_name',
    )
    expect(advisor).toBeDefined()
    expect(advisor.isUnique).toBe(false)
  })

  it('leaves out pairs that plainly hold different things', () => {
    const keys = getSuggestedJoinColumnPairs(cashDrag, dormant).map((pair) => pair.key)
    expect(keys).not.toContain('household_name|advisor_name')
    expect(keys).not.toContain('advisor_name|household_name')
  })

  it('finds the shared column even when it is not the first one', () => {
    const pairs = getSuggestedJoinColumnPairs(rmds, cashDrag)
    expect(pairs.map((pair) => pair.key)).toEqual(['household_name|household_name'])
  })

  it('keeps a saved pair even when it would otherwise be left out', () => {
    const keys = getSuggestedJoinColumnPairs(cashDrag, dormant, { keepKey: 'household_name|advisor_name' }).map(
      (pair) => pair.key,
    )
    expect(keys).toContain('household_name|advisor_name')
    expect(keys[0]).toBe('household_name|household_name')
  })

  it('returns nothing when one alert has no text columns', () => {
    expect(getSuggestedJoinColumnPairs(fees, cashDrag)).toEqual([])
  })

  it('handles missing responses', () => {
    expect(getSuggestedJoinColumnPairs(undefined, cashDrag)).toEqual([])
  })
})

describe('getIntersectionPreview', () => {
  const pairs = getSuggestedJoinColumnPairs(cashDrag, dormant)
  const household = pairs.find((pair) => pair.key === 'household_name|household_name')
  const advisor = pairs.find((pair) => pair.key === 'advisor_name|advisor_name')

  it("keeps the first alert's rows that are in the second", () => {
    const preview = getIntersectionPreview(cashDrag, dormant, household)
    expect(preview.rows.map((row) => row[0])).toEqual(['Bennett Trust', 'Garcia Household'])
    expect(preview.matchCount).toBe(2)
    expect(preview.rowCountA).toBe(4)
    expect(preview.rowCountB).toBe(5)
    expect(preview.columns).toBe(cashDrag.data.data.columns)
  })

  it('counts distinct matches when the column repeats', () => {
    const preview = getIntersectionPreview(cashDrag, dormant, advisor)
    expect(preview.rows).toHaveLength(4)
    expect(preview.matchCount).toBe(3)
  })

  it('never matches empty values', () => {
    const withBlank = response(cashDrag.data.data.columns, [
      [null, 'J. Lee', 1],
      ['', 'J. Lee', 2],
    ])
    const blankB = response(dormant.data.data.columns, [
      [null, 'J. Lee', 1],
      ['', 'J. Lee', 2],
    ])
    expect(getIntersectionPreview(withBlank, blankB, household).rows).toEqual([])
  })

  it('returns no rows without a pair', () => {
    expect(getIntersectionPreview(cashDrag, dormant, undefined).rows).toEqual([])
  })
})

describe('buildCombinedAlert', () => {
  const firstAlert = { id: 'alert-a', title: 'High cash drag', project: { id: 'project-1' } }
  const secondAlert = { id: 'alert-b', title: 'Dormant accounts', projects: [{ id: 'project-2' }] }
  const pair = getSuggestedJoinColumnPairs(cashDrag, dormant)[0]

  it('builds the composite the service expects', () => {
    const dataAlert = buildCombinedAlert({
      firstAlert,
      secondAlert,
      pair,
      title: '  Cash + dormant  ',
      message: 'Call them',
    })

    expect(dataAlert).toMatchObject({
      title: 'Cash + dormant',
      message: 'Call them',
      notification_type: 'EVENT',
      evaluation_mode: 'COMPOSITE',
      reset_period: null,
      projects: [],
    })
    expect(dataAlert.id).toBeUndefined()
    expect(dataAlert.expression).toHaveLength(2)
    expect(dataAlert.expression[0]).toMatchObject({
      term_type: 'DATA_ALERT',
      condition: 'INTERSECTS',
      term_value: 'alert-a',
      project_id: 'project-1',
      join_columns: ['household_name'],
    })
    expect(dataAlert.expression[1]).toMatchObject({
      term_type: 'DATA_ALERT',
      condition: 'TERMINATOR',
      term_value: 'alert-b',
      project_id: 'project-2',
      join_columns: ['household_name'],
    })
    expect(dataAlert.expression[0].id).toBeTruthy()
    expect(dataAlert.expression[0].id).not.toBe(dataAlert.expression[1].id)
  })

  it('starts from the saved alert when editing, replacing only what the modal edits', () => {
    const currentDataAlert = {
      id: 'composite-1',
      title: 'Old name',
      message: 'Old note',
      evaluation_mode: 'COMPOSITE',
      notification_type: 'PERIODIC',
      reset_period: 'WEEK',
      status: 'INACTIVE',
      time_zone: 'America/Edmonton',
      billing_units: 2,
      description: 'Saved description',
      project: { id: 'composite' },
      expression: [term('DATA_ALERT', 'alert-a'), term('DATA_ALERT', 'alert-b')],
    }
    const dataAlert = buildCombinedAlert({
      firstAlert,
      secondAlert,
      pair,
      title: 'New name',
      message: 'New note',
      currentDataAlert,
    })

    expect(dataAlert).toMatchObject({
      id: 'composite-1',
      title: 'New name',
      message: 'New note',
      evaluation_mode: 'COMPOSITE',
      notification_type: 'PERIODIC',
      reset_period: 'WEEK',
      status: 'INACTIVE',
      time_zone: 'America/Edmonton',
      billing_units: 2,
      description: 'Saved description',
      project: { id: 'composite' },
    })
    // Nothing a new alert would get is added to a saved one
    expect(dataAlert).not.toHaveProperty('projects')
    expect(dataAlert.expression.map((t) => t.id)).toEqual(['t-alert-a', 't-alert-b'])
    expect(dataAlert.expression.map((t) => t.join_columns[0])).toEqual(['household_name', 'household_name'])
  })

  it("leaves out a status the update API doesn't take, like a composite's IDLE", () => {
    const currentDataAlert = {
      id: 'composite-1',
      status: 'IDLE',
      expression: [term('DATA_ALERT', 'alert-a'), term('DATA_ALERT', 'alert-b')],
    }
    const dataAlert = buildCombinedAlert({ firstAlert, secondAlert, pair, title: 'x', currentDataAlert })

    expect(dataAlert).not.toHaveProperty('status')
    // The saved alert itself is left as it was
    expect(currentDataAlert.status).toBe('IDLE')
  })
})

describe('parseCombinedAlert', () => {
  it('reads both alerts and their match columns', () => {
    const alert = {
      evaluation_mode: 'COMPOSITE',
      expression: [
        term('DATA_ALERT', 'alert-a', { project_id: 'p1', join_columns: ['household_name'] }),
        term('DATA_ALERT', 'alert-b', { project_id: 'p2', join_columns: ['hh'] }),
      ],
    }
    expect(parseCombinedAlert(alert)).toEqual({
      firstAlertId: 'alert-a',
      secondAlertId: 'alert-b',
      firstProjectId: 'p1',
      secondProjectId: 'p2',
      firstJoinColumn: 'household_name',
      secondJoinColumn: 'hh',
    })
  })

  it('returns null for anything that is not a combined alert', () => {
    expect(
      parseCombinedAlert({ evaluation_mode: 'COMPOSITE', expression: [term('DATA_ALERT', 'a'), term('DATA', 'v')] }),
    ).toBeNull()
    expect(parseCombinedAlert(undefined)).toBeNull()
  })
})

describe('getAlertQueryText', () => {
  it("returns an ordinary alert's question", () => {
    expect(getAlertQueryText({ expression: [term('QUERY', 'households with cash above 10%')] })).toBe(
      'households with cash above 10%',
    )
  })

  it('returns an empty string when there is no question', () => {
    expect(getAlertQueryText({ expression: [term('DATA_ALERT', 'a')] })).toBe('')
    expect(getAlertQueryText(undefined)).toBe('')
  })
})
