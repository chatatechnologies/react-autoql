import React from 'react'
import PropTypes from 'prop-types'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import CombinedAlertModal from '../CombinedAlertModal'
import { Select } from '../../../../Select'
import { fetchDataAlerts, previewDataAlert, createDataAlert, updateDataAlert } from 'autoql-fe-utils'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchDataAlerts: jest.fn(),
  previewDataAlert: jest.fn(),
  createDataAlert: jest.fn(),
  updateDataAlert: jest.fn(),
}))

const authentication = { token: 't', domain: 'd', apiKey: 'k' }

const col = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const alert = (id, title, query, extra = {}) => ({
  id,
  title,
  project: { id: 'project-1' },
  evaluation_mode: 'SINGLE_PROJECT',
  expression: [{ id: `${id}-term`, term_type: 'QUERY', term_value: query }],
  ...extra,
})

const cashDrag = alert('cash', 'High cash drag', 'households with cash above 10%')
const dormant = alert('dormant', 'Dormant accounts', 'households with no trades in 90 days')
const fees = alert('fees', 'Monthly fee revenue', 'total fees by month')
const existingComposite = {
  id: 'composite-1',
  title: 'High cash drag + Dormant accounts',
  message: 'Call them',
  evaluation_mode: 'COMPOSITE',
  project: { id: 'composite' },
  expression: [
    {
      id: 'term-1',
      term_type: 'DATA_ALERT',
      term_value: 'cash',
      project_id: 'project-1',
      join_columns: ['household_name'],
    },
    {
      id: 'term-2',
      term_type: 'DATA_ALERT',
      term_value: 'dormant',
      project_id: 'project-1',
      join_columns: ['household_name'],
    },
  ],
}

const results = {
  cash: {
    columns: [col('household_name', 'Household'), col('advisor_name', 'Advisor'), col('cash_pct', 'Cash %', 'PERCENT')],
    rows: [
      ['Bennett Trust', 'J. Lee', 14.2],
      ['Chen Household', 'M. Ortiz', 11.8],
      ['Garcia Household', 'S. Brooks', 22.5],
    ],
  },
  dormant: {
    columns: [col('household_name', 'Household'), col('days', 'Days since last trade', 'QUANTITY')],
    rows: [
      ['Bennett Trust', 131],
      ['Garcia Household', 122],
      ['Ibarra Family', 93],
    ],
  },
  fees: { columns: [col('fees', 'Fees', 'DOLLAR_AMT')], rows: [[1000]] },
}

const settle = async (wrapper) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  wrapper.update()
}

const findButton = (wrapper, text) => wrapper.find('button').filterWhere((button) => button.text().trim() === text)
const option = (wrapper, title) =>
  wrapper
    .find('button.react-autoql-combined-alert-option')
    .filterWhere((button) => button.find('.react-autoql-combined-alert-option-title').text() === title)
const slot = (wrapper, index) => wrapper.find('button.react-autoql-combined-alert-slot').at(index)
const slotStatus = (wrapper, index) => slot(wrapper, index).find('.react-autoql-combined-alert-slot-meta').text()

// Previews the test finishes itself, one by one, while "High cash drag" loads right away. Failing one
// runs the modal's handler at once (a Promise would wait a tick), so a test can fail it at an exact point.
// It fails the way a timed-out request does: fe-utils rejects with no response body.
const controlledPreviews = () => {
  const requests = []
  previewDataAlert.mockImplementation(({ dataAlertId }) => {
    if (dataAlertId === 'cash') {
      return Promise.resolve({ data: { data: { query_result: { data: results.cash } } } })
    }

    const handlers = {}
    const request = {
      then: (onSuccess) => {
        handlers.onSuccess = onSuccess
        return request
      },
      catch: (onFailure) => {
        handlers.onFailure = onFailure
        return request
      },
    }
    requests.push({ dataAlertId, fail: () => act(() => handlers.onFailure(undefined)) })
    return request
  })
  return requests
}

// Calls onCommit from componentDidUpdate. As the modal's earlier sibling, it runs before the modal's own.
class CommitHook extends React.Component {
  static propTypes = { onCommit: PropTypes.func.isRequired }

  componentDidUpdate() {
    this.props.onCommit()
  }

  render() {
    return null
  }
}

const ModalAfterCommitHook = ({ onCommit, ...props }) => (
  <>
    <CommitHook onCommit={onCommit} />
    <CombinedAlertModal {...props} />
  </>
)
ModalAfterCommitHook.propTypes = { onCommit: PropTypes.func.isRequired }

describe('CombinedAlertModal', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    fetchDataAlerts.mockResolvedValue({
      data: { custom_alerts: [cashDrag, dormant, fees, existingComposite], project_alerts: [] },
    })
    previewDataAlert.mockImplementation(({ dataAlertId }) =>
      Promise.resolve({ data: { data: { query_result: { data: results[dataAlertId] } } } }),
    )
    createDataAlert.mockResolvedValue({ status: 201, data: { data: { id: 'new-composite' } } })
    updateDataAlert.mockResolvedValue({ status: 200, data: { data: { id: 'composite-1' } } })
  })

  it("lists the user's alerts to choose from, without composites", async () => {
    const wrapper = mount(<CombinedAlertModal authentication={authentication} isVisible />)
    await settle(wrapper)

    expect(fetchDataAlerts).toHaveBeenCalledTimes(1)
    const titles = wrapper.find('.react-autoql-combined-alert-option-title').map((node) => node.text())
    expect(titles).toEqual(['High cash drag', 'Dormant accounts', 'Monthly fee revenue'])
    expect(previewDataAlert).not.toHaveBeenCalled()
  })

  it('uses the alerts the host passes instead of fetching', async () => {
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} dataAlerts={[cashDrag, dormant]} isVisible />,
    )
    await settle(wrapper)

    expect(fetchDataAlerts).not.toHaveBeenCalled()
    expect(wrapper.find('.react-autoql-combined-alert-option')).toHaveLength(2)
  })

  it('shows what is in both, then saves the combined alert', async () => {
    const onSave = jest.fn()
    const onSuccessAlert = jest.fn()
    const wrapper = mount(
      <CombinedAlertModal
        authentication={authentication}
        initialDataAlert={cashDrag}
        onSave={onSave}
        onSuccessAlert={onSuccessAlert}
        isVisible
      />,
    )
    await settle(wrapper)

    // Starting from an alert fills it in and runs only its preview
    expect(wrapper.find('.react-autoql-combined-alert-slot-title').first().text()).toBe('High cash drag')
    expect(previewDataAlert).toHaveBeenCalledTimes(1)
    expect(previewDataAlert.mock.calls[0][0].dataAlertId).toBe('cash')

    option(wrapper, 'Dormant accounts').simulate('click')
    await settle(wrapper)

    expect(wrapper.find('.react-autoql-combined-alert-readback').text()).toBe(
      'Notify me when a household is in both High cash drag and Dormant accounts.',
    )
    expect(wrapper.find('.react-autoql-combined-alert-both').text()).toContain('In both now 2')
    expect(wrapper.find('.react-autoql-combined-alert-table tbody tr')).toHaveLength(2)
    expect(wrapper.find('input[aria-label="Name"]').prop('value')).toBe('High cash drag + Dormant accounts')

    const createButton = findButton(wrapper, 'Create alert')
    expect(createButton.hasClass('disabled')).toBe(false)
    createButton.simulate('click')
    await settle(wrapper)

    expect(createDataAlert).toHaveBeenCalledTimes(1)
    const { dataAlert } = createDataAlert.mock.calls[0][0]
    expect(dataAlert).toMatchObject({
      title: 'High cash drag + Dormant accounts',
      evaluation_mode: 'COMPOSITE',
      notification_type: 'EVENT',
    })
    expect(dataAlert.expression.map((term) => [term.condition, term.term_value, term.join_columns[0]])).toEqual([
      ['INTERSECTS', 'cash', 'household_name'],
      ['TERMINATOR', 'dormant', 'household_name'],
    ])
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSuccessAlert).toHaveBeenCalledWith('Combined alert created')
  })

  it("explains when two alerts can't be matched, and won't save", async () => {
    const wrapper = mount(<CombinedAlertModal authentication={authentication} initialDataAlert={cashDrag} isVisible />)
    await settle(wrapper)

    option(wrapper, 'Monthly fee revenue').simulate('click')
    await settle(wrapper)

    expect(wrapper.find('.react-autoql-combined-alert-hint').text()).toContain('have no column to match on')
    const createButton = findButton(wrapper, 'Create alert')
    expect(createButton.hasClass('disabled')).toBe(true)

    // react-autoql's Button keeps its click handler when disabled, so the modal must guard too
    createButton.simulate('click')
    await settle(wrapper)
    expect(createDataAlert).not.toHaveBeenCalled()
  })

  it('edits a saved combined alert, keeping its ids', async () => {
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} currentDataAlert={existingComposite} isVisible />,
    )
    await settle(wrapper)

    expect(previewDataAlert.mock.calls.map((call) => call[0].dataAlertId).sort()).toEqual(['cash', 'dormant'])
    expect(wrapper.find('input[aria-label="Name"]').prop('value')).toBe('High cash drag + Dormant accounts')

    findButton(wrapper, 'Save changes').simulate('click')
    await settle(wrapper)

    expect(updateDataAlert).toHaveBeenCalledTimes(1)
    const { dataAlert } = updateDataAlert.mock.calls[0][0]
    expect(dataAlert.id).toBe('composite-1')
    expect(dataAlert.message).toBe('Call them')
    expect(dataAlert.expression.map((term) => term.id)).toEqual(['term-1', 'term-2'])
  })

  it('asks for a match column when the saved one is gone, instead of swapping one in', async () => {
    const savedOnGoneColumn = {
      ...existingComposite,
      expression: existingComposite.expression.map((term) => ({ ...term, join_columns: ['client_id'] })),
    }
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} currentDataAlert={savedOnGoneColumn} isVisible />,
    )
    await settle(wrapper)

    expect(wrapper.find('.react-autoql-combined-alert-readback').text()).toBe(
      'Choose what to match High cash drag and Dormant accounts on.',
    )
    expect(wrapper.find('.react-autoql-combined-alert-hint.is-warning').text()).toContain(
      "client_id isn't in these alerts' latest results any more.",
    )
    expect(wrapper.find(Select).first().prop('value')).toBeNull()

    const saveButton = findButton(wrapper, 'Save changes')
    expect(saveButton.hasClass('disabled')).toBe(true)
    saveButton.simulate('click')
    await settle(wrapper)
    expect(updateDataAlert).not.toHaveBeenCalled()

    act(() => {
      wrapper.find(Select).first().prop('onChange')('household_name|household_name')
    })
    wrapper.update()
    findButton(wrapper, 'Save changes').simulate('click')
    await settle(wrapper)

    expect(updateDataAlert).toHaveBeenCalledTimes(1)
    const { dataAlert } = updateDataAlert.mock.calls[0][0]
    expect(dataAlert.expression.map((term) => term.join_columns[0])).toEqual(['household_name', 'household_name'])
  })

  it('keeps the selected match column in the menu when it ranks below the first few', async () => {
    const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india']
    const wideResult = (extraColumns = []) => ({
      columns: [col('household_name', 'Household'), ...names.map((name) => col(name, name)), ...extraColumns],
      rows: [['Bennett Trust', ...names.map((name) => `${name} value`), ...extraColumns.map(() => 'J. Lee')]],
    })
    const wide = { cash: wideResult(), dormant: wideResult([col('advisor_name', 'Advisor')]) }
    previewDataAlert.mockImplementation(({ dataAlertId }) =>
      Promise.resolve({ data: { data: { query_result: { data: wide[dataAlertId] } } } }),
    )
    // Saved on a pair that ranks last, below the ten same-name pairs
    const savedOnLowPair = {
      ...existingComposite,
      expression: [
        { ...existingComposite.expression[0], join_columns: ['household_name'] },
        { ...existingComposite.expression[1], join_columns: ['advisor_name'] },
      ],
    }
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} currentDataAlert={savedOnLowPair} isVisible />,
    )
    await settle(wrapper)

    const select = wrapper.find(Select).first()
    const values = select.prop('options').map((choice) => choice.value)
    expect(values).toHaveLength(9)
    expect(values[8]).toBe('household_name|advisor_name')
    expect(select.prop('value')).toBe('household_name|advisor_name')
  })

  it('swaps the order of the two alerts', async () => {
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} currentDataAlert={existingComposite} isVisible />,
    )
    await settle(wrapper)

    findButton(wrapper, 'Swap order').simulate('click')
    await settle(wrapper)

    expect(wrapper.find('.react-autoql-combined-alert-slot-title').map((node) => node.text())).toEqual([
      'Dormant accounts',
      'High cash drag',
    ])
    expect(wrapper.find('.react-autoql-combined-alert-table thead').text()).toContain('Days since last trade')
  })

  it('keeps the modal open and says what went wrong when saving fails', async () => {
    createDataAlert.mockRejectedValue({
      response: { data: { message: 'Data Alerts not found for the projects supplied' } },
    })
    const onErrorCallback = jest.fn()
    const onSave = jest.fn()
    const wrapper = mount(
      <CombinedAlertModal
        authentication={authentication}
        initialDataAlert={cashDrag}
        onSave={onSave}
        onErrorCallback={onErrorCallback}
        isVisible
      />,
    )
    await settle(wrapper)
    option(wrapper, 'Dormant accounts').simulate('click')
    await settle(wrapper)

    findButton(wrapper, 'Create alert').simulate('click')
    await settle(wrapper)

    const message = "Couldn't save the combined alert: Data Alerts not found for the projects supplied"
    expect(wrapper.find('.react-autoql-combined-alert-save-error').text()).toBe(message)
    expect(onErrorCallback).toHaveBeenCalledWith(message)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('names the alert whose results failed, and retries only that one', async () => {
    previewDataAlert.mockImplementation(({ dataAlertId }) =>
      dataAlertId === 'dormant'
        ? Promise.reject(new Error('timeout'))
        : Promise.resolve({ data: { data: { query_result: { data: results[dataAlertId] } } } }),
    )
    const wrapper = mount(<CombinedAlertModal authentication={authentication} initialDataAlert={cashDrag} isVisible />)
    await settle(wrapper)
    option(wrapper, 'Dormant accounts').simulate('click')
    await settle(wrapper)

    expect(wrapper.find('.react-autoql-combined-alert-hint.is-error').text()).toContain(
      "Couldn't load the latest results for Dormant accounts.",
    )
    expect(previewDataAlert).toHaveBeenCalledTimes(2)

    previewDataAlert.mockClear()
    findButton(wrapper, 'Try again').simulate('click')
    await settle(wrapper)

    expect(previewDataAlert).toHaveBeenCalledTimes(1)
    expect(previewDataAlert).toHaveBeenCalledWith(expect.objectContaining({ dataAlertId: 'dormant' }))
  })

  it("waits on the shown alert's own results, not on an alert picked before it", async () => {
    // A preview can run for 90 s and then fail. While it runs the user may pick other alerts: a
    // failure for one of those must leave the shown alert loading, and its own failure must end it.
    const requests = controlledPreviews()
    const wrapper = mount(<CombinedAlertModal authentication={authentication} initialDataAlert={cashDrag} isVisible />)
    await settle(wrapper)

    option(wrapper, 'Dormant accounts').simulate('click')
    slot(wrapper, 1).simulate('click')
    option(wrapper, 'Monthly fee revenue').simulate('click')
    requests[0].fail() // Dormant accounts fails while Monthly fee revenue is shown
    wrapper.update()
    slot(wrapper, 1).simulate('click')
    option(wrapper, 'Dormant accounts').simulate('click') // choosing it again runs it again
    requests[1].fail() // Monthly fee revenue fails, but it isn't shown any more
    wrapper.update()

    expect(requests.map((request) => request.dataAlertId)).toEqual(['dormant', 'fees', 'dormant'])
    expect(slotStatus(wrapper, 1)).toBe('Loading latest results… · Change')

    requests[2].fail()
    wrapper.update()

    expect(slotStatus(wrapper, 1)).toBe("Couldn't load its latest results · Change")
    expect(wrapper.find('.react-autoql-combined-alert-hint.is-error').text()).toContain(
      "Couldn't load the latest results for Dormant accounts.",
    )
  })

  it("isn't left loading when a preview fails as the modal opens", async () => {
    // In the app (React 18) a click that opens the modal renders before a failure that came in just
    // before it, so the failure is still queued while the modal resets for the open. Failing the
    // request in an earlier sibling's componentDidUpdate gives the same order under React 16.
    const requests = controlledPreviews()
    let onCommit = () => {}
    const wrapper = mount(
      <ModalAfterCommitHook
        onCommit={() => onCommit()}
        authentication={authentication}
        dataAlerts={[cashDrag, dormant]}
        currentDataAlert={existingComposite}
        isVisible
      />,
    )
    await settle(wrapper)
    wrapper.setProps({ isVisible: false })

    onCommit = () => {
      onCommit = () => {}
      requests[0].fail()
    }
    wrapper.setProps({ isVisible: true })
    wrapper.update()

    // Opening again may run it again; whatever is still running fails too
    requests.slice(1).forEach((request) => request.fail())
    wrapper.update()

    expect(slotStatus(wrapper, 1)).toBe("Couldn't load its latest results · Change")
    expect(wrapper.find('.react-autoql-combined-alert-hint.is-error').text()).toContain(
      "Couldn't load the latest results for Dormant accounts.",
    )
  })

  it('does not call the API without authentication', async () => {
    const wrapper = mount(<CombinedAlertModal initialDataAlert={cashDrag} isVisible />)
    await settle(wrapper)

    expect(fetchDataAlerts).not.toHaveBeenCalled()
    expect(previewDataAlert).not.toHaveBeenCalled()
  })

  it('keeps showing the same window while it fades out', async () => {
    const wrapper = mount(
      <CombinedAlertModal authentication={authentication} currentDataAlert={existingComposite} isVisible />,
    )
    await settle(wrapper)
    expect(wrapper.find('.react-autoql-modal-header-title-text').text()).toBe('Edit combined alert')

    jest.useFakeTimers()
    try {
      // The host closes the window and lets go of the alert it was editing.
      act(() => {
        wrapper.setProps({ isVisible: false, currentDataAlert: undefined })
      })
      wrapper.update()

      expect(wrapper.find('.react-autoql-combined-alert-content').exists()).toBe(true)
      expect(wrapper.find('.react-autoql-modal-header-title-text').text()).toBe('Edit combined alert')
      expect(findButton(wrapper, 'Save changes').exists()).toBe(true)

      act(() => {
        jest.advanceTimersByTime(200)
      })
      wrapper.update()

      expect(wrapper.find('.react-autoql-combined-alert-content').exists()).toBe(false)
    } finally {
      wrapper.unmount()
      jest.useRealTimers()
    }
  })
})
