import React from 'react'
import { act } from 'react-dom/test-utils'
import { mount } from 'enzyme'
import { runQuery } from 'autoql-fe-utils'
import { Dashboard } from '../Dashboard'

jest.mock('tabulator-tables', () => require('../../../../test/utils/tabulatorMockFactory')())
// The real grid: it finds the place of a new tile itself, and reports it. jsdom has no width for it to measure.
jest.mock('react-grid-layout', () => {
  const Grid = jest.requireActual('react-grid-layout')
  Grid.defaultProps = { ...Grid.defaultProps, width: 1200 }
  return { __esModule: true, default: Grid, WidthProvider: (C) => C }
})
jest.mock('autoql-fe-utils', () => ({ ...jest.requireActual('autoql-fe-utils'), runQuery: jest.fn() }))

// What undo and redo do after a tile was added in edit mode, on a dashboard that keeps what its tiles set, as a host
// does.

const column = (overrides) => ({ groupable: false, is_visible: true, type: 'STRING', ...overrides })
const ANSWERS = {
  'value by class': {
    columns: [
      column({ name: 'l.class', display_name: 'Class', groupable: true }),
      column({ name: 'sum(l.value)', display_name: 'Value', type: 'DOLLAR_AMT' }),
    ],
    rows: [
      ['A', 10],
      ['B', 20],
      ['C', 30],
    ],
  },
  'total value': {
    columns: [column({ name: 'sum(l.value)', display_name: 'Total Value', type: 'DOLLAR_AMT' })],
    rows: [[60]],
  },
}

let queryCount
let answerAfter

const answerTo = (query) => {
  const data = ANSWERS[query]
  if (!data) {
    return { data: { reference_id: '1.1.550', message: 'The source took too long' } }
  }
  queryCount += 1
  return {
    data: {
      reference_id: '1.1.210',
      message: 'Success',
      data: {
        query_id: `q_${queryCount}`,
        text: query,
        display_type: 'data',
        ...data,
        count_rows: data.rows.length,
        fe_req: { text: query },
      },
    },
  }
}

const ask = ({ query }) =>
  new Promise((resolve, reject) => {
    setTimeout(() => (ANSWERS[query] ? resolve : reject)(answerTo(query)), answerAfter)
  })

const makeTile = () => ({
  key: 'old',
  i: 'old',
  x: 0,
  y: 0,
  w: 6,
  h: 5,
  query: 'value by class',
  title: 'Original',
  displayType: 'table',
  aggConfig: {},
  queryId: 'q_saved',
  queryResponse: answerTo('value by class'),
})

class Host extends React.Component {
  state = { tiles: [makeTile()], isEditing: false }

  dashboardRef = React.createRef()

  render = () => (
    <Dashboard
      ref={this.dashboardRef}
      isEditing={this.state.isEditing}
      authentication={{ apiKey: 'key', domain: 'https://example.test', token: 'token' }}
      autoQLConfig={{ projectId: 'project', enableAutocomplete: false }}
      tiles={this.state.tiles}
      onChange={(tiles) => this.setState({ tiles })}
    />
  )
}

let wrapper

const wait = async (ms) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
  wrapper.update()
}

// Long enough for an answer, for the chart it draws to pick its settings, and for the user to have seen it
const settle = () => wait(3000)

const startEditing = async () => {
  wrapper = mount(<Host />)
  await settle()
  wrapper.setState({ isEditing: true })
  await settle()

  const dashboard = wrapper.instance().dashboardRef.current
  expect(dashboard.canUndo()).toBe(false)

  const input = (kind, index) => wrapper.find(`input.dashboard-tile-input.${kind}`).at(index)
  return {
    dashboard,
    tiles: () => wrapper.state('tiles'),
    titles: () => wrapper.state('tiles').map(({ title }) => title),
    add: async (content) => {
      act(() => {
        dashboard.addTile(content)
      })
      await wait(200)
    },
    rename: async (index, title) => {
      input('title', index).simulate('change', { target: { value: title } })
      await wait(800)
    },
    ask: (index, query) => {
      input('query', index).simulate('change', { target: { value: query } })
      input('query', index).simulate('keydown', { key: 'Enter', target: { value: query, blur: () => {} } })
    },
    pickChart: (index, name) =>
      wrapper.find('DashboardTile').at(index).find(`button[aria-label="${name}"]`).simulate('click'),
    // As the grid does: it reports the drop, then the new layout
    drag: async (id, x, y) => {
      const grid = dashboard.rglRef
      const drag = { e: { stopPropagation: () => {} }, node: null }
      act(() => grid.onDragStart(id, x, y, drag))
      act(() => grid.onDrag(id, x, y, drag))
      act(() => grid.onDragStop(id, x, y, drag))
      await wait(200)
    },
    undo: async () => {
      act(() => dashboard.undo())
      await settle()
    },
    redo: async () => {
      act(() => dashboard.redo())
      await settle()
    },
  }
}

const rowsOf = (tile) => tile.queryResponse?.data?.data?.rows

beforeEach(() => {
  jest.useFakeTimers()
  queryCount = 0
  answerAfter = 300
  runQuery.mockReset().mockImplementation(ask)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  jest.useRealTimers()
})

describe('Undo after a tile was added', () => {
  it('takes back the last change to another tile, and leaves the new tile alone', async () => {
    const page = await startEditing()
    await page.add()
    await page.rename(0, 'First')
    await page.rename(0, 'Second')

    await page.undo()
    expect(page.titles()).toEqual(['First', ''])
    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    // Next to the old tile, where the grid put it
    expect(page.tiles()[1]).toMatchObject({ x: 6, y: 0 })
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
    expect(page.dashboard.canUndo()).toBe(false)
  })

  it('takes the new tile back together with its first question, and a title typed before it', async () => {
    const page = await startEditing()
    await page.add()
    await page.rename(1, 'New')
    page.ask(1, 'value by class')
    await settle()
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)

    await page.undo()
    expect(page.titles()).toEqual(['Original'])
    expect(page.dashboard.canUndo()).toBe(false)
  })

  it('takes back a later change to the new tile in a step of its own', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'value by class')
    await settle()
    await page.rename(1, 'New')
    await page.rename(1, 'Newer')

    await page.undo()
    expect(page.titles()).toEqual(['Original', 'New'])
    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes back a chart type picked as soon as the first answer is there', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'value by class')
    await wait(700)
    const { displayType } = page.tiles()[1]
    expect(displayType).toBeTruthy()
    page.pickChart(1, 'Pie Chart')
    await settle()
    expect(page.tiles()[1].displayType).toBe('pie')

    await page.undo()
    expect(page.tiles()[1]).toMatchObject({ query: 'value by class', displayType })
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes back a change to another tile made while the first answer was on its way, and keeps the answer', async () => {
    const page = await startEditing()
    await page.add()
    answerAfter = 5000
    page.ask(1, 'value by class')
    await wait(1000)
    await page.rename(0, 'Renamed')
    expect(rowsOf(page.tiles()[1])).toBeUndefined()
    await wait(6000)
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    const { displayType } = page.tiles()[1]

    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    expect(page.tiles()[1].displayType).toBe(displayType)
    await page.redo()
    expect(page.titles()).toEqual(['Renamed', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    await page.undo()
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('keeps the first answer in a change that was undone while it was on its way', async () => {
    const page = await startEditing()
    await page.add()
    answerAfter = 5000
    page.ask(1, 'value by class')
    await wait(1000)
    await page.rename(0, 'Renamed')
    act(() => page.dashboard.undo())
    await wait(7000)
    expect(page.titles()).toEqual(['Original', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)

    await page.redo()
    expect(page.titles()).toEqual(['Renamed', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
  })

  it('takes a first question asked after a change to another tile back on its own', async () => {
    const page = await startEditing()
    await page.add()
    await page.rename(0, 'Renamed')
    page.ask(1, 'value by class')
    await settle()

    await page.undo()
    expect(page.titles()).toEqual(['Renamed', ''])
    expect(page.tiles()[1].query).toBe('')
    expect(rowsOf(page.tiles()[1])).toBeUndefined()
    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes a new tile back with the question that got its first answer, after one that failed', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'something else')
    await settle()
    expect(page.tiles()[1].queryResponse).toBeTruthy()
    page.ask(1, 'value by class')
    await settle()
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)

    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes a new tile back together with a chart that is slow to draw', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'value by class')
    while (!wrapper.find('DashboardTile').at(1).state('isTopExecuted')) {
      await wait(10)
    }
    expect(page.tiles()[1].displayType).toBeUndefined()
    // Timers wait while the chart is drawn, or while the tab is in the background; the clock goes on
    jest.setSystemTime(Date.now() + 5000)
    await wait(200)
    const { i, displayType } = page.tiles()[1]
    expect(displayType).toBeTruthy()
    for (const numberColumnIndex of [2, 1, 2]) {
      act(() => page.dashboard.setParamsForTile({ dataConfig: { tableConfig: { numberColumnIndex } } }, i))
      await wait(900)
    }

    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes a new tile back that was dragged into place before its first question', async () => {
    const page = await startEditing()
    await page.add()
    const { i, x, y } = page.tiles()[1]
    await page.drag(i, 0, 9)
    expect(page.tiles()[1]).not.toMatchObject({ x, y })
    page.ask(1, 'value by class')
    await settle()

    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes back a tile that was added with its answer in one step, and later changes to it on their own', async () => {
    const page = await startEditing()
    await page.add({
      query: 'value by class',
      queryId: 'q_asked',
      queryResponse: answerTo('value by class'),
      displayType: 'column',
      tableFilters: [],
      dataConfig: {},
    })
    await settle()
    await page.rename(1, 'New')

    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('takes two new tiles back one by one, whichever got its answer first', async () => {
    const page = await startEditing()
    await page.add()
    answerAfter = 5000
    page.ask(1, 'value by class')
    await wait(1000)
    await page.add()
    answerAfter = 300
    page.ask(2, 'total value')
    await wait(8000)
    expect(page.tiles().map((tile) => rowsOf(tile).length)).toEqual([3, 3, 1])

    await page.undo()
    expect(page.tiles().map((tile) => rowsOf(tile).length)).toEqual([3, 3])
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
    await page.redo()
    await page.redo()
    expect(page.tiles().map((tile) => rowsOf(tile).length)).toEqual([3, 3, 1])
  })
})

describe('Redo after a tile was added', () => {
  it('brings the new tile back in one step, and the changes made after it', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'value by class')
    await settle()
    await page.rename(0, 'Renamed')
    await page.undo()
    await page.undo()
    expect(page.titles()).toEqual(['Original'])

    await page.redo()
    expect(page.titles()).toEqual(['Original', ''])
    expect(rowsOf(page.tiles()[1])).toHaveLength(3)
    await page.redo()
    expect(page.titles()).toEqual(['Renamed', ''])

    await page.undo()
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('brings back a new tile that has no question yet', async () => {
    const page = await startEditing()
    await page.add()
    await page.rename(0, 'Renamed')
    await page.undo()
    await page.undo()

    await page.redo()
    expect(page.titles()).toEqual(['Original', ''])
    await page.redo()
    expect(page.titles()).toEqual(['Renamed', ''])
  })

  it('has nothing to bring back once the new tile gets a question', async () => {
    const page = await startEditing()
    await page.add()
    await page.rename(0, 'Renamed')
    await page.undo()
    page.ask(1, 'value by class')
    await settle()

    expect(page.dashboard.canRedo()).toBe(false)
    await page.undo()
    expect(page.titles()).toEqual(['Original'])
  })

  it('deletes a new tile again after undo brought it back', async () => {
    const page = await startEditing()
    await page.add()
    page.ask(1, 'value by class')
    await settle()
    act(() => page.dashboard.deleteTile(page.tiles()[1].i))
    await settle()
    expect(page.titles()).toEqual(['Original'])

    await page.undo()
    expect(page.titles()).toEqual(['Original', ''])
    await page.redo()
    expect(page.titles()).toEqual(['Original'])
  })
})
