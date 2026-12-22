import React from 'react'
import { mount } from 'enzyme'

import EmailChipInput, { addEmails, hasInvalidEmails, isValidEmail, splitEmails } from './EmailChipInput'

// Controlled like the modal uses it: each change is fed back in as the new value.
const setup = (initial = [], props = {}) => {
  const onChange = jest.fn()
  const wrapper = mount(<EmailChipInput value={initial} {...props} onChange={onChange} />)
  onChange.mockImplementation((next) => wrapper.setProps({ value: next }))
  const input = () => wrapper.find('input')
  const type = (text) => input().simulate('change', { target: { value: text } })
  const chips = () =>
    wrapper
      .find('.react-autoql-email-chip')
      .hostNodes()
      .map((c) => c.text())
  return { wrapper, onChange, input, type, chips }
}

describe('email helpers', () => {
  it('split on commas, semicolons and whitespace', () => {
    expect(splitEmails('a@x.com, b@y.com;c@z.com\nd@w.com  ')).toEqual(['a@x.com', 'b@y.com', 'c@z.com', 'd@w.com'])
  })

  it('drop duplicates ignoring case', () => {
    expect(addEmails(['A@x.com'], ['a@X.com', 'b@y.com'])).toEqual(['A@x.com', 'b@y.com'])
  })

  it('flag invalid addresses and ones the server rejected', () => {
    expect(isValidEmail('a@x.com')).toBe(true)
    expect(isValidEmail('a@x')).toBe(false)
    expect(hasInvalidEmails(['a@x.com'])).toBe(false)
    expect(hasInvalidEmails(['nope'])).toBe(true)
    expect(hasInvalidEmails(['a@x.com'], { 'a@x.com': 'No user' })).toBe(true)
  })
})

describe('EmailChipInput', () => {
  it.each(['Enter', ',', ' ', 'Tab'])('turns typed text into a chip on %p', (key) => {
    const { type, input, chips } = setup()
    type('a@x.com')
    input().simulate('keydown', { key })
    expect(chips()).toEqual(['a@x.com'])
    expect(input().prop('value')).toBe('')
  })

  it('turns typed text into a chip on blur', () => {
    const { type, input, chips } = setup()
    type('a@x.com')
    input().simulate('blur')
    expect(chips()).toEqual(['a@x.com'])
  })

  it('lets Tab move focus when nothing is typed', () => {
    const { input, onChange } = setup()
    const preventDefault = jest.fn()
    input().simulate('keydown', { key: 'Tab', preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('splits a pasted list into chips', () => {
    const { input, chips } = setup()
    input().simulate('paste', { clipboardData: { getData: () => 'a@x.com, b@y.com\nc@z.com' } })
    expect(chips()).toEqual(['a@x.com', 'b@y.com', 'c@z.com'])
  })

  it('drops a duplicate address', () => {
    const { type, input, chips } = setup(['a@x.com'])
    type('A@X.com')
    input().simulate('keydown', { key: 'Enter' })
    expect(chips()).toEqual(['a@x.com'])
  })

  it('removes the last chip on Backspace in an empty field', () => {
    const { input, chips } = setup(['a@x.com', 'b@y.com'])
    input().simulate('keydown', { key: 'Backspace' })
    expect(chips()).toEqual(['a@x.com'])
  })

  it('removes a chip from its close button', () => {
    const { wrapper, chips } = setup(['a@x.com', 'b@y.com'])
    wrapper.find('.react-autoql-chip-delete-btn').hostNodes().first().simulate('click')
    expect(chips()).toEqual(['b@y.com'])
  })

  it('marks invalid and server-rejected addresses as errors', () => {
    const { wrapper } = setup(['nope', 'a@x.com', 'b@unknown.test'], { errors: { 'b@unknown.test': 'No user' } })
    const errored = wrapper
      .find('.react-autoql-email-chip-error')
      .hostNodes()
      .map((c) => c.text())
    expect(errored).toEqual(['nope', 'b@unknown.test'])
  })
})
