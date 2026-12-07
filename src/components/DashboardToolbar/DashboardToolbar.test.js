import React from 'react'
import { mount, shallow } from 'enzyme'
import { MenuItem } from '../Menu'
import { DashboardToolbarWithoutRef as DashboardToolbar } from './DashboardToolbar'

const EXPORT_TITLE = 'Export Snapshot (.aqldash)'

const setup = (props = {}) =>
  mount(<DashboardToolbar tooltipID='toolbar-tooltip' onDownloadClick={() => {}} {...props} />)

const exportItem = (wrapper) => shallow(wrapper.instance().optionsMenu()).findWhere((n) => n.prop('title') === EXPORT_TITLE)

describe('DashboardToolbar export snapshot option', () => {
  it('is hidden entirely on a project-based dashboard', () => {
    const wrapper = setup({ isProjectDashboard: true, isEditable: true, isDashboardFullyExecuted: true })
    expect(exportItem(wrapper)).toHaveLength(0)
    wrapper.unmount()
  })

  it('is shown on a custom dashboard', () => {
    const wrapper = setup({ isProjectDashboard: false, isEditable: true, isDashboardFullyExecuted: true })
    const item = exportItem(wrapper)
    expect(item).toHaveLength(1)
    expect(item.prop('disabled')).toBe(false)
    expect(item.prop('tooltip')).toBeUndefined()
    wrapper.unmount()
  })

  it('is disabled with an explanatory tooltip until every tile has executed', () => {
    const wrapper = setup({ isProjectDashboard: false, isEditable: true, isDashboardFullyExecuted: false })
    const item = exportItem(wrapper)
    expect(item.prop('disabled')).toBe(true)
    expect(item.prop('tooltip')).toBe('All tiles must complete successfully with data before you can export.')
    expect(item.prop('tooltipID')).toBe('toolbar-tooltip')
    wrapper.unmount()
  })

  it('does not fire onDownloadClick while disabled', () => {
    const onDownloadClick = jest.fn()
    const wrapper = setup({ isProjectDashboard: false, isEditable: true, isDashboardFullyExecuted: false })
    const item = mount(<MenuItem {...exportItem(wrapper).props()} onClick={onDownloadClick} />)

    item.simulate('click')

    expect(onDownloadClick).not.toHaveBeenCalled()
    item.unmount()
    wrapper.unmount()
  })
})

describe('DashboardToolbar options menu visibility', () => {
  const hasOptionsButton = (wrapper) => wrapper.find('ButtonWithoutRef[icon="more-vertical"]').exists()

  it('hides the whole options menu on a non-editable project dashboard (export is its only entry)', () => {
    const wrapper = setup({ isProjectDashboard: true, isEditable: false, isDashboardFullyExecuted: true })
    expect(hasOptionsButton(wrapper)).toBe(false)
    wrapper.unmount()
  })

  it('shows the options menu on a non-editable custom dashboard once it is fully executed', () => {
    const wrapper = setup({ isProjectDashboard: false, isEditable: false, isDashboardFullyExecuted: true })
    expect(hasOptionsButton(wrapper)).toBe(true)
    wrapper.unmount()
  })

  it('shows the options menu on an editable project dashboard (edit/delete are still available)', () => {
    const wrapper = setup({ isProjectDashboard: true, isEditable: true, isDashboardFullyExecuted: false })
    expect(hasOptionsButton(wrapper)).toBe(true)
    wrapper.unmount()
  })

  it('hides the options menu when nothing is available', () => {
    const wrapper = setup({ isProjectDashboard: false, isEditable: false, isDashboardFullyExecuted: false })
    expect(hasOptionsButton(wrapper)).toBe(false)
    wrapper.unmount()
  })
})

describe('DashboardToolbar delete confirmation', () => {
  const deleteModal = (wrapper) =>
    wrapper.findWhere((n) => n.prop('onConfirm') && n.prop('confirmText') !== 'Discard Changes').first()
  const deleteModalText = (wrapper) => shallow(<div>{deleteModal(wrapper).prop('children')}</div>).text()

  it('warns that a shared (project) dashboard is deleted for everyone who can see it', () => {
    const wrapper = setup({ isProjectDashboard: true, isEditable: true })
    expect(deleteModal(wrapper).prop('confirmText')).toBe('Delete for everyone')
    expect(deleteModalText(wrapper)).toContain('Delete this Dashboard for everyone?')
    expect(deleteModalText(wrapper)).toContain(
      'It’s a shared Dashboard, so deleting it removes it for everyone who can see it, along with all its Tiles.',
    )
    wrapper.unmount()
  })

  it('keeps the usual confirmation on a custom dashboard', () => {
    const wrapper = setup({ isProjectDashboard: false, isEditable: true })
    expect(deleteModal(wrapper).prop('confirmText')).toBe('Delete Dashboard')
    expect(deleteModalText(wrapper)).toContain('Are you sure you want to delete this Dashboard?')
    expect(deleteModalText(wrapper)).not.toContain('for everyone')
    wrapper.unmount()
  })

  it('still deletes the dashboard when the shared warning is confirmed', () => {
    const onDeleteClick = jest.fn()
    const wrapper = setup({ isProjectDashboard: true, isEditable: true, onDeleteClick })
    deleteModal(wrapper).prop('onConfirm')()
    expect(onDeleteClick).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  describe('with wording from the host (deleteDashboardText)', () => {
    const STOP_SHARING = {
      menuItem: 'Stop sharing',
      title: 'Stop sharing this dashboard?',
      body: 'It’s removed from Shared dashboards for everyone in your firm.',
      confirmButton: 'Stop sharing',
    }
    const deleteItem = (wrapper) =>
      shallow(wrapper.instance().optionsMenu()).findWhere((n) => n.prop('icon') === 'trash')

    it('labels the menu item "Delete Dashboard" when the host passes nothing', () => {
      const wrapper = setup({ isProjectDashboard: true, isEditable: true })
      expect(deleteItem(wrapper).prop('title')).toBe('Delete Dashboard')
      wrapper.unmount()
    })

    it('uses the host’s wording for the menu item and the whole confirmation', () => {
      const wrapper = setup({ isProjectDashboard: true, isEditable: true, deleteDashboardText: STOP_SHARING })
      expect(deleteItem(wrapper).prop('title')).toBe('Stop sharing')
      expect(deleteModal(wrapper).prop('confirmText')).toBe('Stop sharing')
      expect(deleteModalText(wrapper)).toBe(
        'Stop sharing this dashboard?It’s removed from Shared dashboards for everyone in your firm.',
      )
      wrapper.unmount()
    })

    it('keeps the default text for any field the host leaves out', () => {
      const wrapper = setup({
        isProjectDashboard: true,
        isEditable: true,
        deleteDashboardText: { menuItem: 'Stop sharing' },
      })
      expect(deleteItem(wrapper).prop('title')).toBe('Stop sharing')
      expect(deleteModal(wrapper).prop('confirmText')).toBe('Delete for everyone')
      expect(deleteModalText(wrapper)).toContain('Delete this Dashboard for everyone?')
      wrapper.unmount()
    })

    it('still calls onDeleteClick when the renamed action is confirmed', () => {
      const onDeleteClick = jest.fn()
      const wrapper = setup({
        isProjectDashboard: true,
        isEditable: true,
        deleteDashboardText: STOP_SHARING,
        onDeleteClick,
      })
      deleteModal(wrapper).prop('onConfirm')()
      expect(onDeleteClick).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    })
  })
})
