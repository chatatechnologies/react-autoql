import React from 'react'
import { mount } from 'enzyme'
import { OptionsToolbar } from './OptionsToolbar'
import responseTestCases from '../../../test/responseTestCases'
import { signalQuerySaved } from '../QuerySharing/savedQueriesSignal'

jest.mock('../QuerySharing/savedQueriesSignal', () => ({ signalQuerySaved: jest.fn(() => false) }))

// Share is behind autoQLConfig.enableQuerySharing. A share is live, so what it's handed is the query and how it's
// shown, never the rows.

const responseRef = () => ({
  state: { displayType: 'table', customColumnSelects: [] },
  queryResponse: responseTestCases[9],
  getColumns: () => [],
  isFilteringTable: () => false,
  getTabulatorHeaderFilters: () => [],
  getCombinedFilters: () => [],
})

const setup = (props = {}) =>
  mount(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef()} {...props} />)

const menuFor = (toolbar) => {
  const instance = toolbar.instance()
  return mount(<div>{instance.renderMoreOptionsMenu({}, instance.getShouldShowButtonObj(toolbar.props()))}</div>)
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const saveButton = (toolbar) => toolbar.find('button.react-autoql-save-query-btn')

const clickSave = async (toolbar) => {
  saveButton(toolbar).simulate('click')
  await flush()
  toolbar.update()
}

const statusFor = (toolbar) => mount(<div>{toolbar.instance().renderSaveStatus()}</div>)

describe('OptionsToolbar share', () => {
  it('is hidden without enableQuerySharing', () => {
    const toolbar = setup()
    expect(toolbar.instance().getShouldShowButtonObj(toolbar.props()).showShareButton).toBe(false)
    const menu = menuFor(toolbar)
    expect(menu.find('[data-test="react-autoql-share-query-option"]').exists()).toBe(false)
    menu.unmount()
    toolbar.unmount()
  })

  it('shows in the menu with enableQuerySharing, and opens the modal with the query but not the rows', () => {
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true } })
    const shouldShow = toolbar.instance().getShouldShowButtonObj(toolbar.props())
    expect(shouldShow.showShareButton).toBe(true)
    expect(shouldShow.showMoreOptionsButton).toBe(true)

    const menu = menuFor(toolbar)
    menu.find('[data-test="react-autoql-share-query-option"]').simulate('click')
    menu.unmount()
    toolbar.update()

    expect(toolbar.state('activeMenu')).toBe('share')
    const modal = toolbar.find('ShareQueryModal')
    expect(modal.prop('isVisible')).toBe(true)
    const query = modal.prop('query')
    expect(query.query).toBe(responseTestCases[9].data.data.text)
    expect(query).toHaveProperty('displayType', 'table')
    expect(query).not.toHaveProperty('queryResponse')
    toolbar.unmount()
  })

  it('saves the columns added to the answer', async () => {
    const additionalSelects = [{ columns: ['provider_wallet'], display_name: 'Provider wallet' }]
    const ref = responseRef()
    ref.queryResponse = {
      ...ref.queryResponse,
      data: {
        ...ref.queryResponse.data,
        data: { ...ref.queryResponse.data.data, fe_req: { additional_selects: additionalSelects } },
      },
    }
    const saveQuery = jest.fn(async () => ({}))
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery, responseRef: ref })

    await clickSave(toolbar)

    expect(saveQuery.mock.calls[0][0].query.columnSelects).toEqual(additionalSelects)
    toolbar.unmount()
  })

  it('stays available while the answer is a truncated preview', () => {
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, isDataTruncated: true })
    expect(toolbar.instance().getShouldShowButtonObj(toolbar.props()).showShareButton).toBe(true)
    toolbar.unmount()
  })

  it('is a bookmark on the toolbar, not an item in the menu', () => {
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true } })
    expect(saveButton(toolbar).exists()).toBe(true)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-outline')
    const menu = menuFor(toolbar)
    expect(menu.find('[data-test="react-autoql-save-query-option"]').exists()).toBe(false)
    menu.unmount()
    toolbar.unmount()

    const withoutSharing = setup()
    expect(saveButton(withoutSharing).exists()).toBe(false)
    withoutSharing.unmount()
  })

  it('saves the query for the viewer in one click, with the query but not the rows', async () => {
    const saveQuery = jest.fn(async () => ({ id: 'sq_1' }))
    const onSuccessAlert = jest.fn()
    const onQuerySaved = jest.fn()
    const authentication = { token: 't' }
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery,
      onSuccessAlert,
      onQuerySaved,
      authentication,
    })

    await clickSave(toolbar)

    expect(saveQuery).toHaveBeenCalledTimes(1)
    const [{ query, authentication: sentAuth }] = saveQuery.mock.calls[0]
    expect(query.query).toBe(responseTestCases[9].data.data.text)
    expect(query.queryId).toBeTruthy()
    expect(query).not.toHaveProperty('queryResponse')
    expect(sentAuth).toBe(authentication)
    expect(onQuerySaved).toHaveBeenCalledWith({ id: 'sq_1' })
    // The bookmark and its note say so, so the host's alert isn't needed (and would say it twice).
    expect(onSuccessAlert).not.toHaveBeenCalled()
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')
    expect(saveButton(toolbar).prop('aria-label')).toBe('Remove from saved')
    toolbar.unmount()
  })

  it('says it saved, by the bookmark, until it times out', async () => {
    jest.useFakeTimers()
    try {
      const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery: jest.fn(async () => ({})) })
      saveButton(toolbar).simulate('click')
      // Let the save's promise chain settle (timers are fake, so flush() can't be used)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      toolbar.update()
      expect(toolbar.state('activeMenu')).toBe('save-status')
      expect(statusFor(toolbar).find('[data-test="react-autoql-save-status"]').text()).toMatch(/Saved/)

      jest.advanceTimersByTime(5000)
      expect(toolbar.state('activeMenu')).toBeUndefined()
      toolbar.unmount()
    } finally {
      jest.useRealTimers()
    }
  })

  it('links to the saved queries when the host can show them', async () => {
    const onViewSavedQueries = jest.fn()
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery: jest.fn(async () => ({})),
      onViewSavedQueries,
    })
    await clickSave(toolbar)

    const status = statusFor(toolbar)
    status.find('button[data-test="react-autoql-save-status-view"]').simulate('click')
    expect(onViewSavedQueries).toHaveBeenCalledTimes(1)
    expect(toolbar.state('activeMenu')).toBeUndefined()
    status.unmount()
    toolbar.unmount()

    const withoutLink = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery: jest.fn(async () => ({})) })
    await clickSave(withoutLink)
    expect(statusFor(withoutLink).find('[data-test="react-autoql-save-status-view"]').exists()).toBe(false)
    withoutLink.unmount()
  })

  it('saves the table’s own sort and filters, including client-side ones', async () => {
    const ref = responseRef()
    const sorters = [{ name: 'sales', sort: 'DESC', id: 'c1' }]
    const filters = [{ name: 'region', value: 'west', operator: 'like' }]
    const tableParams = {
      filter: [{ field: '0', type: 'like', value: 'west' }],
      sort: [{ field: '1', dir: 'desc' }],
      page: 3,
    }
    ref.formattedTableParams = { filters, sorters }
    ref.getCombinedFilters = () => filters
    ref.tableParams = tableParams
    const saveQuery = jest.fn(async () => ({}))
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery, responseRef: ref })
    await clickSave(toolbar)

    const { query } = saveQuery.mock.calls[0][0]
    expect(query.orders).toEqual(sorters)
    expect(query.tableFilters).toEqual(filters)
    // The table's own state, so its column headers show the same filters and sort; not which page it was on
    expect(query.tableParams).toEqual({ filter: tableParams.filter, sort: tableParams.sort })
    toolbar.unmount()
  })

  it('falls back to the answer’s own sort when the table has none', async () => {
    const ref = responseRef()
    const orders = [{ name: 'sales', sort: 'ASC' }]
    ref.queryResponse = {
      ...ref.queryResponse,
      data: { ...ref.queryResponse.data, data: { ...ref.queryResponse.data.data, fe_req: { orders } } },
    }
    const saveQuery = jest.fn(async () => ({}))
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery, responseRef: ref })
    await clickSave(toolbar)
    expect(saveQuery.mock.calls[0][0].query.orders).toEqual(orders)
    toolbar.unmount()
  })

  it.each([
    ['filtering the table', (ref) => (ref.getCombinedFilters = () => [{ name: 'region', value: 'east' }])],
    ['sorting the table', (ref) => (ref.formattedTableParams = { sorters: [{ name: 'sales', sort: 'ASC' }] })],
    ['hiding a column', (ref) => (ref.state = { ...ref.state, columns: [{ name: 'sales', is_visible: false }] })],
    ['switching to a chart', (ref) => (ref.state = { ...ref.state, displayType: 'column' })],
  ])('can be saved again after %s', async (_, change) => {
    const ref = responseRef()
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery: jest.fn(async () => ({ id: 'sq_1' })),
      responseRef: ref,
    })
    await clickSave(toolbar)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')

    // QueryOutput has the toolbar re-render after each of these
    change(ref)
    toolbar.instance().forceUpdate()
    toolbar.update()
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-outline')
    toolbar.unmount()
  })

  it('can be saved again once the answer is a new query (a filter, an added column…)', async () => {
    const saveQuery = jest.fn().mockResolvedValueOnce({ id: 'sq_1' }).mockResolvedValueOnce({ id: 'sq_2' })
    const unsaveQuery = jest.fn(async () => {})
    const ref = responseRef()
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery, unsaveQuery, responseRef: ref })
    await clickSave(toolbar)
    const firstQueryId = saveQuery.mock.calls[0][0].query.queryId
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')

    // QueryOutput re-runs the query with the new column, and has the toolbar re-render
    ref.queryID = 'q_with_new_column'
    toolbar.instance().forceUpdate()
    toolbar.update()
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-outline')

    await clickSave(toolbar)
    expect(unsaveQuery).not.toHaveBeenCalled()
    expect(saveQuery).toHaveBeenCalledTimes(2)
    expect(saveQuery.mock.calls[1][0].query.queryId).toBe('q_with_new_column')
    expect(saveQuery.mock.calls[1][0].query.queryId).not.toBe(firstQueryId)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')
    toolbar.unmount()
  })

  it('removes the saved query when the filled bookmark is clicked', async () => {
    const unsaveQuery = jest.fn(async () => {})
    const authentication = { token: 't' }
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery: jest.fn(async () => ({ id: 'sq_1' })),
      unsaveQuery,
      authentication,
    })
    await clickSave(toolbar)
    await clickSave(toolbar)

    expect(unsaveQuery).toHaveBeenCalledWith('sq_1', authentication)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-outline')
    expect(toolbar.state('activeMenu')).toBeUndefined()
    toolbar.unmount()
  })

  it('stays saved, and reports it, when removing fails', async () => {
    const error = new Error('offline')
    const onErrorCallback = jest.fn()
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery: jest.fn(async () => ({ id: 'sq_1' })),
      unsaveQuery: jest.fn(async () => Promise.reject(error)),
      onErrorCallback,
    })
    await clickSave(toolbar)
    await clickSave(toolbar)

    expect(onErrorCallback).toHaveBeenCalledWith(error)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')
    toolbar.unmount()
  })

  it('can’t be removed from here when the save gave no id', async () => {
    const unsaveQuery = jest.fn(async () => {})
    const toolbar = setup({
      autoQLConfig: { enableQuerySharing: true },
      saveQuery: jest.fn(async () => undefined),
      unsaveQuery,
    })
    await clickSave(toolbar)
    await clickSave(toolbar)
    expect(unsaveQuery).not.toHaveBeenCalled()
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-filled')
    toolbar.unmount()
  })

  it('reports a failed save, and offers to try again', async () => {
    const error = new Error('nope')
    const onErrorCallback = jest.fn()
    const saveQuery = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce({})
    const toolbar = setup({ autoQLConfig: { enableQuerySharing: true }, saveQuery, onErrorCallback })

    await clickSave(toolbar)
    expect(onErrorCallback).toHaveBeenCalledWith(error)
    expect(saveButton(toolbar).find('Icon').prop('type')).toBe('bookmark-outline')
    const status = statusFor(toolbar)
    expect(status.text()).toMatch(/nope/)

    status.find('button[data-test="react-autoql-save-status-retry"]').simulate('click')
    status.unmount()
    await flush()
    expect(saveQuery).toHaveBeenCalledTimes(2)
    expect(toolbar.state('saveStatus')).toBe('saved')
    toolbar.unmount()
  })

  describe('showing where it went', () => {
    beforeEach(() => signalQuerySaved.mockClear())
    afterEach(() => signalQuerySaved.mockReset().mockReturnValue(false))

    const saveFrom = async (props = {}) => {
      const toolbar = setup({
        autoQLConfig: { enableQuerySharing: true },
        saveQuery: jest.fn(async () => ({ id: 'sq_1' })),
        ...props,
      })
      await clickSave(toolbar)
      return toolbar
    }

    it('tells the saved queries bookmark in the input, instead of the note', async () => {
      signalQuerySaved.mockReturnValue(true)
      const toolbar = await saveFrom()
      expect(signalQuerySaved).toHaveBeenCalledTimes(1)
      expect(signalQuerySaved.mock.calls[0][0].classList.contains('react-autoql-save-query-btn')).toBe(true)
      expect(toolbar.state('activeMenu')).toBeUndefined()
      expect(toolbar.state('saveStatus')).toBe('saved')
      toolbar.unmount()
    })

    it('shows the note when there’s no bookmark to tell', async () => {
      const toolbar = await saveFrom()
      expect(toolbar.state('activeMenu')).toBe('save-status')
      toolbar.unmount()
    })
  })
})
