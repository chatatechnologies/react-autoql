import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import {
  fetchDataAlerts,
  getAllDataAlertsLabelsByProject,
  getDataAlertsByLabel,
  getNotLabeledDataAlerts,
  updateDataAlertStatus,
} from 'autoql-fe-utils'

import { BrowseAlerts, linkifyText } from './BrowseAlerts'
import { clearBrowseAlertsCache } from './browseAlertsCache'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchDataAlerts: jest.fn(),
  getAllDataAlertsLabelsByProject: jest.fn(),
  getDataAlertsByLabel: jest.fn(),
  getNotLabeledDataAlerts: jest.fn(),
  updateDataAlertStatus: jest.fn(),
}))

const base = {
  type: 'PROJECT',
  status: 'INACTIVE',
  notification_type: 'CONTINUOUS',
  evaluation_frequency: 5,
  reset_period: 'DAY',
  project: { id: 'llm', name: 'Retail LLM' },
  expression: [],
  schedules: [],
}

const revenue = { ...base, id: 'p1', title: 'Revenue dip', label: { id: 'fin' } }
const stock = { ...base, id: 'p2', title: 'Stock out', label: null }

const auth = { token: 't', domain: 'https://example.test', apiKey: 'k' }

const titles = () =>
  Array.from(document.querySelectorAll('.react-autoql-alerts-row:not(.is-skeleton) .react-autoql-alerts-title')).map(
    (el) => el.textContent,
  )

beforeEach(() => {
  clearBrowseAlertsCache()
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [revenue, stock] } })
  getAllDataAlertsLabelsByProject.mockResolvedValue({
    data: {
      data: {
        items: [
          {
            id: 'fin',
            name: 'Finance',
            description: 'Money alerts, see https://docs.example.test/fin',
            link: 'https://help.example.test',
          },
          { id: 'ops', name: 'Operations', description: null, link: null },
        ],
      },
    },
  })
  getDataAlertsByLabel.mockResolvedValue({ data: { data: { project_alerts: [revenue] } } })
  getNotLabeledDataAlerts.mockResolvedValue({ data: { data: { project_alerts: [stock] } } })
})

afterEach(() => jest.clearAllMocks())

test('lists the project alerts with a subscribe switch and no actions', async () => {
  render(<BrowseAlerts authentication={auth} />)
  await waitFor(() => expect(titles()).toEqual(['Revenue dip', 'Stock out']))

  expect(screen.getAllByText('Subscribe')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Revenue dip' })).not.toBeInTheDocument()
})

test('label chips: All, each label, and Unlabeled when some alert has none', async () => {
  render(<BrowseAlerts authentication={auth} />)
  await screen.findByRole('button', { name: 'Finance' })

  const chips = Array.from(screen.getByRole('group', { name: 'Labels' }).querySelectorAll('button')).map(
    (b) => b.textContent,
  )
  expect(chips).toEqual(['All', 'Finance', 'Operations', 'Unlabeled'])
  expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
})

test('choosing a label loads its alerts and shows its description and link', async () => {
  render(<BrowseAlerts authentication={auth} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Finance' }))

  await waitFor(() => expect(titles()).toEqual(['Revenue dip']))
  expect(getDataAlertsByLabel).toHaveBeenCalledWith(expect.objectContaining({ labelId: 'fin', token: 't' }))
  expect(screen.getByRole('link', { name: 'https://docs.example.test/fin' })).toHaveAttribute(
    'href',
    'https://docs.example.test/fin',
  )
  expect(screen.getByRole('link', { name: 'More information' })).toHaveAttribute('href', 'https://help.example.test')

  // Cached: going back and forth doesn't refetch
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  fireEvent.click(screen.getByRole('button', { name: 'Finance' }))
  expect(getDataAlertsByLabel).toHaveBeenCalledTimes(1)
})

test('Unlabeled uses the unlabeled endpoint', async () => {
  render(<BrowseAlerts authentication={auth} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Unlabeled' }))
  await waitFor(() => expect(titles()).toEqual(['Stock out']))
  expect(getNotLabeledDataAlerts).toHaveBeenCalled()
})

test('an empty label says so', async () => {
  getDataAlertsByLabel.mockResolvedValue({ data: { data: { project_alerts: [] } } })
  render(<BrowseAlerts authentication={auth} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Operations' }))
  expect(await screen.findByText('No Alerts have this label.')).toBeInTheDocument()
})

test('no labels: no chips, the list still works', async () => {
  getAllDataAlertsLabelsByProject.mockResolvedValue({ data: { data: { items: [] } } })
  render(<BrowseAlerts authentication={auth} />)
  await waitFor(() => expect(titles()).toHaveLength(2))
  expect(screen.queryByRole('group', { name: 'Labels' })).not.toBeInTheDocument()
})

test('a new project reloads from scratch', async () => {
  const { rerender } = render(<BrowseAlerts authentication={auth} />)
  await waitFor(() => expect(titles()).toHaveLength(2))

  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [stock] } })
  rerender(<BrowseAlerts authentication={{ ...auth, token: 'other' }} />)
  await waitFor(() => expect(titles()).toEqual(['Stock out']))
  expect(fetchDataAlerts).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'other' }))
})

test('linkifyText keeps plain text and links URLs', () => {
  const { container } = render(<p>{linkifyText('See https://a.test/x and more')}</p>)
  expect(container.textContent).toBe('See https://a.test/x and more')
  expect(container.querySelectorAll('a')).toHaveLength(1)
  expect(container.querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer')
})

test('no shared Alerts: no label chips', async () => {
  fetchDataAlerts.mockResolvedValue({ data: { custom_alerts: [], project_alerts: [] } })
  render(<BrowseAlerts authentication={auth} />)
  expect(await screen.findByText('This project has no shared Alerts yet.')).toBeInTheDocument()
  await waitFor(() => expect(getAllDataAlertsLabelsByProject).toHaveBeenCalled())
  expect(screen.queryByRole('group', { name: 'Labels' })).not.toBeInTheDocument()
})

describe('project selection', () => {
  const projects = [
    { id: 'llm', name: 'Retail LLM' },
    { id: 'hybrid', name: 'Retail Hybrid' },
  ]
  const hybridAlert = { ...base, id: 'h1', title: 'Hybrid stock', project: { id: 'hybrid', name: 'Retail Hybrid' } }
  const getAuthenticationForProject = (projectId) => Promise.resolve({ ...auth, token: `token-${projectId}` })

  beforeEach(() => {
    fetchDataAlerts.mockImplementation(({ token }) =>
      Promise.resolve({
        data: { custom_alerts: [], project_alerts: token === 'token-hybrid' ? [hybridAlert] : [revenue, stock] },
      }),
    )
  })

  test('All projects: each project loads with its own token, grouped by project, no label chips', async () => {
    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId={null}
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await waitFor(() => expect(titles()).toHaveLength(3))

    expect(fetchDataAlerts).toHaveBeenCalledWith(expect.objectContaining({ token: 'token-llm' }))
    expect(fetchDataAlerts).toHaveBeenCalledWith(expect.objectContaining({ token: 'token-hybrid' }))
    const headings = Array.from(document.querySelectorAll('.react-autoql-alerts-group-label')).map((g) => g.textContent)
    expect(headings).toEqual(['Retail Hybrid', 'Retail LLM'])
    expect(screen.queryByRole('group', { name: 'Labels' })).not.toBeInTheDocument()
  })

  test('All projects: subscribing uses the Alert’s own project token', async () => {
    updateDataAlertStatus.mockResolvedValue({})
    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId={null}
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await waitFor(() => expect(titles()).toHaveLength(3))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Subscribed: Hybrid stock' }))
    await waitFor(() =>
      expect(updateDataAlertStatus).toHaveBeenCalledWith(
        expect.objectContaining({ dataAlertId: 'h1', token: 'token-hybrid', status: 'ACTIVE' }),
      ),
    )
  })

  test('All projects: a project that fails is reported, the rest still show', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const onErrorCallback = jest.fn()
    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId={null}
        getAuthenticationForProject={(id) =>
          id === 'hybrid' ? Promise.resolve(null) : getAuthenticationForProject(id)
        }
        onErrorCallback={onErrorCallback}
      />,
    )
    await waitFor(() => expect(titles()).toEqual(['Revenue dip', 'Stock out']))
    expect(onErrorCallback.mock.calls[0][0].message).toMatch(/Retail Hybrid/)
    console.error.mockRestore()
  })

  test('one project chosen: loads only it, with labels', async () => {
    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId='hybrid'
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await waitFor(() => expect(titles()).toEqual(['Hybrid stock']))
    expect(fetchDataAlerts).toHaveBeenCalledTimes(1)
    expect(getAllDataAlertsLabelsByProject).toHaveBeenCalledWith(expect.objectContaining({ token: 'token-hybrid' }))
    expect(document.querySelector('.react-autoql-alerts-group')).toBeNull()
  })

  test('changing the project reloads', async () => {
    const { rerender } = render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId='hybrid'
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await waitFor(() => expect(titles()).toEqual(['Hybrid stock']))
    rerender(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId='llm'
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await waitFor(() => expect(titles()).toEqual(['Revenue dip', 'Stock out']))
  })
})

describe('caching', () => {
  const projects = [
    { id: 'llm', name: 'Retail LLM' },
    { id: 'hybrid', name: 'Retail Hybrid' },
  ]
  const getAuthenticationForProject = (projectId) => Promise.resolve({ ...auth, token: `token-${projectId}` })
  const renderAll = () =>
    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId={null}
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )

  test('opening Browse again uses what was loaded, with no new calls', async () => {
    const { unmount } = renderAll()
    await waitFor(() => expect(titles()).toHaveLength(2))
    expect(fetchDataAlerts).toHaveBeenCalledTimes(2)
    unmount()

    renderAll()
    await waitFor(() => expect(titles()).toHaveLength(2))
    expect(fetchDataAlerts).toHaveBeenCalledTimes(2)
  })

  test('a project opened on its own reuses its alerts, fetching only its labels', async () => {
    const { unmount } = renderAll()
    await waitFor(() => expect(titles()).toHaveLength(2))
    unmount()

    render(
      <BrowseAlerts
        authentication={auth}
        projects={projects}
        selectedProjectId='llm'
        getAuthenticationForProject={getAuthenticationForProject}
      />,
    )
    await screen.findByRole('button', { name: 'Finance' })
    expect(fetchDataAlerts).toHaveBeenCalledTimes(2)
    expect(getAllDataAlertsLabelsByProject).toHaveBeenCalledTimes(1)
  })

  test('label lists are cached too', async () => {
    const { unmount } = render(<BrowseAlerts authentication={auth} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Finance' }))
    await waitFor(() => expect(titles()).toEqual(['Revenue dip']))
    unmount()

    render(<BrowseAlerts authentication={auth} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Finance' }))
    await waitFor(() => expect(titles()).toEqual(['Revenue dip']))
    expect(getDataAlertsByLabel).toHaveBeenCalledTimes(1)
  })

  test('Refresh fetches again', async () => {
    renderAll()
    await waitFor(() => expect(titles()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Alerts' }))
    await waitFor(() => expect(fetchDataAlerts).toHaveBeenCalledTimes(4))
    await waitFor(() => expect(titles()).toHaveLength(2))
  })

  test('subscribing updates the cached copy', async () => {
    updateDataAlertStatus.mockResolvedValue({})
    const { unmount } = render(<BrowseAlerts authentication={auth} />)
    await waitFor(() => expect(titles()).toHaveLength(2))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Subscribed: Revenue dip' }))
    await waitFor(() => expect(updateDataAlertStatus).toHaveBeenCalled())
    unmount()

    render(<BrowseAlerts authentication={auth} />)
    await waitFor(() => expect(titles()).toHaveLength(2))
    expect(screen.getByRole('checkbox', { name: 'Subscribed: Revenue dip' })).toBeChecked()
    expect(fetchDataAlerts).toHaveBeenCalledTimes(1)
  })
})
