import React from 'react'
import { mount } from 'enzyme'
import _cloneDeep from 'lodash.clonedeep'
import { runDrilldown } from 'autoql-fe-utils'
import { QueryOutput as QueryOutputWithoutTheme } from '../QueryOutput'
import testCases from '../../../../test/responseTestCases'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  runDrilldown: jest.fn(() => Promise.resolve({ data: { data: { rows: [], columns: [] } } })),
}))

// An answer made in the browser, such as a combined dashboard tile's, drills its own way (drilldownFn): into each data
// source its clicked row comes from, where the clicked values have other column names. The filters it hands on then
// only describe the drilldown, and never go with the drilldown window's own requests (getCombinedFilters).
describe('QueryOutput with a drilldownFn', () => {
  const groupBys = [{ name: 'Class', value: 'A', operator: '=' }]
  const drilled = { data: { reference_id: '1.1.210', data: { rows: [], columns: [], query_id: 'q_drill' } } }

  const mountWithResponse = (props = {}) =>
    mount(
      <QueryOutputWithoutTheme
        queryResponse={_cloneDeep(testCases[8])}
        queryFn={() => {}}
        autoQLConfig={{ enableDrilldowns: true }}
        onDrilldownStart={() => {}}
        onDrilldownEnd={() => {}}
        {...props}
      />,
    )

  beforeEach(() => {
    runDrilldown.mockClear()
  })

  it('drills through it, not the server, and hands on its answer with filters that only describe it', async () => {
    const drilldownFn = jest.fn(() => Promise.resolve(drilled))
    const onDrilldownEnd = jest.fn()
    const wrapper = mountWithResponse({ drilldownFn, onDrilldownEnd })

    await wrapper.instance().processDrilldown({ supportedByAPI: true, groupBys, activeKey: '0-0' })

    expect(runDrilldown).not.toHaveBeenCalled()
    expect(drilldownFn).toHaveBeenCalledWith(expect.objectContaining({ groupBys }))
    const { response, drilldownFilters } = onDrilldownEnd.mock.calls[0][0]
    expect(response).toBe(drilled)
    expect(drilldownFilters).toEqual([{ name: 'Class', value: 'A', operator: '=', isClientSideFilter: true }])

    wrapper.unmount()
  })

  it('hands it the clicked value column, which in a combined table says whose value it is', async () => {
    const drilldownFn = jest.fn(() => Promise.resolve(drilled))
    const wrapper = mountWithResponse({ drilldownFn })

    await wrapper.instance().processDrilldown({ supportedByAPI: true, groupBys, columnName: 'Vault', activeKey: '0-0' })

    expect(drilldownFn).toHaveBeenCalledWith(expect.objectContaining({ groupBys, columnName: 'Vault' }))

    wrapper.unmount()
  })

  describe('a drilldown by filter (a list value, a split series, a link)', () => {
    const listAnswer = {
      data: {
        reference_id: '1.1.210',
        message: 'Success',
        data: {
          query_id: 'combined_1',
          text: 'list households',
          display_type: 'data',
          columns: [
            { name: 'Household', display_name: 'Household', type: 'STRING', groupable: false, is_visible: true },
            { name: 'Value', display_name: 'Value', type: 'DOLLAR_AMT', groupable: false, is_visible: true },
          ],
          rows: [
            ['Patel', 10],
            ['Ng', 20],
            ['Patel', 30],
            [null, 40],
          ],
          count_rows: 4,
          fe_req: { text: 'list households' },
          combined: { version: 1, notes: [] },
        },
      },
    }

    const drillByFilter = async (filter) => {
      const drilldownFn = jest.fn()
      const onDrilldownStart = jest.fn()
      const onDrilldownEnd = jest.fn()
      const wrapper = mountWithResponse({ queryResponse: listAnswer, drilldownFn, onDrilldownStart, onDrilldownEnd })
      await wrapper.instance().processDrilldown({ supportedByAPI: false, filter, activeKey: '0-0' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      wrapper.unmount()
      return { drilldownFn, onDrilldownStart, onDrilldownEnd }
    }

    it("is made from the answer's own rows when it drills its own way, never asked of the server", async () => {
      const { drilldownFn, onDrilldownStart, onDrilldownEnd } = await drillByFilter({
        name: 'Household',
        operator: '=',
        value: 'Patel',
      })

      expect(drilldownFn).not.toHaveBeenCalled()
      expect(runDrilldown).not.toHaveBeenCalled()
      expect(onDrilldownStart).toHaveBeenCalledWith('0-0')
      const { response, drilldownFilters } = onDrilldownEnd.mock.calls[0][0]
      expect(response.data.data.rows).toEqual([
        ['Patel', 10],
        ['Patel', 30],
      ])
      expect(response.data.data.count_rows).toBe(2)
      expect(drilldownFilters).toEqual([{ name: 'Household', operator: '=', value: 'Patel', isClientSideFilter: true }])
    })

    it('finds empty values too', async () => {
      const { onDrilldownEnd } = await drillByFilter({ name: 'Household', operator: 'is', value: 'NULL' })
      expect(onDrilldownEnd.mock.calls[0][0].response.data.data.rows).toEqual([[null, 40]])
    })

    it("says so when a filter can't be applied in the browser", async () => {
      const { onDrilldownEnd } = await drillByFilter({ name: 'Household', operator: 'like', value: 'Pa' })
      expect(onDrilldownEnd.mock.calls[0][0].response.data.message).toBe("This can't be drilled into here.")
    })
  })

  it('keeps the filters of a drilldown asked of the server as filters it sends', async () => {
    const onDrilldownEnd = jest.fn()
    const wrapper = mountWithResponse({ onDrilldownEnd })

    await wrapper.instance().processDrilldown({ supportedByAPI: true, groupBys, activeKey: '0-0' })

    expect(runDrilldown).toHaveBeenCalledTimes(1)
    expect(onDrilldownEnd.mock.calls[0][0].drilldownFilters).toEqual([{ name: 'Class', value: 'A', operator: '=' }])

    wrapper.unmount()
  })
})
