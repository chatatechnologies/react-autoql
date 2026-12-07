import React from 'react'
import { shallow } from 'enzyme'

import { findByTestAttr } from '../../../test/testUtils'
import QueryInput from './QueryInput'
import { runQuery } from 'autoql-fe-utils'

// Real by default; the waitBeforeQuery test watches when it is called.
jest.mock('autoql-fe-utils', () => {
  const actual = jest.requireActual('autoql-fe-utils')
  return { ...actual, runQuery: jest.fn((...args) => actual.runQuery(...args)) }
})

const defaultProps = QueryInput.defaultProps

beforeAll(() => {
  global.localStorage = {
    lastQuery: 'sales per customer',
    getItem: function () {
      return 'sales per customer'
    },
  }
})

const setup = (props = {}, state = null) => {
  const setupProps = { ...defaultProps, ...props }
  const wrapper = shallow(<QueryInput {...setupProps} />).dive()
  if (state) {
    wrapper.setState(state)
  }
  return wrapper
}

describe('renders correctly', () => {
  test('renders correctly with required props', () => {
    const wrapper = setup()
    const queryInputComponent = findByTestAttr(wrapper, 'chat-bar')
    expect(queryInputComponent.exists()).toBe(true)
  })
})

describe('validation call', () => {
  test('should call validation when prop is set to true', () => {
    // const queryResponse = {}
    // axios.get.mockImplementation(() => Promise.resolve(queryResponse))
    // const users = [{name: 'Bob'}];
    // const resp = {data: users};
    // axios.get.mockResolvedValue(resp);
    // or you could use the following depending on your use case:
    // axios.get.mockImplementation(() => Promise.resolve(resp))
    // return Users.all().then(data => expect(data).toEqual(users));
  })

  test('should call query endpoint only when validation is set to false', () => {})

  test('show last query on up press', () => {
    // const wrapper = setup(
    //   { autoQLConfig: { enableAutocomplete: false } },
    //   { lastQuery: 'sales per customer' }
    // )
    // wrapper.find('input').simulate('keydown', { key: 'ArrowUp' })
    // expect(wrapper.find('input').props().value).toBe(
    //   global.localStorage.getItem('lastQuery')
    // )
  })
})

// disable "enter" if no query or if only spaces

describe('speech to text', () => {
  test('typing works again after a voice session that produced no final transcript', () => {
    const wrapper = setup({ autoQLConfig: { enableAutocomplete: false } })
    const instance = wrapper.instance()

    instance.onTranscriptStart()
    instance.onInputChange({ target: { value: 'ignored' }, stopPropagation: () => {} })
    expect(wrapper.state('inputValue')).not.toBe('ignored')

    instance.onTranscriptEnd()
    instance.onInputChange({ target: { value: 'typed' }, stopPropagation: () => {} })
    expect(wrapper.state('inputValue')).toBe('typed')
  })
})

describe('waitBeforeQuery', () => {
  test('the query is sent only once waitBeforeQuery resolves', async () => {
    runQuery.mockClear().mockResolvedValueOnce({ data: {} })

    let release
    const waitBeforeQuery = jest.fn(() => new Promise((resolve) => (release = resolve)))
    const onSubmit = jest.fn()
    const wrapper = setup({ waitBeforeQuery, onSubmit, authentication: { token: 't', apiKey: 'k', domain: 'd' } })

    wrapper.instance().submitQuery({ queryText: 'least?' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(onSubmit).toHaveBeenCalled()
    expect(runQuery).not.toHaveBeenCalled()

    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(runQuery).toHaveBeenCalledTimes(1)
  })
})
