import React from 'react'
import { mount } from 'enzyme'
import { CUSTOM_TYPE } from 'autoql-fe-utils'
import DataAlertRow from '../../../DataAlertsTabbed/DataAlertRow'
import DataAlertListItem from '../../../DataAlerts/DataAlertListItem/DataAlertListItem'

const base = { type: CUSTOM_TYPE, title: 'An alert', status: 'ACTIVE', notification_type: 'CONTINUOUS' }
const combined = {
  ...base,
  id: 'combined',
  status: 'IDLE',
  evaluation_mode: 'COMPOSITE',
  project: { id: 'composite' },
  expression: [
    { term_type: 'DATA_ALERT', term_value: 'a' },
    { term_type: 'DATA_ALERT', term_value: 'b' },
  ],
}
const filtered = {
  ...combined,
  id: 'filtered',
  expression: [
    { term_type: 'DATA_ALERT', term_value: 'a' },
    { term_type: 'DATA', term_value: 'Bennett Trust' },
  ],
}
const ordinary = {
  ...base,
  id: 'ordinary',
  evaluation_mode: 'SINGLE_PROJECT',
  project: { id: 'project-1' },
  expression: [{ term_type: 'QUERY', term_value: 'q' }],
}

const handlers = () => ({
  openEditModal: jest.fn(),
  openCustomFilteredAlertModal: jest.fn(),
  openCombinedAlertModal: jest.fn(),
})

describe('DataAlertRow edit routing', () => {
  const clickRow = (dataAlert, props) => {
    const wrapper = mount(<DataAlertRow dataAlert={dataAlert} {...props} />)
    wrapper.find('.data-alert-table-row').simulate('click')
    return wrapper
  }

  it('opens the combined alert editor for a combined alert', () => {
    const props = handlers()
    clickRow(combined, props)
    expect(props.openCombinedAlertModal).toHaveBeenCalledWith(expect.objectContaining({ id: 'combined' }))
    expect(props.openCustomFilteredAlertModal).not.toHaveBeenCalled()
  })

  it('still opens the filtered alert editor for a custom filtered alert', () => {
    const props = handlers()
    clickRow(filtered, props)
    expect(props.openCustomFilteredAlertModal).toHaveBeenCalledWith(expect.objectContaining({ id: 'filtered' }))
    expect(props.openCombinedAlertModal).not.toHaveBeenCalled()
  })

  it('opens the regular editor for an ordinary alert', () => {
    const props = handlers()
    clickRow(ordinary, props)
    expect(props.openEditModal).toHaveBeenCalled()
  })

  it('does not open the wrong editor when no combined alert editor is wired', () => {
    const props = handlers()
    delete props.openCombinedAlertModal
    const wrapper = clickRow(combined, props)
    expect(props.openCustomFilteredAlertModal).not.toHaveBeenCalled()
    expect(props.openEditModal).not.toHaveBeenCalled()
    expect(wrapper.find('.data-alert-table-row').hasClass('data-alert-row-clickable')).toBe(false)
  })
})

describe('DataAlertListItem edit routing', () => {
  beforeAll(() => {
    if (!window.matchMedia) {
      window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
    }
  })

  const settingsButton = (wrapper) =>
    wrapper
      .find('.react-autoql-notification-action-btn')
      .filterWhere((node) => node.find('Icon').prop('type') === 'settings')

  it('opens the combined alert editor for a combined alert', () => {
    const props = handlers()
    const wrapper = mount(<DataAlertListItem dataAlert={combined} {...props} />)
    settingsButton(wrapper).find('Icon').simulate('click')
    expect(props.openCombinedAlertModal).toHaveBeenCalledWith(expect.objectContaining({ id: 'combined' }))
    expect(props.openCustomFilteredAlertModal).not.toHaveBeenCalled()
  })

  it('still opens the filtered alert editor for a custom filtered alert', () => {
    const props = handlers()
    const wrapper = mount(<DataAlertListItem dataAlert={filtered} {...props} />)
    settingsButton(wrapper).find('Icon').simulate('click')
    expect(props.openCustomFilteredAlertModal).toHaveBeenCalledWith(expect.objectContaining({ id: 'filtered' }))
  })

  it('hides the settings action for a combined alert when no editor is wired', () => {
    const props = handlers()
    delete props.openCombinedAlertModal
    const wrapper = mount(<DataAlertListItem dataAlert={combined} {...props} />)
    expect(settingsButton(wrapper)).toHaveLength(0)
  })
})
