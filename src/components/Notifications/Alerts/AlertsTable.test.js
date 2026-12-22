import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { initializeAlert, updateDataAlertStatus } from 'autoql-fe-utils'

import AlertsTable from './AlertsTable'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  updateDataAlertStatus: jest.fn(),
  initializeAlert: jest.fn(),
}))

const alert = (overrides = {}) => ({
  id: 'a1',
  title: 'Sales drop',
  message: 'Sales fell below target',
  type: 'CUSTOM',
  status: 'ACTIVE',
  notification_type: 'CONTINUOUS',
  evaluation_frequency: 5,
  reset_period: 'DAY',
  project: { id: 'retail', name: 'Retail' },
  expression: [],
  schedules: [],
  ...overrides,
})

const renderTable = (props = {}) => render(<AlertsTable alerts={[alert()]} {...props} />)

const openMenu = (title = 'Sales drop') => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${title}` }))
  return screen.getByRole('menu')
}

const menuItems = () => screen.getAllByRole('menuitem').map((item) => item.textContent)

beforeEach(() => {
  jest.useRealTimers()
  updateDataAlertStatus.mockReset()
  initializeAlert.mockReset()
})

describe('AlertsTable layout', () => {
  test('renders column headers, with Project only when asked', () => {
    const { rerender } = renderTable()
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers()).toEqual(['Alert', 'Frequency', 'State', 'Next check', 'Status', ''])

    rerender(<AlertsTable alerts={[alert()]} showProject />)
    expect(headers()).toContain('Project')
    expect(screen.getByText('Retail')).toBeInTheDocument()
  })

  test('renders the alert row values', () => {
    renderTable()
    expect(screen.getByText('Sales drop')).toBeInTheDocument()
    expect(screen.getByText('At most once a day')).toBeInTheDocument()
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(screen.getByText('< 5m')).toBeInTheDocument()
    expect(screen.getByText('On')).toBeInTheDocument()
  })

  test('shows the empty message', () => {
    renderTable({ alerts: [], emptyMessage: 'Nothing here' })
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })

  test('loading shows skeletons, not rows', () => {
    renderTable({ loading: true })
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Sales drop')).not.toBeInTheDocument()
    expect(document.querySelectorAll('.react-autoql-alerts-row.is-skeleton').length).toBeGreaterThan(0)
  })

  test('no actions column when showActions is false', () => {
    renderTable({ showActions: false })
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument()
  })
})

describe('AlertsTable actions menu', () => {
  test('custom alert: every action', () => {
    renderTable({ canCreateCustomFiltered: true })
    openMenu()
    expect(menuItems()).toEqual(['Edit settings', 'Edit schedule', 'Create custom filtered Alert', 'Delete'])
  })

  test('project alert: only create custom filtered alert', () => {
    renderTable({ alerts: [alert({ type: 'PROJECT' })], canCreateCustomFiltered: true })
    openMenu()
    expect(menuItems()).toEqual(['Create custom filtered Alert'])
  })

  test('project alert without create: no menu at all', () => {
    renderTable({ alerts: [alert({ type: 'PROJECT' })] })
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument()
  })

  test('composite alert: no create custom filtered, no schedule step', () => {
    const composite = alert({ project: { id: 'composite' }, expression: [{ term_type: 'QUERY' }] })
    renderTable({ alerts: [composite], canCreateCustomFiltered: true })
    openMenu()
    expect(menuItems()).toEqual(['Edit settings', 'Delete'])
  })

  test('combined alert is not editable when the host cannot open the combined editor', () => {
    const combined = alert({
      evaluation_mode: 'COMPOSITE',
      project: { id: 'composite' },
      expression: [{ term_type: 'DATA_ALERT' }, { term_type: 'DATA_ALERT' }],
    })
    renderTable({ alerts: [combined], canEditCombined: false })
    openMenu()
    expect(menuItems()).toEqual(['Delete'])
  })

  test('menu items call back with the right editor and step', () => {
    const onEdit = jest.fn()
    const onDelete = jest.fn()
    const onCreateCustomFiltered = jest.fn()
    renderTable({ onEdit, onDelete, onCreateCustomFiltered, canCreateCustomFiltered: true })

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit schedule' }))
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a1' }), 'edit', 'schedule', undefined)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit settings' }))
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a1' }), 'edit', undefined, {
      startInEditMode: true,
    })

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create custom filtered Alert' }))
    expect(onCreateCustomFiltered).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }))

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }))
  })

  test('keyboard: focus moves into the menu, arrows move, Escape returns focus', async () => {
    renderTable({ canCreateCustomFiltered: true })
    const trigger = screen.getByRole('button', { name: 'Actions for Sales drop' })

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const items = screen.getAllByRole('menuitem')
    await waitFor(() => expect(items[0]).toHaveFocus())

    fireEvent.keyDown(items[0], { key: 'ArrowDown' })
    expect(items[1]).toHaveFocus()
    fireEvent.keyDown(items[1], { key: 'ArrowUp' })
    expect(items[0]).toHaveFocus()
    fireEvent.keyDown(items[0], { key: 'ArrowUp' })
    expect(items[items.length - 1]).toHaveFocus()

    fireEvent.keyDown(items[0], { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})

describe('AlertsTable row behaviour', () => {
  test('editable title is a button that opens the editor', () => {
    const onEdit = jest.fn()
    renderTable({ onEdit })
    fireEvent.click(screen.getByRole('button', { name: 'Sales drop' }))
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), 'edit', undefined, undefined)
  })

  test('project alert title is plain text', () => {
    renderTable({ alerts: [alert({ type: 'PROJECT' })] })
    expect(screen.queryByRole('button', { name: 'Sales drop' })).not.toBeInTheDocument()
    expect(screen.getByText('Subscribed')).toBeInTheDocument()
  })

  test('switching off updates the status and reports it', async () => {
    updateDataAlertStatus.mockResolvedValue({})
    const onStatusChange = jest.fn()
    renderTable({ onStatusChange, authentication: { token: 't', domain: 'd', apiKey: 'k' } })

    fireEvent.click(screen.getByRole('checkbox', { name: 'Alert on: Sales drop' }))

    expect(updateDataAlertStatus).toHaveBeenCalledWith(
      expect.objectContaining({ dataAlertId: 'a1', type: 'CUSTOM', status: 'INACTIVE', token: 't' }),
    )
    expect(screen.getByText('Paused')).toBeInTheDocument()
    await waitFor(() =>
      expect(onStatusChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1', status: 'INACTIVE' })),
    )
  })

  test('a failed switch rolls back and reports the error', async () => {
    const error = new Error('nope')
    updateDataAlertStatus.mockRejectedValue(error)
    const onErrorCallback = jest.fn()
    jest.spyOn(console, 'error').mockImplementation(() => {})
    renderTable({ onErrorCallback })

    fireEvent.click(screen.getByRole('checkbox', { name: 'Alert on: Sales drop' }))
    await waitFor(() => expect(onErrorCallback).toHaveBeenCalledWith(error))
    expect(screen.getByText('On')).toBeInTheDocument()
    console.error.mockRestore()
  })

  test('unrecoverable alerts cannot be switched', () => {
    renderTable({ alerts: [alert({ status: 'UNRECOVERABLE' })] })
    expect(screen.getByRole('checkbox', { name: 'Alert on: Sales drop' })).toBeDisabled()
  })

  test('errored custom alert can be restarted', async () => {
    initializeAlert.mockResolvedValue({})
    const onInitialize = jest.fn()
    renderTable({ alerts: [alert({ status: 'EVALUATION_ERROR' })], onInitialize })

    expect(screen.getByText('Error')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restart Alert' }))
    })
    expect(initializeAlert).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }))
    await waitFor(() => expect(onInitialize).toHaveBeenCalled())
  })

  test('errored project alert has no restart', () => {
    renderTable({ alerts: [alert({ type: 'PROJECT', status: 'EVALUATION_ERROR' })] })
    expect(screen.queryByRole('button', { name: 'Restart Alert' })).not.toBeInTheDocument()
  })
})

describe('AlertsTable subtitle', () => {
  test('shows the description when there is one', () => {
    renderTable({ alerts: [alert({ description: 'Watches top-50 SKUs' })] })
    expect(screen.getByText('Watches top-50 SKUs')).toBeInTheDocument()
    expect(screen.queryByText('Sales fell below target')).not.toBeInTheDocument()
  })

  test('never shows the notification message', () => {
    renderTable({ alerts: [alert({ description: null })] })
    expect(screen.queryByText('Sales fell below target')).not.toBeInTheDocument()
  })
})
