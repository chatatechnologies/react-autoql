import React from 'react'
import { shallow } from 'enzyme'
import { exportCSV } from 'autoql-fe-utils'
import { OptionsToolbar } from './OptionsToolbar'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  exportCSV: jest.fn(() => Promise.resolve({ data: '', headers: {} })),
}))

// An answer made in the browser from several data sources' answers, as a combined dashboard tile shows
// (Dashboard/combineTile.js): its query id is made up, so nothing about it can be asked of the server.

const answer = ({ combined } = {}) => ({
  data: {
    reference_id: '1.1.210',
    message: 'Success',
    data: {
      query_id: combined ? 'combined_1' : 'q_1',
      text: 'value by class',
      display_type: 'data',
      columns: [
        { name: 'Class', display_name: 'Class', groupable: true, is_visible: true, type: 'STRING' },
        { name: 'Value', display_name: 'Value', groupable: false, is_visible: true, type: 'DOLLAR_AMT' },
        { name: 'Source', display_name: 'Source', groupable: true, is_visible: true, type: 'STRING' },
      ],
      rows: [
        ['A', 10, 'Own'],
        ['A', 1, 'Other'],
      ],
      count_rows: 2,
      fe_req: { text: 'value by class' },
      ...(combined ? { combined: { version: 1, view: 'source', effectiveView: 'source', notes: [] } } : {}),
    },
  },
})

const makeResponseRef = ({ combined = true, displayType = 'table', tableRef, pivotTableRef } = {}) => {
  const queryResponse = answer({ combined })
  return {
    props: {},
    state: { displayType },
    queryID: queryResponse.data.data.query_id,
    queryResponse,
    tableRef,
    pivotTableRef,
    getColumns: () => queryResponse.data.data.columns,
    getCombinedFilters: () => [],
    isFilteringTable: () => false,
    formattedTableParams: { filters: [], sorters: [] },
  }
}

const mountedTable = (saveAsCSV = jest.fn(() => Promise.resolve())) => ({ _isMounted: true, saveAsCSV })

const setup = (responseRef, props = {}) =>
  shallow(
    <OptionsToolbar
      {...OptionsToolbar.defaultProps}
      responseRef={responseRef}
      onCSVDownloadStart={jest.fn()}
      onCSVDownloadProgress={jest.fn()}
      onCSVDownloadFinish={jest.fn()}
      {...props}
    />,
  )

beforeEach(() => {
  exportCSV.mockClear()
})

describe('OptionsToolbar on an answer made in the browser', () => {
  it('builds its CSV from the table in the browser and never asks the server to export it', async () => {
    const tableRef = mountedTable()
    const onCSVDownloadStart = jest.fn()
    const onCSVDownloadProgress = jest.fn()
    const onCSVDownloadFinish = jest.fn()
    const wrapper = setup(makeResponseRef({ tableRef }), {
      onCSVDownloadStart,
      onCSVDownloadProgress,
      onCSVDownloadFinish,
    })

    wrapper.instance().onCSVMenuButtonClick()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(exportCSV).not.toHaveBeenCalled()
    expect(tableRef.saveAsCSV).toHaveBeenCalledWith(2000)
    expect(onCSVDownloadStart).toHaveBeenCalledTimes(1)
    const { id } = onCSVDownloadStart.mock.calls[0][0]
    expect(onCSVDownloadProgress).toHaveBeenCalledWith({ id, progress: 100 })
    expect(onCSVDownloadFinish).toHaveBeenCalledWith({ id })

    wrapper.unmount()
  })

  it('ends the download with an error when the table has nothing to save yet', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    const tableRef = mountedTable(
      jest.fn(() => {
        throw new Error('Unable to save CSV - Table instance not found')
      }),
    )
    const onCSVDownloadFinish = jest.fn()
    const wrapper = setup(makeResponseRef({ tableRef }), { onCSVDownloadFinish })

    wrapper.instance().onCSVMenuButtonClick()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(exportCSV).not.toHaveBeenCalled()
    expect(onCSVDownloadFinish).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(Error) }))

    consoleError.mockRestore()
    wrapper.unmount()
  })

  it('still exports a plain answer from the server', () => {
    const tableRef = mountedTable()
    const wrapper = setup(makeResponseRef({ combined: false, tableRef }))

    wrapper.instance().onCSVMenuButtonClick()

    expect(exportCSV).toHaveBeenCalledTimes(1)
    expect(exportCSV.mock.calls[0][0].queryId).toBe('q_1')
    expect(tableRef.saveAsCSV).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('offers its CSV, and leaves off report a problem, data alerts and the summary', () => {
    const autoQLConfig = { enableNotifications: true, enableReportProblem: true, enableCSVDownload: true }
    const plain = setup(makeResponseRef({ combined: false }), { autoQLConfig, enableMagicWand: true })
    const combined = setup(makeResponseRef(), { autoQLConfig, enableMagicWand: true })

    const plainButtons = plain.instance().getShouldShowButtonObj(plain.instance().props)
    const combinedButtons = combined.instance().getShouldShowButtonObj(combined.instance().props)

    // The same rows as a plain answer show all four
    expect(plainButtons).toMatchObject({
      showSaveAsCSVButton: true,
      showReportProblemButton: true,
      showCreateNotificationIcon: true,
      showMagicWandButton: true,
    })
    expect(combinedButtons).toMatchObject({
      showSaveAsCSVButton: true,
      showReportProblemButton: false,
      showCreateNotificationIcon: false,
      showMagicWandButton: false,
    })

    plain.unmount()
    combined.unmount()
  })

  it("follows the host's CSV setting", () => {
    const wrapper = setup(makeResponseRef(), { autoQLConfig: { enableCSVDownload: false } })

    expect(wrapper.instance().getShouldShowButtonObj(wrapper.instance().props).showSaveAsCSVButton).toBe(false)

    wrapper.unmount()
  })
})
