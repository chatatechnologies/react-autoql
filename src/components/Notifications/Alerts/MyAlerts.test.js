/* eslint-disable react/prop-types */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { fetchDataAlerts, fetchSubscribedDataAlerts } from 'autoql-fe-utils'

import { MyAlerts } from './MyAlerts'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchDataAlerts: jest.fn(),
  fetchSubscribedDataAlerts: jest.fn(),
  updateDataAlertStatus: jest.fn(() => Promise.resolve({})),
}))

// The real editors fetch on mount; these stand-ins show which alert and token they got
jest.mock('../DataAlertModal', () => ({
  DataAlertModal: require('react').forwardRef((props, ref) => (
    <div data-test='edit-modal' ref={ref}>
      {props.currentDataAlert?.id}:{props.authentication?.token}
    </div>
  )),
}))
jest.mock('../CompositeAlerts/CustomFilteredAlertModal', () => ({
  CustomFilteredAlertModal: (props) => (
    <div data-test='custom-filtered-modal'>
      {props.currentDataAlert?.id}:{props.authentication?.token}
    </div>
  ),
}))
jest.mock('../CompositeAlerts/CombinedAlertModal', () => ({
  CombinedAlertModal: (props) => <div data-test='combined-modal'>{props.dataAlerts.length}</div>,
}))
jest.mock('../DataAlertDeleteDialog', () => ({
  DataAlertDeleteDialog: (props) => (
    <button type='button' data-test='delete-dialog' onClick={() => props.onDelete(props.dataAlertId)}>
      confirm {props.dataAlertId}
    </button>
  ),
}))

const base = {
  message: '',
  notification_type: 'CONTINUOUS',
  evaluation_frequency: 5,
  reset_period: 'DAY',
  expression: [],
  schedules: [],
}

const customAlerts = [
  {
    ...base,
    id: 'c1',
    title: 'Low inventory',
    type: 'CUSTOM',
    status: 'ACTIVE',
    project: { id: 'llm', name: 'Retail LLM' },
  },
  {
    ...base,
    id: 'c2',
    title: 'Paused margin',
    type: 'CUSTOM',
    status: 'INACTIVE',
    project: { id: 'hybrid', name: 'Retail Hybrid' },
  },
  {
    ...base,
    id: 'c3',
    title: 'Broken query',
    type: 'CUSTOM',
    status: 'UNRECOVERABLE',
    project: { id: 'llm', name: 'Retail LLM' },
  },
]

const projectAlerts = [
  {
    ...base,
    id: 'p1',
    title: 'Shared revenue',
    type: 'PROJECT',
    status: 'ACTIVE',
    reset_period: 'WEEK',
    project: { id: 'llm', name: 'Retail LLM' },
  },
]

const auth = { token: 'default-token', domain: 'https://example.test', apiKey: 'key' }

const titles = () =>
  Array.from(document.querySelectorAll('.react-autoql-alerts-row:not(.is-skeleton) .react-autoql-alerts-title')).map(
    (el) => el.textContent,
  )

const renderMyAlerts = (props = {}) => render(<MyAlerts authentication={auth} {...props} />)

beforeEach(() => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: customAlerts, project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({
    // The subscribed list repeats active custom alerts; they must not show twice
    data: { custom_alerts: [customAlerts[0]], project_alerts: projectAlerts },
  })
})

afterEach(() => jest.clearAllMocks())

test('lists custom alerts, paused ones included, and subscribed project alerts, once each, under their project', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))

  const headings = Array.from(document.querySelectorAll('.react-autoql-alerts-group')).map((g) => g.textContent)
  expect(headings).toEqual(['Retail Hybrid', 'Retail LLM'])
  // Grouped by project, projects by name
  expect(titles()).toEqual(['Paused margin', 'Low inventory', 'Broken query', 'Shared revenue'])
  // The heading names the project, so there's no Project column
  expect(screen.queryByRole('columnheader', { name: 'Project' })).not.toBeInTheDocument()
  expect(fetchDataAlerts).toHaveBeenCalledWith(expect.objectContaining({ token: 'default-token' }))
})

test('composite alerts get their own group, last', async () => {
  fetchDataAlerts.mockResolvedValue({
    data: {
      custom_alerts: [
        ...customAlerts,
        { ...base, id: 'c4', title: 'Filtered stock', type: 'CUSTOM', status: 'ACTIVE', project: { id: 'composite' } },
      ],
      project_alerts: [],
    },
  })
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(5))
  const headings = Array.from(document.querySelectorAll('.react-autoql-alerts-group-label')).map((g) => g.textContent)
  expect(headings).toEqual(['Retail Hybrid', 'Retail LLM', 'Composite Alerts'])
  expect(titles()[4]).toBe('Filtered stock')
})

test('a project with no matching alerts loses its heading', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))
  fireEvent.change(screen.getByPlaceholderText('Search Alerts'), { target: { value: 'margin' } })
  const headings = Array.from(document.querySelectorAll('.react-autoql-alerts-group-label')).map((g) => g.textContent)
  expect(headings).toEqual(['Retail Hybrid'])
})

test('search filters by title and project', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.change(screen.getByPlaceholderText('Search Alerts'), { target: { value: 'margin' } })
  expect(titles()).toEqual(['Paused margin'])

  fireEvent.change(screen.getByPlaceholderText('Search Alerts'), { target: { value: 'hybrid' } })
  expect(titles()).toEqual(['Paused margin'])

  fireEvent.change(screen.getByPlaceholderText('Search Alerts'), { target: { value: 'zzz' } })
  expect(screen.getByText('No Alerts match.')).toBeInTheDocument()
})

test('status filter', async () => {
  const ref = React.createRef()
  renderMyAlerts({ ref })
  await waitFor(() => expect(titles()).toHaveLength(4))

  ref.current.onFilterChange('status', 'paused')
  await waitFor(() => expect(titles()).toEqual(['Paused margin']))
  ref.current.onFilterChange('status', 'error')
  await waitFor(() => expect(titles()).toEqual(['Broken query']))
  ref.current.onFilterChange('status', 'on')
  await waitFor(() => expect(titles()).toEqual(['Low inventory', 'Shared revenue']))
})

test('empty and error states', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  const { unmount } = renderMyAlerts({ emptyMessage: 'Nothing yet' })
  expect(await screen.findByText('Nothing yet')).toBeInTheDocument()
  unmount()

  jest.spyOn(console, 'error').mockImplementation(() => {})
  fetchDataAlerts.mockRejectedValue(new Error('down'))
  renderMyAlerts()
  expect(await screen.findByText('Alerts couldn’t be loaded.')).toBeInTheDocument()
  console.error.mockRestore()
})

test('changing refreshKey refetches', async () => {
  const { rerender } = renderMyAlerts({ refreshKey: 1 })
  await waitFor(() => expect(fetchDataAlerts).toHaveBeenCalledTimes(1))
  rerender(<MyAlerts authentication={auth} refreshKey={2} />)
  await waitFor(() => expect(fetchDataAlerts).toHaveBeenCalledTimes(2))
})

test("editors open with a token for the alert's own project", async () => {
  const getAuthenticationForProject = jest.fn((projectId) => Promise.resolve({ token: `token-${projectId}` }))
  renderMyAlerts({ getAuthenticationForProject })
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.click(screen.getByRole('button', { name: 'Paused margin' }))
  expect(await screen.findByTestId('edit-modal')).toHaveTextContent('c2:token-hybrid')
  expect(getAuthenticationForProject).toHaveBeenCalledWith('hybrid')
})

test('without getAuthenticationForProject the editors use the default token', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.click(screen.getByRole('button', { name: 'Low inventory' }))
  expect(await screen.findByTestId('edit-modal')).toHaveTextContent('c1:default-token')
})

test('a project the user cannot get a token for reports an error instead of opening', async () => {
  const onErrorCallback = jest.fn()
  renderMyAlerts({ getAuthenticationForProject: () => Promise.resolve(null), onErrorCallback })
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.click(screen.getByRole('button', { name: 'Low inventory' }))
  await waitFor(() => expect(onErrorCallback).toHaveBeenCalled())
  expect(screen.queryByTestId('edit-modal')).not.toBeInTheDocument()
})

test('create custom filtered alert from a subscribed project alert', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.click(screen.getByRole('button', { name: 'Actions for Shared revenue' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Create custom filtered Alert' }))
  expect(await screen.findByTestId('custom-filtered-modal')).toHaveTextContent('p1:default-token')
})

test('delete removes the row and refetches', async () => {
  renderMyAlerts()
  await waitFor(() => expect(titles()).toHaveLength(4))

  fireEvent.click(screen.getByRole('button', { name: 'Actions for Paused margin' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))

  // The next fetch no longer has it
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0], customAlerts[2]], project_alerts: [] } })
  fireEvent.click(await screen.findByTestId('delete-dialog'))

  await waitFor(() => expect(titles()).not.toContain('Paused margin'))
  expect(screen.queryByTestId('delete-dialog')).not.toBeInTheDocument()
  await waitFor(() => expect(fetchDataAlerts).toHaveBeenCalledTimes(2))
})

test('active custom alerts that only the subscribed list returns still show', async () => {
  const other = {
    ...base,
    id: 'c9',
    title: 'Hybrid margin',
    type: 'CUSTOM',
    status: 'ACTIVE',
    project: { id: 'hybrid', name: 'Retail Hybrid' },
  }
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0], other], project_alerts: [] } })
  renderMyAlerts()
  await waitFor(() => expect(titles()).toContain('Hybrid margin'))
  // c1 is in both lists and shows once
  expect(titles().filter((t) => t === 'Low inventory')).toHaveLength(1)
})

test('the project picker lists every project passed in, even ones without alerts, and filters by id', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0]], project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  const ref = React.createRef()
  renderMyAlerts({
    ref,
    projects: [
      { id: 'llm', name: 'Retail LLM' },
      { id: 'hybrid', name: 'Retail Hybrid' },
    ],
  })
  await waitFor(() => expect(titles()).toEqual(['Low inventory']))

  expect(ref.current.getProjectOptions(ref.current.getAllAlerts()).map((o) => o.label)).toEqual([
    'All projects',
    'Retail Hybrid',
    'Retail LLM',
  ])
  expect(screen.getByLabelText('Project')).toBeInTheDocument()

  ref.current.onFilterChange('project', 'hybrid')
  expect(await screen.findByText('No Alerts match.')).toBeInTheDocument()
  ref.current.onFilterChange('project', 'llm')
  await waitFor(() => expect(titles()).toEqual(['Low inventory']))
})

test('one project: no picker', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0]], project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  renderMyAlerts({ projects: [{ id: 'llm', name: 'Retail LLM' }] })
  await waitFor(() => expect(titles()).toHaveLength(1))
  expect(screen.queryByLabelText('Project')).not.toBeInTheDocument()
})

test('one project: a flat list, no project heading', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0], customAlerts[2]], project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  renderMyAlerts({ projects: [{ id: 'llm', name: 'Retail LLM' }] })
  await waitFor(() => expect(titles()).toEqual(['Low inventory', 'Broken query']))
  expect(document.querySelector('.react-autoql-alerts-group')).toBeNull()
})

test('several projects: headings even when the alerts are all in one of them', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [customAlerts[0]], project_alerts: [] } })
  fetchSubscribedDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  renderMyAlerts({
    projects: [
      { id: 'llm', name: 'Retail LLM' },
      { id: 'hybrid', name: 'Retail Hybrid' },
    ],
  })
  await waitFor(() => expect(titles()).toHaveLength(1))
  expect(document.querySelector('.react-autoql-alerts-group-label').textContent).toBe('Retail LLM')
})

describe('project chosen by the host', () => {
  test('hides its own picker and shows that project, as a plain list', async () => {
    renderMyAlerts({
      selectedProjectId: 'llm',
      projects: [
        { id: 'llm', name: 'Retail LLM' },
        { id: 'hybrid', name: 'Retail Hybrid' },
      ],
    })
    await waitFor(() => expect(titles()).toEqual(['Low inventory', 'Broken query', 'Shared revenue']))
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument()
    expect(document.querySelector('.react-autoql-alerts-group')).toBeNull()
  })

  test('null shows every project, grouped', async () => {
    renderMyAlerts({ selectedProjectId: null })
    await waitFor(() => expect(titles()).toHaveLength(4))
    expect(document.querySelectorAll('.react-autoql-alerts-group')).toHaveLength(2)
  })

  test('a composite built on the chosen project shows under its own heading', async () => {
    const composite = {
      ...base,
      id: 'c5',
      title: 'Filtered margin',
      type: 'CUSTOM',
      status: 'ACTIVE',
      project: { id: 'composite' },
      expression: [{ term_type: 'QUERY', project_id: 'hybrid' }, { term_type: 'DATA' }],
    }
    fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [...customAlerts, composite], project_alerts: [] } })
    renderMyAlerts({ selectedProjectId: 'hybrid' })
    await waitFor(() => expect(titles()).toEqual(['Paused margin', 'Filtered margin']))
    const headings = Array.from(document.querySelectorAll('.react-autoql-alerts-group-label')).map((g) => g.textContent)
    expect(headings).toEqual(['Retail Hybrid', 'Composite Alerts'])
  })
})
