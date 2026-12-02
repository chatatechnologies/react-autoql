import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import { transformQueryResponse } from 'autoql-fe-utils'
import { QueryOutput } from '../../QueryOutput'
import { QueryOutput as QueryOutputClass } from '../../QueryOutput/QueryOutput'
import ChatContent from '../../ChatContent/ChatContent'
import { ChatMessage } from '../../ChatMessage'
import ChataNetworkGraph from './ChataNetworkGraph'
import NodeFilterButton from './NodeFilterButton'

// H3: picking None through the real menus (the filter button, the Group by Select, its None item) ungroups the
// graph and it stays None, through QueryOutput and through the Data Messenger's message path, including when
// the chart is mounted again from what was saved.

// Sessions never hit the network, but a plain thread fetches its subject list on mount
jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchSubjectList: () => Promise.resolve([]),
}))

// The columns of a real transfers query
const column = (name, display_name, type = 'STRING') => ({ name, display_name, type, is_visible: true })
const columns = [
  { ...column('t_main.date', 'Date', 'DATE'), precision: 'DAY' },
  column('t_main.provider_wallet', 'Provider Wallet'),
  column('a0_provider.organization', 'Provider Organization'),
  column('t_main.sender_wallet', 'Sender Wallet'),
  column('a0_sender.organization', 'Sender Organization'),
  column('t_main.amount_sent', 'Amount Sent', 'QUANTITY'),
  column('t_main.receiver_wallet', 'Receiver Wallet'),
  column('a0_receiver.organization', 'Receiver Organization'),
  column('t_main.event_id', 'Event Id'),
]
const ORGS = ['Acme', 'Globex', 'Initech', 'Umbrella']

// 600 wallets, more than the 500 shown ungrouped, so the chart opens grouped by organization
const rows = Array.from({ length: 600 }, (_, i) => {
  const s = i % 300
  const r = i < 300 ? (i * 7 + 3) % 300 : (i * 11 + 5) % 300
  const firstHalf = i < 300
  return [
    firstHalf ? '2024-01-10T00:00:00.000Z' : '2024-02-10T00:00:00.000Z',
    `P ${i % 7}`,
    ORGS[(s + (firstHalf ? 0 : 1)) % 4],
    `S ${s}`,
    ORGS[s % 4],
    1 + (i % 10),
    `R ${r}`,
    ORGS[(r + 1) % 4],
    `event-${i}`,
  ]
})

const response = () =>
  transformQueryResponse({
    data: {
      reference_id: '1.1.200',
      message: 'Success',
      data: {
        text: 'transfers',
        query_id: 'q_transfers',
        interpretation: 'transfers',
        display_type: 'data',
        count_rows: rows.length,
        columns,
        rows,
      },
    },
  })

// jsdom doesn't implement SVG geometry, which d3-zoom reads for the size of the graph's viewport, nor
// scrollIntoView, which the menus use
beforeAll(() => {
  Object.defineProperty(SVGElement.prototype, 'viewBox', {
    configurable: true,
    get() {
      const [x, y, width, height] = (this.getAttribute('viewBox') || '0 0 0 0').split(' ').map(Number)
      return { baseVal: { x, y, width, height } }
    },
  })
  ;['width', 'height'].forEach((dimension) =>
    Object.defineProperty(SVGElement.prototype, dimension, {
      configurable: true,
      get() {
        return { baseVal: { value: Number(this.getAttribute(dimension)) || 0 } }
      },
    }),
  )
  Element.prototype.scrollIntoView = () => {}
})
afterAll(() => {
  delete SVGElement.prototype.viewBox
  delete SVGElement.prototype.width
  delete SVGElement.prototype.height
  delete Element.prototype.scrollIntoView
})

const mounted = []
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})
const attach = (element) => {
  let wrapper
  act(() => {
    wrapper = mount(element, { attachTo: document.body.appendChild(document.createElement('div')) })
  })
  mounted.push(wrapper)
  return wrapper
}

const wait = (ms = 25) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
const getNodeNames = () => Array.from(document.querySelectorAll('circle.node')).map((node) => node.__data__.id)
const waitForNodes = async (isDone) => {
  for (let waited = 0; waited < 5000; waited += 25) {
    const names = getNodeNames()
    if (names.length && isDone(names)) {
      return
    }
    await wait()
  }
}
const isGrouped = (names) => names.every((name) => ORGS.includes(name))
const isUngrouped = (names) => names.some((name) => !ORGS.includes(name))

// A real click, as a browser sends it
const click = (element) => {
  ;['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((type) =>
    act(() => {
      element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }))
    }),
  )
}

// Opens the filter menu and reads what each Group by Select shows
// At a person's pace: the chart listens for clicks that close its menus a moment after one opens
const HUMAN_PAUSE = 300
const openFilterMenu = async () => {
  if (!document.querySelector('.filter-dropdown-popover-content')) {
    click(document.querySelector('rect.filter-button-rect'))
    await wait(HUMAN_PAUSE)
  }
}
const getGroupBySelects = () => Array.from(document.querySelectorAll('.network-group-by-setting .react-autoql-select'))
const readGroupBy = async () => {
  await openFilterMenu()
  return getGroupBySelects().map((select) => select.textContent.trim())
}
// Picks None in every Group by Select, through its menu
const pickNone = async () => {
  await openFilterMenu()
  const count = getGroupBySelects().length
  expect(count).toBeGreaterThan(0)
  for (let i = 0; i < count; i++) {
    await openFilterMenu()
    click(getGroupBySelects()[i])
    await wait(HUMAN_PAUSE)
    const items = Array.from(
      document.querySelectorAll('.react-autoql-select-popover-container .react-autoql-menu-item'),
    )
    const none = items.find((item) => item.textContent.trim() === 'None')
    expect(none).toBeDefined()
    click(none)
    await wait(HUMAN_PAUSE)
  }
}
const closeFilterMenu = async () => {
  click(document.body)
  await wait()
}

describe('H3 None picked through the menus stays None', () => {
  test('H3 through QueryOutput: the graph ungroups, the menu reads None, and a remounted chart stays ungrouped', async () => {
    const onChartControlsChange = jest.fn()
    const wrapper = attach(
      <QueryOutput
        queryFn={() => {}}
        queryResponse={response()}
        initialDisplayType='network_graph'
        onChartControlsChange={onChartControlsChange}
      />,
    )
    await waitForNodes(isGrouped)
    expect(getNodeNames().sort()).toEqual(ORGS)

    await pickNone()
    await waitForNodes(isUngrouped)
    expect(isUngrouped(getNodeNames())).toBe(true)
    expect((await readGroupBy()).every((text) => text === 'None')).toBe(true)
    await closeFilterMenu()

    // What was saved, as a host that drops nulls would keep it, mounts ungrouped too
    const saved = onChartControlsChange.mock.calls[onChartControlsChange.mock.calls.length - 1][0]
    expect(saved.networkGroupBy).not.toBeNull()
    expect(saved.networkGroupBy).not.toBeUndefined()
    const withoutNulls = JSON.parse(JSON.stringify(saved, (key, value) => (value === null ? undefined : value)))
    wrapper.unmount()
    mounted.splice(mounted.indexOf(wrapper), 1)
    document.body.innerHTML = ''
    attach(
      <QueryOutput
        queryFn={() => {}}
        queryResponse={response()}
        initialDisplayType='network_graph'
        initialChartControls={withoutNulls}
      />,
    )
    await waitForNodes(() => true)
    await wait(200)
    expect(isUngrouped(getNodeNames())).toBe(true)
    expect((await readGroupBy()).every((text) => text === 'None')).toBe(true)
  }, 120000)

  test('H3 through the Data Messenger: None sticks, also when the chart and the answer are mounted again', async () => {
    const wrapper = attach(
      <ChatContent
        authentication={{ token: 'token', apiKey: 'key', domain: 'domain' }}
        autoQLConfig={{}}
        enableVoiceRecord={false}
        maxMessages={20}
        enableDynamicCharting
        autoChartAggregations
        enableFilterLocking={false}
        onErrorCallback={() => {}}
        onSuccessAlert={() => {}}
        shouldRender
        isDataMessengerOpen
      />,
    )
    const chat = wrapper.instance()
    act(() => {
      chat.addResponseMessage({ response: response(), query: 'transfers' })
    })
    wrapper.update()
    const messageId = chat.state.messages.find((message) => message.response)?.id
    expect(messageId).toBeDefined()
    // Shown as the network graph, as a user would pick it from the toolbar
    act(() => {
      wrapper.find(QueryOutputClass).instance().changeDisplayType('network_graph')
    })
    await waitForNodes(isGrouped)
    expect(getNodeNames().sort()).toEqual(ORGS)

    await pickNone()
    await waitForNodes(isUngrouped)
    expect(isUngrouped(getNodeNames())).toBe(true)
    expect((await readGroupBy()).every((text) => text === 'None')).toBe(true)
    await closeFilterMenu()
    await wait(300)
    wrapper.update()
    expect(isUngrouped(getNodeNames())).toBe(true)

    // The message keeps the choice
    const message = chat.state.messages.find((m) => m.id === messageId)
    expect(message.viewState.chartControls.networkGroupBy).not.toBeNull()
    expect(message.viewState.chartControls.networkGroupBy).not.toBeUndefined()

    // The chart mounted again, as QueryOutput does when its columns or data change
    act(() => {
      wrapper.find(QueryOutputClass).instance().setState({ chartID: 'remounted' })
    })
    await wait(200)
    await waitForNodes(() => true)
    expect(isUngrouped(getNodeNames())).toBe(true)
    expect((await readGroupBy()).every((text) => text === 'None')).toBe(true)
    await closeFilterMenu()

    // The whole answer mounted again from the message, as truncating and restoring its data does
    act(() => {
      chat.setState((state) => ({
        messages: state.messages.map((m) => (m.id === messageId ? { ...m, dataVersion: (m.dataVersion ?? 0) + 1 } : m)),
      }))
    })
    wrapper.update()
    await wait(200)
    await waitForNodes(() => true)
    expect(wrapper.find(ChatMessage).find(QueryOutputClass).prop('initialChartControls')).toEqual(
      message.viewState.chartControls,
    )
    expect(isUngrouped(getNodeNames())).toBe(true)
    expect((await readGroupBy()).every((text) => text === 'None')).toBe(true)
    expect(wrapper.find(ChataNetworkGraph).exists()).toBe(true)
    expect(wrapper.find(NodeFilterButton).exists()).toBe(true)
  }, 120000)
})
