import React from 'react'
import { shallow } from 'enzyme'

import { findByTestAttr } from '../../../test/testUtils'
import QueryInput from './QueryInput'
import { runQuery, runQueryOnly } from 'autoql-fe-utils'

// Real by default; the waitBeforeQuery test watches when it is called.
jest.mock('autoql-fe-utils', () => {
  const actual = jest.requireActual('autoql-fe-utils')
  return {
    ...actual,
    runQuery: jest.fn((...args) => actual.runQuery(...args)),
    runQueryOnly: jest.fn((...args) => actual.runQueryOnly(...args)),
  }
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

// A saved query asked again ("Continue in Data Messenger"): its request settings go with the question, and what its
// messages need is handed back with the question and the answer
describe('saved query settings', () => {
  const AUTH = { token: 't', apiKey: 'k', domain: 'd' }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  test('runs the question with the saved request settings, adding its filters to the input’s', async () => {
    const response = { data: { data: {} } }
    runQueryOnly.mockClear().mockResolvedValueOnce(response)
    const onSubmit = jest.fn()
    const onResponseCallback = jest.fn()
    const lock = { key: 'region', value: 'west' }
    const savedLock = { key: 'customer', value: 'c1' }
    const wrapper = setup({ onSubmit, onResponseCallback, authentication: AUTH, queryFilters: [lock] })
    const messageParams = { settings: [{ type: 'filter', label: 'c1' }], viewState: { displayType: 'column' } }

    wrapper.instance().submitQuery({
      queryText: 'total sales',
      skipQueryValidation: true,
      requestParams: {
        newColumns: [{ columns: ['provider_wallet'] }],
        orders: [{ name: 'sales', sort: 'DESC' }],
        filters: [savedLock, { ...lock }],
      },
      messageParams,
    })
    await flush()

    expect(runQueryOnly).toHaveBeenCalledTimes(1)
    expect(runQueryOnly.mock.calls[0][0]).toMatchObject({
      query: 'total sales',
      newColumns: [{ columns: ['provider_wallet'] }],
      orders: [{ name: 'sales', sort: 'DESC' }],
      // The input's lock, then the saved one; a lock in both is sent once
      filters: [lock, savedLock],
    })
    expect(onSubmit).toHaveBeenCalledWith('total sales', expect.any(String), messageParams)
    expect(onResponseCallback).toHaveBeenCalledWith(response, 'total sales', expect.any(String), messageParams)
  })

  test('passes them on from animateInputTextAndSubmit', () => {
    const wrapper = setup({ authentication: AUTH })
    const submitQuery = jest.spyOn(wrapper.instance(), 'submitQuery').mockImplementation(() => {})
    wrapper.instance().inputRef = { focus: () => {} }
    jest.useFakeTimers()
    try {
      const requestParams = { orders: [{ name: 'sales', sort: 'ASC' }] }
      const messageParams = { settings: [] }
      wrapper.instance().animateInputTextAndSubmit({ query: 'hi', requestParams, messageParams })
      jest.runAllTimers()
      expect(submitQuery).toHaveBeenCalledWith(expect.objectContaining({ requestParams, messageParams }))
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('saved queries menu', () => {
  const menu = (wrapper) => wrapper.find('SavedQueriesMenu')

  test('is in the input only with showSavedQueries', () => {
    expect(menu(setup()).exists()).toBe(false)
    const wrapper = setup({ showSavedQueries: true })
    expect(menu(wrapper).exists()).toBe(true)
    expect(findByTestAttr(wrapper, 'chat-bar').find('.has-saved-queries').exists()).toBe(true)
  })

  test('opens and closes, and openSavedQueries opens it from outside', () => {
    const wrapper = setup({ showSavedQueries: true })
    expect(menu(wrapper).prop('isOpen')).toBe(false)
    menu(wrapper).prop('onOpen')()
    expect(menu(wrapper).prop('isOpen')).toBe(true)
    menu(wrapper).prop('onClose')()
    expect(menu(wrapper).prop('isOpen')).toBe(false)
    wrapper.instance().openSavedQueries()
    expect(menu(wrapper).prop('isOpen')).toBe(true)
  })

  // Straight away, not typed into the input first: its filters and settings can't be shown there, and whatever
  // the viewer has typed stays
  test('asks the saved query picked, with its settings, without typing it into the input', () => {
    const wrapper = setup({ showSavedQueries: true })
    const animateInputTextAndSubmit = jest.spyOn(wrapper.instance(), 'animateInputTextAndSubmit')
    const submitQuery = jest.spyOn(wrapper.instance(), 'submitQuery').mockImplementation(() => {})
    wrapper.setState({ inputValue: 'half-typed question' })
    menu(wrapper).prop('onSelect')({
      query: { query: 'total sales', displayType: 'column', orders: [{ name: 'sales', sort: 'DESC' }] },
    })
    expect(animateInputTextAndSubmit).not.toHaveBeenCalled()
    expect(wrapper.state('inputValue')).toBe('half-typed question')
    expect(submitQuery).toHaveBeenCalledWith({
      queryText: 'total sales',
      skipQueryValidation: true,
      source: ['saved_queries'],
      requestParams: { orders: [{ name: 'sales', sort: 'DESC' }] },
      messageParams: {
        viewState: {
          displayType: 'column',
          // The table shows the saved sort as its own
          formattedTableParams: { filters: [], sorters: [{ name: 'sales', sort: 'DESC' }] },
        },
        settings: [{ type: 'sort', label: 'Sales ↓' }],
      },
      keepInputValue: true,
    })
  })

  test('leaves what the viewer has typed in the input', async () => {
    runQueryOnly.mockClear().mockResolvedValueOnce({ data: { data: {} } })
    const wrapper = setup({ showSavedQueries: true, authentication: { token: 't', apiKey: 'k', domain: 'd' } })
    wrapper.setState({ inputValue: 'half-typed question' })
    wrapper.instance().askSavedQuery({ query: { query: 'total sales' } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(runQueryOnly.mock.calls[0][0].query).toBe('total sales')
    expect(wrapper.state('inputValue')).toBe('half-typed question')
  })

  test('still clears the input after any other question (typed, or written in by a suggestion)', () => {
    const wrapper = setup({ authentication: { token: 't', apiKey: 'k', domain: 'd' } })
    wrapper.setState({ inputValue: 'total sales' })
    wrapper.instance().submitQuery()
    expect(wrapper.state('inputValue')).toBe('')

    // A suggestion writes into the input element directly, not into state
    wrapper.setState({ inputValue: 'x' })
    wrapper.instance().submitQuery({ queryText: 'top customers' })
    expect(wrapper.state('inputValue')).toBe('')
  })

  test('can’t ask a saved query while one is running', () => {
    const wrapper = setup({ showSavedQueries: true })
    const submitQuery = jest.spyOn(wrapper.instance(), 'submitQuery').mockImplementation(() => {})
    expect(menu(wrapper).prop('isRunDisabled')).toBe(false)

    wrapper.setState({ isQueryRunning: true })
    expect(menu(wrapper).prop('isRunDisabled')).toBe(true)
    wrapper.instance().askSavedQuery({ query: { query: 'total sales' } })
    expect(submitQuery).not.toHaveBeenCalled()

    // The chat disables the input while its answer is on the way
    wrapper.setState({ isQueryRunning: false })
    wrapper.setProps({ isDisabled: true })
    expect(menu(wrapper).prop('isRunDisabled')).toBe(true)
  })
})
