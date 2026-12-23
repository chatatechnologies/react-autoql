import React from 'react'
import { shallow, mount } from 'enzyme'
import { act } from 'react-dom/test-utils'

import { findByTestAttr } from '../../../test/testUtils'
import Modal from './Modal'

const defaultProps = {}

const setup = (props = {}, state = null) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<Modal {...setupProps} />)
  if (state) {
    wrapper.setState(state)
  }
  return wrapper
}

describe('renders correctly', () => {
  test('renders correctly with required props', () => {
    const wrapper = setup()
    const modalComponent = findByTestAttr(wrapper, 'react-autoql-modal')
    expect(modalComponent.exists()).toBe(true)
  })
})

describe('closing', () => {
  let wrapper

  // Like the combined alert window: its body is rendered only while it's open, and its
  // title and footer change once the host lets go of the alert being edited.
  const openEditWindow = () =>
    mount(
      <Modal isVisible title='Edit combined alert' footer={<div className='test-footer'>Save changes</div>}>
        <div className='test-body'>Both alerts</div>
      </Modal>,
    )

  const close = () => {
    act(() => {
      wrapper.setProps({
        isVisible: false,
        title: 'Combine two alerts',
        footer: <div className='test-footer'>Create alert</div>,
        children: false,
      })
    })
  }

  const finishFading = () => {
    act(() => {
      jest.advanceTimersByTime(200)
    })
  }

  const titleText = () => document.querySelector('.react-autoql-modal-header-title-text')?.textContent

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    wrapper?.unmount()
    jest.useRealTimers()
  })

  test('keeps showing what it showed while open until it has faded out', () => {
    wrapper = openEditWindow()
    close()

    expect(document.querySelector('.react-autoql-modal')).not.toBeNull()
    expect(titleText()).toBe('Edit combined alert')
    expect(document.querySelector('.test-body')).not.toBeNull()
    expect(document.querySelector('.test-footer').textContent).toBe('Save changes')

    finishFading()

    expect(document.querySelector('.react-autoql-modal')).toBeNull()
  })

  test('shows what the host passes when it opens again', () => {
    wrapper = openEditWindow()
    close()
    finishFading()

    act(() => {
      wrapper.setProps({ isVisible: true, children: <div className='test-body-new'>Pick two alerts</div> })
    })

    expect(titleText()).toBe('Combine two alerts')
    expect(document.querySelector('.test-footer').textContent).toBe('Create alert')
    expect(document.querySelector('.test-body-new')).not.toBeNull()
    expect(document.querySelector('.test-body')).toBeNull()
  })

  test('closes with the Escape key only when the host asks for that', () => {
    const onClose = jest.fn()
    const pressEscape = () =>
      wrapper.find('.ReactModal__Content').hostNodes().simulate('keydown', { key: 'Escape', keyCode: 27 })

    wrapper = mount(<Modal isVisible onClose={onClose} />)
    pressEscape()
    expect(onClose).not.toHaveBeenCalled()

    wrapper.setProps({ closeOnEscape: true })
    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
