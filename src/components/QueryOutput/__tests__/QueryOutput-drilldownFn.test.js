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

  it('keeps the filters of a drilldown asked of the server as filters it sends', async () => {
    const onDrilldownEnd = jest.fn()
    const wrapper = mountWithResponse({ onDrilldownEnd })

    await wrapper.instance().processDrilldown({ supportedByAPI: true, groupBys, activeKey: '0-0' })

    expect(runDrilldown).toHaveBeenCalledTimes(1)
    expect(onDrilldownEnd.mock.calls[0][0].drilldownFilters).toEqual([{ name: 'Class', value: 'A', operator: '=' }])

    wrapper.unmount()
  })
})
