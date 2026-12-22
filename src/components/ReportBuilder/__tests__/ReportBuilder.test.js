import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { runQuery } from 'autoql-fe-utils'
import { analyzeDataset } from '../../AgentMessenger/sessionService'
import { ReportBuilder } from '..'
import { createEmptyReport } from '../model/reportSchema'
import { updateBlock } from '../model/reportOperations'
import { printFrame } from '../print/printFrame'
import { fetchBranding, saveBranding } from '../run/brandingApi'
import { DEFAULT_ANALYZE_QUESTION } from '../../../utils/autoAnalyze'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  runQuery: jest.fn(),
}))

jest.mock('../../AgentMessenger/sessionService', () => ({
  ...jest.requireActual('../../AgentMessenger/sessionService'),
  analyzeDataset: jest.fn(),
}))

// Charts are covered in components.test.js; here QueryOutput is a stub so no chart is drawn in jsdom.
jest.mock('../../QueryOutput', () => {
  const mockReact = require('react')
  const calls = []
  const QueryOutput = (props) => {
    calls.push(props)
    return mockReact.createElement('div', { className: 'react-autoql-chart-container' }, 'chart')
  }
  return { QueryOutput, __calls: calls }
})

// The organisation's branding, as AutoQL has it (enableBranding).
jest.mock('../run/brandingApi', () => ({ fetchBranding: jest.fn(), saveBranding: jest.fn() }))

jest.mock('../print/printFrame', () => {
  const actual = jest.requireActual('../print/printFrame')
  return { ...actual, printFrame: jest.fn(() => ({ printed: Promise.resolve(true), remove: jest.fn() })) }
})

const AUTH = { token: 't', apiKey: 'k', domain: 'https://example.test' }
const COLUMNS = [
  { index: 0, name: 'account', display_name: 'Account', type: 'STRING' },
  { index: 1, name: 'aum', display_name: 'AUM', type: 'DOLLAR_AMT' },
]
const rowsOf = (n) => Array.from({ length: n }, (_, i) => [`A-${i + 1}`, 1000 * (i + 1)])
const responseOf = (rows, countRows = rows.length) => ({
  data: { reference_id: '1.1.200', data: { columns: COLUMNS, rows, count_rows: countRows } },
})

const DASHBOARDS = [
  {
    id: 'd1',
    name: 'Book of business',
    tiles: [
      {
        i: 't1',
        title: 'Accounts by AUM',
        query: 'aum by account',
        displayType: 'table',
        orders: [{ name: 'aum', sort: 'DESC' }],
      },
      { i: 't2', title: 'Revenue', query: 'revenue by month', displayType: 'column' },
      { i: 't3', title: 'Pivot', query: 'aum by region and month', displayType: 'pivot_table' },
    ],
  },
]

const tileSourceOf = (tileKey) => ({ type: 'tile', dashboardId: 'd1', tileKey })

// A host that keeps the report in state, as a real one would.
const Host = React.forwardRef(function Host({ initial, spy, ...props }, ref) {
  const [report, setReport] = React.useState(initial)
  return (
    <ReportBuilder
      ref={ref}
      authentication={AUTH}
      dashboards={DASHBOARDS}
      report={report}
      onChange={(next) => {
        spy?.(next)
        setReport(next)
      }}
      {...props}
    />
  )
})

const setup = (initial = createEmptyReport(), props = {}) => {
  const spy = jest.fn()
  const ref = React.createRef()
  const utils = render(<Host ref={ref} initial={initial} spy={spy} {...props} />)
  return { ...utils, spy, ref, lastReport: () => spy.mock.calls[spy.mock.calls.length - 1]?.[0] }
}

// Running is opt-in (enableRunReport); these tests cover the run model the builder keeps for rerunning.
const setupRunning = (initial, props = {}) => setup(initial, { enableRunReport: true, ...props })

const panel = () => screen.getByTestId('report-builder-panel')
// The formatting bar (RW-346), a text editor's TipTap editor (ProseMirror's element carries it), and giving it the
// caret: jsdom can't focus an editable element, so its focus event stands in.
const bar = () => screen.getByTestId('report-builder-format-bar')
const barButton = (name) => within(bar()).getByRole('button', { name })
const press = (name) => {
  fireEvent.mouseDown(barButton(name))
  fireEvent.click(barButton(name))
}
const editorOf = (el) => el.editor
const startEditing = (el) =>
  act(() => {
    fireEvent.focus(el)
  })
const selectBlock = (label, index = 0) => fireEvent.mouseDown(screen.getAllByRole('group', { name: label })[index])

beforeEach(() => {
  runQuery.mockReset()
  analyzeDataset.mockReset()
  printFrame.mockClear()
})

describe('the palette and its details layer', () => {
  it('opens the details layer on click and inserts nothing until Insert', () => {
    const { spy, lastReport } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('A section title. The table of contents is built from these.')).toBeTruthy()
    expect(spy).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText('Level'), { target: { value: '1' } })
    expect(spy).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Insert block' }))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(lastReport().blocks).toMatchObject([{ type: 'heading', level: 1, text: '' }])
    expect(screen.queryByRole('dialog')).toBeNull()

    // The new block is selected, and carries what was chosen in the details layer.
    expect(within(panel()).getByLabelText('Level').value).toBe('1')
  })

  it('closes on Escape or a second click, still inserting nothing', () => {
    const { spy } = setupRunning()
    fireEvent.click(screen.getByRole('button', { name: 'Data' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })

  it('inserts after the selected block', () => {
    const { lastReport } = setup(
      createEmptyReport({
        blocks: [
          { id: 'a', type: 'heading', text: 'One', level: 2, width: 'full' },
          { id: 'b', type: 'heading', text: 'Two', level: 2, width: 'full' },
        ],
      }),
    )
    selectBlock('Heading', 0)
    fireEvent.click(screen.getByRole('button', { name: 'Page break' }))
    fireEvent.click(screen.getByRole('button', { name: 'Insert block' }))
    expect(lastReport().blocks.map((block) => block.type)).toStrictEqual(['heading', 'pagebreak', 'heading'])
  })
})

describe('deleting a block', () => {
  const ids = (report) => report.blocks.map((block) => block.id)
  const threeBlocks = () =>
    createEmptyReport({
      blocks: [
        { id: 'a', type: 'heading', text: 'One', level: 2, width: 'full' },
        { id: 'b', type: 'text', text: 'Two', width: 'full' },
        { id: 'c', type: 'heading', text: 'Three', level: 2, width: 'full' },
      ],
    })
  const removedBar = () => screen.queryByTestId('report-builder-removed')

  afterEach(() => jest.useRealTimers())

  it('can be put back where it was, from the bar that says it was deleted', () => {
    const { lastReport } = setup(threeBlocks())
    selectBlock('Text')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(ids(lastReport())).toStrictEqual(['a', 'c'])
    expect(removedBar().getAttribute('role')).toBe('status')
    expect(removedBar().textContent).toContain('Block deleted.')

    fireEvent.click(within(removedBar()).getByRole('button', { name: 'Undo' }))
    expect(ids(lastReport())).toStrictEqual(['a', 'b', 'c'])
    expect(lastReport().blocks[1]).toMatchObject({ type: 'text', text: 'Two' })
    expect(removedBar()).toBeNull()
    // Back, and selected.
    expect(screen.getByRole('group', { name: 'Text' }).getAttribute('data-selected')).toBe('true')
  })

  it('offers only the last one deleted, and only for a while', () => {
    jest.useFakeTimers()
    const { lastReport } = setup(threeBlocks())
    selectBlock('Text')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    selectBlock('Heading', 1)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(ids(lastReport())).toStrictEqual(['a'])

    fireEvent.click(within(removedBar()).getByRole('button', { name: 'Undo' }))
    expect(ids(lastReport())).toStrictEqual(['a', 'c'])

    selectBlock('Heading', 1)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(removedBar()).not.toBeNull()
    act(() => {
      jest.advanceTimersByTime(10000)
    })
    expect(removedBar()).toBeNull()
  })
})

describe('the properties panel', () => {
  it('shows page setup when nothing is selected, with no paper picker', () => {
    setup()
    const p = panel()
    expect(within(p).getByText('Page setup')).toBeTruthy()
    expect(within(p).getByLabelText('Margins')).toBeTruthy()
    expect(within(p).getByLabelText('Typeface')).toBeTruthy()
    expect(within(p).getByRole('switch', { name: 'Cover page' })).toBeTruthy()
    expect(within(p).queryByText(/paper|A4/i)).toBeNull()
  })

  it('offers full styling for headings and text', () => {
    setup(createEmptyReport({ blocks: [{ id: 'h', type: 'heading', text: 'Revenue', level: 2, width: 'full' }] }))
    selectBlock('Heading')
    const p = panel()
    expect(within(p).getByLabelText('Level').value).toBe('2')
    ;['Font', 'Size', 'Weight'].forEach((label) => expect(within(p).getByLabelText(label)).toBeTruthy())
    expect(within(p).getByText('Text colour')).toBeTruthy()
    expect(within(p).getByRole('group', { name: 'Align' })).toBeTruthy()
    expect(within(p).getByText('Background')).toBeTruthy()
    expect(within(p).getByRole('button', { name: 'Reset to theme' })).toBeTruthy()
    // Title / Section / Subsection, not markdown-ish levels.
    expect(Array.from(within(p).getByLabelText('Level').options).map((o) => o.text)).toStrictEqual([
      'Title',
      'Section',
      'Subsection',
    ])
  })

  it('lets an empty data block pick a tile, hiding tiles v1 cannot print', () => {
    const { lastReport } = setupRunning(createEmptyReport({ blocks: [{ id: 'd', type: 'data', source: null }] }))
    selectBlock('Data')
    const p = panel()
    expect(within(p).getByLabelText('Ask a question')).toBeTruthy()

    fireEvent.change(within(p).getByTestId('report-builder-dashboard'), { target: { value: 'd1' } })
    const tileOptions = Array.from(within(p).getByTestId('report-builder-tile').options).map((o) => o.text)
    expect(tileOptions).toStrictEqual(['Choose a tile…', 'Accounts by AUM', 'Revenue'])
    expect(within(p).getByText(/1 tile isn’t listed/)).toBeTruthy()

    fireEvent.change(within(p).getByTestId('report-builder-tile'), { target: { value: 't1' } })
    expect(lastReport().blocks[0].source).toMatchObject({
      type: 'tile',
      dashboardId: 'd1',
      tileKey: 't1',
      snapshot: { tileTitle: 'Accounts by AUM', dashboardName: 'Book of business' },
    })
  })

  it('shows a filled data block’s source read-only, with Rows 10/25/50/100 and no styling', () => {
    setupRunning(createEmptyReport({ blocks: [{ id: 'd', type: 'data', source: tileSourceOf('t1') }] }))
    selectBlock('Data')
    const p = panel()
    const source = within(p).getByTestId('report-builder-source')
    expect(within(source).getByText('Book of business')).toBeTruthy()
    expect(within(source).getByText('Accounts by AUM')).toBeTruthy()

    const rows = within(p).getByTestId('report-builder-rows')
    expect(Array.from(rows.options).map((o) => Number(o.value))).toStrictEqual([10, 25, 50, 100])
    expect(rows.value).toBe('25')
    // Not run yet: the order is the tile's, but its column's display name isn't known.
    expect(within(p).getByText(/top rows in the tile’s own order/)).toBeTruthy()

    expect(within(p).queryByText('Align')).toBeNull()
    expect(within(p).queryByText('Background')).toBeNull()
    expect(within(p).queryByRole('button', { name: 'Reset to theme' })).toBeNull()
    expect(within(p).getByRole('group', { name: 'Width' })).toBeTruthy()
  })

  it('has no Rows control for a chart tile — a chart shows its tile as the dashboard does', () => {
    setupRunning(createEmptyReport({ blocks: [{ id: 'd', type: 'data', source: tileSourceOf('t2') }] }))
    selectBlock('Data')
    expect(within(panel()).queryByTestId('report-builder-rows')).toBeNull()
  })
})

describe('line breaks in a heading', () => {
  const withHeading = (text) =>
    createEmptyReport({
      page: { tableOfContents: true },
      blocks: [
        { id: 'h', type: 'heading', text, level: 1 },
        { id: 'p', type: 'text', text: 'All regions grew.' },
      ],
    })

  it('takes one with Shift+Enter, while Enter alone ends editing', () => {
    const { lastReport } = setup(withHeading('Hey'))
    const box = screen.getByRole('textbox', { name: 'Heading' })
    box.focus()

    // Shift+Enter is left to the box, which puts the line break in.
    expect(fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })).toBe(true)
    expect(document.activeElement).toBe(box)
    fireEvent.change(box, { target: { value: 'Hey\nYou' } })
    expect(lastReport().blocks[0].text).toBe('Hey\nYou')

    expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false)
    expect(document.activeElement).not.toBe(box)
    expect(lastReport().blocks[0].text).toBe('Hey\nYou')
  })

  it('says how, under the heading while it’s typed in, and to screen readers', () => {
    setup(withHeading('Hey'))
    const box = screen.getByRole('textbox', { name: 'Heading' })
    const hint = document.getElementById(box.getAttribute('aria-describedby'))
    expect(hint.textContent).toBe('Shift + Enter for a new line')
    expect(hint.getAttribute('aria-hidden')).toBe('true')
    selectBlock('Heading')
    expect(within(panel()).getByText(/Shift \+ Enter starts a new line\./)).toBeTruthy()
  })

  it('names the Return key on a Mac', () => {
    jest.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
    try {
      setup(withHeading('Hey'))
      expect(screen.getByTestId('report-builder-heading-hint').textContent).toBe('Shift + Return for a new line')
    } finally {
      jest.restoreAllMocks()
    }
  })

  it('leaves Enter to an input method that is composing', () => {
    setup(withHeading('Hey'))
    const box = screen.getByRole('textbox', { name: 'Heading' })
    box.focus()
    expect(fireEvent.keyDown(box, { key: 'Enter', isComposing: true })).toBe(true)
    expect(document.activeElement).toBe(box)
  })

  it('prints its lines, and lists it on one line in the contents', async () => {
    const { container } = setup(withHeading('Hey\nYou'))
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))

    await waitFor(() => expect(container.querySelectorAll('.react-autoql-report-builder-page')).toHaveLength(2))
    const [contents, content] = container.querySelectorAll('.react-autoql-report-builder-page')
    expect(within(contents).getByRole('navigation', { name: 'Contents' }).textContent).toContain('Hey You')
    expect(content.querySelector('.react-autoql-report-builder-heading').textContent).toBe('Hey\nYou')
    // The hint is the editor's: never on a printed page.
    expect(content.querySelector('[data-test="report-builder-heading-hint"]')).toBeNull()
  })
})

// jsdom measures nothing, so the panel starts from its own width (15rem, 240px) and may reach 40rem (640px).
describe('the properties panel’s width', () => {
  const KEY = 'react-autoql-report-builder-panel-width'
  const edge = () => screen.getByTestId('report-builder-panel-resizer')
  const drag = (from, to, buttons = 1) => {
    fireEvent.mouseDown(edge(), { button: 0, clientX: from })
    fireEvent.mouseMove(document, { clientX: to, buttons })
  }

  afterEach(() => localStorage.clear())

  it('widens as its edge is dragged left, and remembers the width once let go', () => {
    setup()
    expect(edge().getAttribute('role')).toBe('separator')
    expect(edge().getAttribute('aria-controls')).toBe(panel().id)
    expect(panel().style.width).toBe('')

    drag(1000, 900)
    expect(panel().style.width).toBe('340px')
    expect(edge().getAttribute('aria-valuenow')).toBe('340')
    expect(localStorage.getItem(KEY)).toBeNull()

    fireEvent.mouseUp(document)
    expect(localStorage.getItem(KEY)).toBe('340')
    fireEvent.mouseMove(document, { clientX: 700, buttons: 1 })
    expect(panel().style.width).toBe('340px')
  })

  it('stays between its own width and 40rem', () => {
    setup()
    drag(1000, -3000)
    expect(panel().style.width).toBe('640px')
    fireEvent.mouseUp(document)

    drag(1000, 3000)
    expect(panel().style.width).toBe('240px')
    fireEvent.mouseUp(document)
  })

  it('covers the window only once the edge moves, so a click or double-click still gets through', () => {
    setup()
    const overlay = () => document.querySelector('.react-autoql-report-builder-panel-resize-overlay')
    fireEvent.mouseDown(edge(), { button: 0, clientX: 1000 })
    expect(overlay()).toBeNull()
    fireEvent.mouseUp(document)

    drag(1000, 990)
    expect(overlay()).not.toBeNull()
    expect(edge().hasAttribute('data-dragging')).toBe(true)
    fireEvent.mouseUp(document)
    expect(overlay()).toBeNull()
    expect(edge().hasAttribute('data-dragging')).toBe(false)
  })

  it('ends a drag let go outside the window', () => {
    setup()
    drag(1000, 950)
    fireEvent.mouseMove(document, { clientX: 800, buttons: 0 })
    expect(panel().style.width).toBe('290px')
    expect(localStorage.getItem(KEY)).toBe('290')
    fireEvent.mouseMove(document, { clientX: 700, buttons: 1 })
    expect(panel().style.width).toBe('290px')
  })

  it('resizes from the keyboard, and goes back to its own width on a double-click', () => {
    setup()
    fireEvent.keyDown(edge(), { key: 'ArrowLeft' })
    expect(panel().style.width).toBe('256px')
    fireEvent.keyDown(edge(), { key: 'ArrowLeft', shiftKey: true })
    expect(panel().style.width).toBe('320px')
    fireEvent.keyDown(edge(), { key: 'ArrowRight' })
    expect(panel().style.width).toBe('304px')
    expect(localStorage.getItem(KEY)).toBe('304')
    fireEvent.keyDown(edge(), { key: 'End' })
    expect(panel().style.width).toBe('640px')
    fireEvent.keyDown(edge(), { key: 'Home' })
    expect(panel().style.width).toBe('240px')

    fireEvent.doubleClick(edge())
    expect(panel().style.width).toBe('')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('opens at the width it was left at, and ignores a width it can’t use', () => {
    localStorage.setItem(KEY, '420')
    const first = setup()
    expect(panel().style.width).toBe('420px')
    first.unmount()

    localStorage.setItem(KEY, 'wide')
    const second = setup()
    expect(panel().style.width).toBe('')
    second.unmount()

    const blocked = () => {
      throw new Error('blocked')
    }
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    try {
      setup()
      expect(panel().style.width).toBe('')
      drag(1000, 900)
      fireEvent.mouseUp(document)
      expect(panel().style.width).toBe('340px')
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })

  it('stops following the mouse once the builder is gone', () => {
    const { unmount } = setup()
    const remove = jest.spyOn(document, 'removeEventListener')
    try {
      drag(1000, 900)
      unmount()
      expect(remove).toHaveBeenCalledWith('mousemove', expect.any(Function))
      expect(remove).toHaveBeenCalledWith('mouseup', expect.any(Function))
    } finally {
      remove.mockRestore()
    }
  })
})

describe('hiding the properties panel', () => {
  const KEY = 'react-autoql-report-builder-panel-open'
  const toggle = () => screen.getByTestId('report-builder-panel-toggle')
  const withHeading = () =>
    createEmptyReport({ blocks: [{ id: 'h', type: 'heading', text: 'Revenue', level: 2, width: 'full' }] })

  afterEach(() => window.localStorage.removeItem(KEY))

  it('hides and shows it with the toolbar’s button, remembering which in this browser', () => {
    const { unmount } = setup(withHeading())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(toggle().getAttribute('aria-controls')).toBe(panel().id)

    fireEvent.click(toggle())
    expect(screen.queryByTestId('report-builder-panel')).toBeNull()
    expect(screen.queryByTestId('report-builder-panel-resizer')).toBeNull()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(window.localStorage.getItem(KEY)).toBe('false')

    // A builder opened later starts with it hidden.
    unmount()
    setup(withHeading())
    expect(screen.queryByTestId('report-builder-panel')).toBeNull()

    fireEvent.click(toggle())
    expect(panel()).toBeTruthy()
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  it('stays hidden when a block is selected, until its button shows it', () => {
    setup(withHeading())
    fireEvent.click(toggle())
    selectBlock('Heading')
    expect(screen.queryByTestId('report-builder-panel')).toBeNull()

    fireEvent.click(toggle())
    expect(within(panel()).getByLabelText('Level').value).toBe('2')
  })

  it('has no button in the preview', () => {
    setup(withHeading())
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    expect(screen.queryByTestId('report-builder-panel-toggle')).toBeNull()
  })
})

describe('running a report', () => {
  const report = () =>
    createEmptyReport({
      title: 'Q3 book',
      blocks: [
        { id: 'h', type: 'heading', text: 'Accounts', level: 1 },
        { id: 'a', type: 'data', source: tileSourceOf('t1'), rows: 25 },
        { id: 'b', type: 'data', source: tileSourceOf('t1'), rows: 10 },
      ],
    })

  it('runs every data block as one run, deduped, and shows a cut-off table with its caption and no total', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(100), 30044))
    setupRunning(report())
    expect(screen.getAllByText('Run the report to load this.')).toHaveLength(2)

    fireEvent.click(screen.getByTestId('report-builder-run'))
    await screen.findByText('Top 25 of 30,044 by AUM')

    expect(runQuery).toHaveBeenCalledTimes(1) // two blocks, one tile, one request
    expect(runQuery.mock.calls[0][0]).toMatchObject({
      query: 'aum by account',
      pageSize: 100,
      orders: [{ name: 'aum', sort: 'DESC' }],
      source: 'report_builder.tile',
      enableQueryValidation: false,
      allowSuggestions: false,
    })
    expect(screen.getByText('Top 10 of 30,044 by AUM')).toBeTruthy()
    expect(screen.queryByText('Total')).toBeNull()
    expect(screen.getByText(/^All data as of /)).toBeTruthy()
  })

  it('changes the rows without a re-run', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(100), 30044))
    const { container } = setupRunning(report())
    fireEvent.click(screen.getByTestId('report-builder-run'))
    await screen.findByText('Top 25 of 30,044 by AUM')

    selectBlock('Data', 0)
    expect(within(panel()).getByText(/top rows by AUM — the tile’s own order/)).toBeTruthy()
    expect(within(panel()).getByText(/No total is shown while the table is cut off/)).toBeTruthy()
    fireEvent.change(within(panel()).getByTestId('report-builder-rows'), { target: { value: '50' } })
    await screen.findByText('Top 50 of 30,044 by AUM')
    expect(runQuery).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-block-id="a"]').querySelectorAll('tbody tr[data-row]')).toHaveLength(50)
  })

  it('says a question’s or an unsorted tile’s table shows its first rows only while it’s cut off (RW-375)', async () => {
    const dashboards = [
      {
        id: 'd1',
        name: 'Book of business',
        tiles: [{ i: 'u', title: 'Accounts', query: 'accounts', displayType: 'table' }],
      },
    ]
    const blocks = createEmptyReport({
      blocks: [
        { id: 'q', type: 'data', source: { type: 'query', query: 'aum by account' }, rows: 25 },
        { id: 'u', type: 'data', source: tileSourceOf('u'), rows: 25 },
      ],
    })
    const noteOf = (index) => {
      selectBlock('Data', index)
      return within(panel()).getByText(/A printed page can’t scroll/).textContent
    }

    runQuery.mockResolvedValue(responseOf(rowsOf(100), 30044))
    const cutOff = setupRunning(blocks, { dashboards })
    fireEvent.click(screen.getByTestId('report-builder-run'))
    await waitFor(() => expect(cutOff.container.querySelectorAll('tbody tr[data-row]')).toHaveLength(50))
    expect(noteOf(0)).toContain('Nothing sorts a question’s rows, so these are the first 25 as returned.')
    expect(noteOf(1)).toContain('The tile isn’t sorted, so these are the first 25 rows as returned, not a top 25.')
    cutOff.unmount()

    runQuery.mockResolvedValue(responseOf(rowsOf(9)))
    const whole = setupRunning(blocks, { dashboards })
    fireEvent.click(screen.getByTestId('report-builder-run'))
    await waitFor(() => expect(whole.container.querySelectorAll('tbody tr[data-row]')).toHaveLength(18))
    expect(noteOf(0)).not.toMatch(/first|as returned/)
    expect(noteOf(1)).not.toMatch(/first|not a top/)
  })

  it('totals a complete result, and only then', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(8)))
    setupRunning(report())
    fireEvent.click(screen.getByTestId('report-builder-run'))
    const totals = await screen.findAllByText('Total')
    // Block a shows all 8 rows (complete); block b shows 10-of-8 = all 8 too.
    expect(totals).toHaveLength(2)
    expect(screen.getAllByText('$36,000.00')).toHaveLength(2)
  })

  it('says the template changed when a block would now fetch something else', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(100), 30044))
    const { ref } = setupRunning(report())
    await act(() => ref.current.runReport())

    selectBlock('Data', 0)
    fireEvent.click(within(panel()).getByTestId('report-builder-change-source'))
    fireEvent.keyDown(within(panel()).getByTestId('report-builder-question'), {
      key: 'Enter',
      target: { value: 'aum by advisor' },
    })
    expect(screen.getByText(/template edited since/)).toBeTruthy()
    expect(screen.getByText('Changed since the last run. Run the report to update it.')).toBeTruthy()
  })

  it('resolves runReport() with a summary and reports it to the host', async () => {
    runQuery.mockResolvedValueOnce(responseOf(rowsOf(3)))
    const onRunComplete = jest.fn()
    const { ref } = setupRunning(report(), { onRunComplete })
    let summary
    await act(async () => {
      summary = await ref.current.runReport()
    })
    expect(summary).toMatchObject({ status: 'success' })
    expect(summary.blocks.map((b) => b.blockId).sort()).toStrictEqual(['a', 'b'])
    expect(typeof summary.runAt).toBe('string')
    expect(onRunComplete).toHaveBeenCalledWith(summary)
  })

  it('shows a failed query on its block and finishes the rest of the run', async () => {
    runQuery.mockImplementation((request) =>
      request.query === 'bad question'
        ? Promise.reject({ response: { data: { message: 'That didn’t work' } } })
        : Promise.resolve(responseOf(rowsOf(3))),
    )
    const { ref } = setupRunning(
      createEmptyReport({
        blocks: [
          { id: 'a', type: 'data', source: tileSourceOf('t1') },
          { id: 'q', type: 'data', source: { type: 'query', query: 'bad question' } },
        ],
      }),
    )
    let summary
    await act(async () => {
      summary = await ref.current.runReport()
    })
    expect(summary.status).toBe('partial')
    expect(screen.getByText('That didn’t work')).toBeTruthy()
    expect(screen.getByText('A-1')).toBeTruthy()
  })
})

describe('preview and print', () => {
  const withFrontMatter = () =>
    createEmptyReport({
      title: 'Board pack',
      page: { coverPage: true, tableOfContents: true },
      blocks: [
        { id: 'h', type: 'heading', text: 'Performance', level: 1 },
        { id: 'p', type: 'text', text: 'All regions grew.' },
        { id: 'empty', type: 'heading', text: '   ', level: 2 },
      ],
    })

  it('lays out true pages: cover, contents on its own page, then content with page numbers', async () => {
    const { container } = setup(withFrontMatter())
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))

    await waitFor(() => expect(container.querySelectorAll('.react-autoql-report-builder-page')).toHaveLength(3))
    const pages = container.querySelectorAll('.react-autoql-report-builder-page')
    expect(within(pages[0]).getByText('Board pack')).toBeTruthy()
    expect(within(pages[0]).queryByText(/Page \d of/)).toBeNull() // no furniture on the cover
    const toc = within(pages[1]).getByRole('navigation', { name: 'Contents' })
    expect(within(toc).getByText('Performance')).toBeTruthy()
    expect(within(toc).getByText('3')).toBeTruthy()
    expect(within(pages[2]).getByText('Page 3 of 3')).toBeTruthy()
    expect(within(pages[2]).getByText('All regions grew.')).toBeTruthy()
    expect(screen.getByText('Letter · Portrait · 3 pages')).toBeTruthy()

    fireEvent.click(screen.getByTestId('report-builder-close-preview'))
    expect(container.querySelector('.react-autoql-report-builder-page')).toBeNull()
    expect(screen.getByTestId('report-builder-title').value).toBe('Board pack')
  })

  it('splits a long table across pages, repeating its header, with the caption on the last piece', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(100), 30044))
    const { container, ref } = setupRunning(
      createEmptyReport({ blocks: [{ id: 'a', type: 'data', source: tileSourceOf('t1'), rows: 100 }] }),
    )
    await act(() => ref.current.runReport())
    await act(() => ref.current.openPrintPreview())

    await waitFor(() =>
      expect(container.querySelectorAll('.react-autoql-report-builder-page').length).toBeGreaterThan(1),
    )
    const pages = Array.from(container.querySelectorAll('.react-autoql-report-builder-page'))
    const rowCounts = pages.map((page) => page.querySelectorAll('tbody tr[data-row]').length)
    expect(rowCounts.reduce((a, b) => a + b, 0)).toBe(100)
    pages.forEach((page) => expect(page.querySelectorAll('thead')).toHaveLength(1))
    expect(within(pages[0]).getByText('Continued on the next page')).toBeTruthy()
    expect(within(pages[pages.length - 1]).getByText('Top 100 of 30,044 by AUM')).toBeTruthy()
    expect(container.querySelector('tr[data-total]')).toBeNull()
  })

  it('prints the preview’s pages, opening the preview first', async () => {
    const { ref, container } = setup(withFrontMatter())
    let printed
    await act(async () => {
      printed = await ref.current.print()
    })
    expect(printed).toBe(true)
    expect(printFrame).toHaveBeenCalledTimes(1)
    const { pages, title, orientation } = printFrame.mock.calls[0][0]
    expect(title).toBe('Board pack')
    expect(orientation).toBe('portrait')
    expect(pages).toHaveLength(3)
    expect(Array.from(pages)).toStrictEqual(Array.from(container.querySelectorAll('.react-autoql-report-builder-page')))
  })
})

describe('read-only (readOnly), and a report whose data AutoQL fills in (dataFill)', () => {
  const unanswered = {
    id: 'q',
    type: 'data',
    width: 'full',
    rows: 25,
    source: { type: 'query', query: 'aum by account' },
    askedHere: true,
    capture: { version: 1, displayType: 'table', config: { displayType: 'table' } },
  }
  const fromTemplate = () =>
    createEmptyReport({
      title: 'Quarterly review',
      blocks: [{ id: 'h', type: 'heading', text: 'Accounts', level: 1 }, unanswered],
    })

  it('shows the report as it prints, with nothing that edits it, prints it or goes back to editing', async () => {
    const { container, rerender, spy } = setup(fromTemplate(), { readOnly: true, enableDataBlocks: true })

    await waitFor(() => expect(container.querySelectorAll('.react-autoql-report-builder-page').length).toBe(1))
    expect(screen.getByTestId('report-builder').getAttribute('data-mode')).toBe('preview')
    expect(screen.getByTestId('report-builder-toolbar-heading').textContent).toBe('Quarterly review')
    expect(screen.queryByTestId('report-builder-title')).toBeNull()
    expect(screen.queryByTestId('report-builder-close-preview')).toBeNull()
    expect(screen.queryByTestId('report-builder-print')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Report options' })).toBeNull()
    expect(spy).not.toHaveBeenCalled()

    // Once it's turned off, the editor is back.
    rerender(<Host initial={fromTemplate()} spy={spy} enableDataBlocks readOnly={false} />)
    expect(screen.getByTestId('report-builder-title').value).toBe('Quarterly review')
    expect(screen.getByTestId('report-builder').getAttribute('data-mode')).toBe('edit')
  })

  it('says a template’s data goes in when a report is started from it, and that a filling report waits for it', () => {
    const { rerender, spy } = setup(fromTemplate(), { readOnly: true, dataFill: { state: 'template' } })
    expect(screen.getByText('Your data goes here when a report is started from this template.')).toBeTruthy()

    rerender(<Host initial={fromTemplate()} spy={spy} readOnly dataFill={{ state: 'filling' }} />)
    expect(screen.getByText('Filling in your data…')).toBeTruthy()
  })

  it('says why a block wasn’t filled in, on the page and in the panel, beside its Rerun', () => {
    const dataFill = { state: 'filled', errors: { q: { reason: 'not_confident' } } }
    setup(fromTemplate(), { enableDataBlocks: true, dataFill })

    const why = 'AutoQL wasn’t sure what this question means for your data.'
    expect(screen.getByText(`${why} Rerun asks it again.`)).toBeTruthy()
    selectBlock('Data')
    expect(within(panel()).getByText(why)).toBeTruthy()
    expect(within(panel()).getByTestId('report-builder-rerun')).toBeTruthy()
  })
})

describe('a controlled component', () => {
  it('keeps blocks and fields from a newer version through an edit', () => {
    const { lastReport } = setup(
      createEmptyReport({
        futureField: { keep: true },
        blocks: [
          { id: 'x', type: 'callout', text: 'from the future', tone: 'info' },
          { id: 'h', type: 'heading', text: 'Title', level: 1 },
        ],
      }),
    )
    fireEvent.change(screen.getByTestId('report-builder-title'), { target: { value: 'Renamed' } })
    expect(lastReport()).toMatchObject({
      title: 'Renamed',
      futureField: { keep: true },
      blocks: [{ id: 'x', type: 'callout', text: 'from the future', tone: 'info' }, { id: 'h' }],
    })
  })

  it('never puts query results into the report', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { ref, lastReport } = setupRunning(
      createEmptyReport({ blocks: [{ id: 'a', type: 'data', source: tileSourceOf('t1') }] }),
    )
    await act(() => ref.current.runReport())
    fireEvent.change(screen.getByTestId('report-builder-title'), { target: { value: 'After a run' } })
    expect(JSON.stringify(lastReport())).not.toContain('A-1')
    expect(JSON.parse(JSON.stringify(lastReport()))).toStrictEqual(lastReport())
  })
})

describe('blocks that carry what was captured (the default: no Run report)', () => {
  const { __calls: queryOutputCalls } = require('../../QueryOutput')
  const CAPTURED_AT = new Date(2026, 8, 23, 14, 5).toISOString()
  // As QueryOutput.captureForReport makes it: plain JSON, so no undefined values.
  const captureOf = ({
    rows,
    countRows = rows.length,
    displayType = 'table',
    sort = [],
    columnIndices,
    filters,
    config = {},
    interpretation = 'total aum by account',
  }) => ({
    version: 1,
    capturedAt: CAPTURED_AT,
    displayType,
    data: {
      // Transformed columns, as the answer held them (field, is_visible), with the grouping column.
      columns: COLUMNS.map((col, i) => ({ ...col, field: String(i), is_visible: true, groupable: i === 0 })),
      rows,
      count_rows: countRows,
      interpretation,
    },
    ...(displayType === 'table'
      ? {
          table: {
            sort,
            filtered: !!filters?.length,
            ...(columnIndices ? { columnIndices } : {}),
            ...(filters ? { filters } : {}),
          },
        }
      : {}),
    config: { displayType, ...config },
  })
  const captured = (capture, extra = {}) =>
    createEmptyReport({
      title: 'Captured',
      blocks: [{ id: 'c', type: 'data', source: tileSourceOf('t1'), rows: 25, capture, ...extra }],
    })

  beforeEach(() => queryOutputCalls.splice(0))

  it('shows the captured rows with no Run report, and offers no Data block to insert', () => {
    const { container } = setup(
      captured(captureOf({ rows: rowsOf(30), countRows: 30044, sort: [{ name: 'aum', sort: 'DESC' }] })),
    )
    expect(screen.queryByTestId('report-builder-run')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Data' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Heading' })).toBeTruthy()

    expect(container.querySelectorAll('tbody tr[data-row]')).toHaveLength(25)
    expect(screen.getByText('Top 25 of 30,044 by AUM · As of 23 Sep 2026, 14:05')).toBeTruthy()
    expect(runQuery).not.toHaveBeenCalled()
  })

  it('says what a captured table was filtered to, since the page can’t show the filters', () => {
    setup(
      captured(
        captureOf({
          rows: rowsOf(30),
          countRows: 7672,
          sort: [{ name: 'aum', sort: 'DESC' }],
          filters: [
            { name: 'account', value: 'A-1' },
            { name: 'aum', value: '>5000' },
          ],
        }),
      ),
    )
    expect(
      screen.getByText('Top 25 of 7,672 by AUM · Filtered: Account “A-1”, AUM “>5000” · As of 23 Sep 2026, 14:05'),
    ).toBeTruthy()
  })

  it('keeps the captured column order and hides what was hidden', () => {
    const { container } = setup(captured(captureOf({ rows: rowsOf(3), columnIndices: [1, 0] })))
    const headers = Array.from(container.querySelectorAll('thead th')).map((th) => th.textContent)
    expect(headers).toStrictEqual(['AUM', 'Account'])
  })

  it('totals a capture that holds the whole result', () => {
    setup(captured(captureOf({ rows: rowsOf(8) }), { rows: 10 }))
    expect(screen.getByText('Total')).toBeTruthy()
    expect(screen.getByText('$36,000.00')).toBeTruthy()
  })

  it('still shows what was captured after its tile is removed from the dashboard', () => {
    const report = captured(captureOf({ rows: rowsOf(3) }))
    report.blocks[0].source = { type: 'tile', dashboardId: 'd1', tileKey: 'gone', snapshot: { tileTitle: 'Old tile' } }
    setup(report)
    expect(screen.getByText('A-1')).toBeTruthy()
    expect(screen.queryByText('This tile is no longer on its dashboard.')).toBeNull()
  })

  const interpretationOf = (container) => container.querySelector('.react-autoql-report-builder-interpretation')

  it('shows how the question was read under its answer', () => {
    const { container } = setup(captured(captureOf({ rows: rowsOf(3) })))
    expect(interpretationOf(container).textContent).toBe('Interpreted as total aum by account')
  })

  // A dashboard tile's answer arrives with an empty interpretation. Nothing about it shows on the page (a
  // note there read as if it were part of the report); the panel's note on the setting says why.
  it('shows nothing on the page for an answer without an interpretation', () => {
    const { container } = setup(captured(captureOf({ rows: rowsOf(3), interpretation: '' })))
    expect(interpretationOf(container)).toBeNull()
    expect(container.textContent).not.toMatch(/No interpretation/)
    expect(within(panel()).getByText(/Answers added from a dashboard tile don’t have one yet\./)).toBeTruthy()
  })

  it('says nothing about interpretations once they are turned off', () => {
    const withOne = captured(captureOf({ rows: rowsOf(3) }))
    withOne.page.showInterpretation = false
    const withNone = captured(captureOf({ rows: rowsOf(3), interpretation: '' }))
    withNone.page.showInterpretation = false
    expect(interpretationOf(setup(withOne).container)).toBeNull()
    expect(interpretationOf(setup(withNone).container)).toBeNull()
  })

  it('redraws a captured chart with the settings it was captured with', () => {
    const tableConfig = { stringColumnIndex: 0, numberColumnIndices: [1] }
    const legendFilterConfig = { filteredOutLabels: ['A-2'] }
    setup(
      captured(
        captureOf({
          rows: rowsOf(6),
          displayType: 'column',
          config: { dataConfig: { tableConfig }, legendFilterConfig, chartControls: { showAverageLine: true } },
        }),
      ),
    )
    const props = queryOutputCalls[queryOutputCalls.length - 1]
    expect(props).toMatchObject({
      initialDisplayType: 'column',
      legendFilterConfig,
      initialChartControls: { showAverageLine: true },
      allowDisplayTypeChange: false,
    })
    expect(props.initialTableConfigs.tableConfig).toStrictEqual(tableConfig)
    expect(props.queryResponse.data.data.rows).toHaveLength(6)
    expect(screen.getByText('As of 23 Sep 2026, 14:05')).toBeTruthy()
  })

  it('shows when a block was captured, without a source picker', () => {
    setup(captured(captureOf({ rows: rowsOf(30), countRows: 30044 })))
    selectBlock('Data')
    const p = panel()
    const source = within(p).getByTestId('report-builder-source')
    expect(within(source).getByText('Captured')).toBeTruthy()
    expect(within(source).getByText('23 Sep 2026, 14:05')).toBeTruthy()
    expect(within(p).queryByTestId('report-builder-change-source')).toBeNull()
    expect(within(p).queryByLabelText('Ask a question')).toBeNull()
    expect(within(p).getByTestId('report-builder-rows')).toBeTruthy()
  })

  it('says a captured table keeps the order it was sorted in, whatever its source', () => {
    const report = captured(captureOf({ rows: rowsOf(30), countRows: 180, sort: [{ name: 'aum', sort: 'DESC' }] }))
    report.blocks[0].source = { type: 'query', query: 'aum by account' }
    setup(report)
    selectBlock('Data')
    const note = within(panel()).getByText(/A printed page can’t scroll/)
    expect(note.textContent).toContain('These are the top rows by AUM, sorted as the table was when it was added.')
    expect(note.textContent).not.toContain('Nothing sorts a question’s rows')
  })

  it('says an unsorted capture shows its first rows, not a top N', () => {
    setup(captured(captureOf({ rows: rowsOf(30), countRows: 180 })))
    selectBlock('Data')
    expect(within(panel()).getByText(/The table wasn’t sorted when it was added/).textContent).toContain(
      'these are its first 25 rows, not a top 25',
    )
  })

  it('says nothing of first rows when a capture shows every row (RW-375)', () => {
    setup(captured(captureOf({ rows: rowsOf(9), countRows: 9 })))
    selectBlock('Data')
    const rows = within(panel()).getByTestId('report-builder-rows')
    expect(rows.selectedOptions[0].textContent).toBe('All 9 rows')
    expect(within(panel()).getByText(/A printed page can’t scroll/).textContent).not.toMatch(/first|not a top/)
  })

  it('shows every captured row once Rows asks for them', () => {
    const { container } = setup(captured(captureOf({ rows: rowsOf(100), countRows: 180 })))
    selectBlock('Data')
    fireEvent.change(within(panel()).getByTestId('report-builder-rows'), { target: { value: '100' } })
    expect(container.querySelectorAll('tbody tr[data-row]')).toHaveLength(100)
  })

  it('shows a capture as another chart or as a table, redrawn from what it keeps', () => {
    const { container, lastReport } = setup(captured(captureOf({ rows: rowsOf(6), displayType: 'column' })))
    selectBlock('Data')
    const showAs = within(panel()).getByRole('group', { name: 'Show as' })
    expect(
      within(showAs)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Table', 'Column Chart', 'Bar Chart', 'Line Chart', 'Pie Chart', 'Histogram'])
    expect(within(showAs).getByRole('button', { name: 'Column Chart' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(showAs).getByRole('button', { name: 'Bar Chart' }))
    expect(lastReport().blocks[0].displayType).toBe('bar')
    expect(queryOutputCalls[queryOutputCalls.length - 1]).toMatchObject({
      initialDisplayType: 'bar',
      allowDisplayTypeChange: false,
    })
    expect(queryOutputCalls[queryOutputCalls.length - 1].queryResponse.data.data.rows).toHaveLength(6)

    fireEvent.click(within(panel()).getByRole('button', { name: 'Table' }))
    expect(lastReport().blocks[0].displayType).toBe('table')
    expect(container.querySelectorAll('tbody tr[data-row]')).toHaveLength(6)
  })

  it('says a chart of a cut-off table draws only the rows the block keeps', () => {
    const capture = captureOf({ rows: rowsOf(30), countRows: 30044, sort: [{ name: 'aum', sort: 'DESC' }] })
    setup(captured(capture, { displayType: 'column' }))
    expect(screen.getByText('Top 30 of 30,044 by AUM · As of 23 Sep 2026, 14:05')).toBeTruthy()
    selectBlock('Data')
    expect(within(panel()).getByText('The chart draws the 30 rows this block keeps, not all 30,044.')).toBeTruthy()
  })

  it('draws a capture as it was captured when the chosen chart doesn’t fit its data', () => {
    setup(captured(captureOf({ rows: rowsOf(6), displayType: 'column' }), { displayType: 'scatterplot' }))
    expect(queryOutputCalls[queryOutputCalls.length - 1]).toMatchObject({ initialDisplayType: 'column' })
  })

  describe('changing a chart’s axes', () => {
    const CAPTURED_AXES = { stringColumnIndex: 0, numberColumnIndex: 1, numberColumnIndices: [1] }
    // As the chart reports them: the axes, a pivot config (empty when the data can't pivot) and overrides.
    const reported = (tableConfig) => ({ tableConfig, pivotTableConfig: {}, columnOverrides: {} })
    const CHOSEN = {
      tableConfig: { stringColumnIndex: 1, numberColumnIndex: 0, numberColumnIndices: [0] },
      columnOverrides: {},
    }
    // As captureForReport keeps it: an undefined pivot config drops out of the JSON, the overrides stay.
    const chartCapture = () =>
      captureOf({
        rows: rowsOf(6),
        displayType: 'column',
        config: { dataConfig: { tableConfig: CAPTURED_AXES, columnOverrides: {} } },
      })
    const chartProps = () => queryOutputCalls[queryOutputCalls.length - 1]
    const chartBox = (container) => container.querySelector('.react-autoql-report-builder-chart')

    it('turns on the chart’s axis selectors in the editor, and keeps what’s chosen with them', () => {
      const { container, lastReport } = setup(captured(chartCapture()))
      expect(chartProps()).toMatchObject({ enableDynamicCharting: true, allowDisplayTypeChange: false })
      expect(chartProps().initialTableConfigs.tableConfig).toMatchObject(CAPTURED_AXES)
      expect(chartBox(container).hasAttribute('data-editable')).toBe(true)

      // What the chart reports on its own, working out its first layout, isn't kept.
      act(() => chartProps().onTableConfigChange(reported({ ...CAPTURED_AXES, numberColumnIndices2: [] })))
      expect(lastReport()).toBeUndefined()

      // What it reports once it's been used is, without an empty pivot config (it would drop the axes on load).
      fireEvent.mouseDown(chartBox(container))
      act(() => chartProps().onTableConfigChange(reported(CHOSEN.tableConfig)))
      expect(lastReport().blocks[0].dataConfig).toStrictEqual(CHOSEN)
      expect(chartProps().initialTableConfigs.tableConfig).toMatchObject(CHOSEN.tableConfig)

      selectBlock('Data')
      expect(within(panel()).getByText(/Click an axis title on the chart/)).toBeTruthy()
    })

    it('keeps an aggregation chosen there too, but not a report of what the block already has', () => {
      const { container, spy, lastReport } = setup(captured(chartCapture()))
      fireEvent.mouseDown(chartBox(container))
      act(() => chartProps().onTableConfigChange(reported(CAPTURED_AXES)))
      expect(spy).not.toHaveBeenCalled()

      act(() => chartProps().onAggConfigChange({ aum: 'avg' }))
      expect(lastReport().blocks[0].aggConfig).toStrictEqual({ aum: 'avg' })
      expect(chartProps().initialAggConfig).toStrictEqual({ aum: 'avg' })
    })

    it('prints with the axes chosen, and has no selectors in the preview', async () => {
      const { container } = setup(captured(chartCapture(), { dataConfig: CHOSEN }))
      expect(chartProps().initialTableConfigs.tableConfig).toMatchObject(CHOSEN.tableConfig)

      queryOutputCalls.splice(0)
      fireEvent.click(screen.getByTestId('report-builder-open-preview'))
      await waitFor(() => expect(container.querySelector('.react-autoql-report-builder-page')).not.toBeNull())
      expect(queryOutputCalls.length).toBeGreaterThan(0)
      queryOutputCalls.forEach((props) => {
        expect(props.enableDynamicCharting).toBe(false)
        expect(props.onTableConfigChange).toBeUndefined()
        expect(props.initialTableConfigs.tableConfig).toMatchObject(CHOSEN.tableConfig)
      })
      expect(container.querySelector('.react-autoql-report-builder-page [data-editable]')).toBeNull()
    })
  })

  it('says how to add data to a block that has none, rather than offering to run it', () => {
    setup(createEmptyReport({ blocks: [{ id: 'd', type: 'data', source: tileSourceOf('t1') }] }))
    expect(screen.getByText(/No data was kept for this block/)).toBeTruthy()
    expect(screen.queryByText('Run the report to load this.')).toBeNull()
  })

  it('prints no single data time, since each block carries its own', async () => {
    const { container } = setup(captured(captureOf({ rows: rowsOf(3) })))
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(container.querySelector('.react-autoql-report-builder-page')).not.toBeNull())
    const footer = container.querySelector('.react-autoql-report-builder-running-footer')
    expect(footer.textContent).toMatch(/^Generated /)
    expect(footer.textContent).not.toMatch(/Data as of|Not yet run/)
  })

  it('keeps the capture as plain JSON in the report', () => {
    const { lastReport } = setup(captured(captureOf({ rows: rowsOf(3) })))
    fireEvent.change(screen.getByTestId('report-builder-title'), { target: { value: 'Renamed' } })
    const saved = lastReport()
    expect(saved.blocks[0].capture.data.rows).toHaveLength(3)
    expect(JSON.parse(JSON.stringify(saved))).toStrictEqual(saved)
  })
})

describe('Data blocks made in the builder (enableDataBlocks)', () => {
  const deferred = () => {
    let resolve
    let reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  // A tile block as the host's picker makes it: the tile as its source, what it showed as its capture.
  const pickedBlock = (id, tileKey, rows) => ({
    id,
    type: 'data',
    width: 'full',
    rows: 25,
    source: tileSourceOf(tileKey),
    capture: {
      version: 1,
      capturedAt: new Date(2026, 8, 29, 13, 0).toISOString(),
      displayType: 'table',
      data: { columns: COLUMNS, rows: rowsOf(rows), count_rows: rows },
      table: { sort: [], filtered: false },
      config: { displayType: 'table' },
    },
  })

  const EMPTY = { id: 'e', type: 'data', source: null, rows: 25, width: 'full' }
  const around = (block) =>
    createEmptyReport({
      blocks: [
        { id: 'a', type: 'heading', text: 'Before', level: 2, width: 'full' },
        block,
        { id: 'z', type: 'heading', text: 'After', level: 2, width: 'full' },
      ],
    })

  const setupPicking = (initial, props = {}) =>
    setup(initial, { enableDataBlocks: true, pickDashboardTiles: jest.fn(() => null), ...props })

  it('offers a Data block, described by what can fill it', () => {
    const { unmount } = setup(createEmptyReport(), { enableDataBlocks: true })
    expect(screen.getByRole('button', { name: 'Data' })).toBeTruthy()
    expect(screen.getByText(/a question you ask here, or an answer added with/)).toBeTruthy()
    unmount()

    setupPicking()
    expect(screen.getByText(/a question you ask here, dashboard tiles you pick, or an answer/)).toBeTruthy()
  })

  it('inserts an empty Data block that asks a question or picks tiles, on the page and in the panel', () => {
    const { lastReport } = setupPicking()
    fireEvent.click(screen.getByRole('button', { name: 'Data' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/ask a question, or pick dashboard tiles/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Insert block' }))

    expect(lastReport().blocks).toMatchObject([{ type: 'data', source: null }])
    expect(screen.getByTestId('report-builder-ask')).toBeTruthy()
    expect(screen.getByTestId('report-builder-pick-tiles').textContent).toBe('Pick dashboard tiles…')
    expect(within(panel()).getByTestId('report-builder-question')).toBeTruthy()
    expect(within(panel()).getByTestId('report-builder-panel-pick-tiles')).toBeTruthy()
    expect(within(panel()).getByText(/Each tile you pick becomes a Data block of its own/)).toBeTruthy()
  })

  it('asks without a tile picker, too', () => {
    setup(createEmptyReport({ blocks: [EMPTY] }), { enableDataBlocks: true })
    expect(screen.getByTestId('report-builder-ask')).toBeTruthy()
    expect(screen.queryByTestId('report-builder-pick-tiles')).toBeNull()
  })

  it('puts the picked tiles in the empty block’s place, in order, and selects the first', async () => {
    const pick = deferred()
    const pickDashboardTiles = jest.fn(() => pick.promise)
    const { lastReport } = setupPicking(around(EMPTY), { pickDashboardTiles })

    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    expect(pickDashboardTiles).toHaveBeenCalledTimes(1)

    await act(async () => pick.resolve([pickedBlock('p1', 't1', 3), pickedBlock('p2', 't2', 4)]))

    await waitFor(() => expect(lastReport().blocks.map((block) => block.id)).toStrictEqual(['a', 'p1', 'p2', 'z']))
    expect(lastReport().blocks[1]).toMatchObject({ type: 'data', source: tileSourceOf('t1') })
    expect(lastReport().blocks[1].capture.data.rows).toHaveLength(3)
    // The first picked block is selected: the panel shows what it captured.
    expect(within(panel()).getByText('Captured')).toBeTruthy()
  })

  it('asks the host once while its picker is open', async () => {
    const pick = deferred()
    const pickDashboardTiles = jest.fn(() => pick.promise)
    setupPicking(around(EMPTY), { pickDashboardTiles })

    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    const button = await screen.findByText('Picking tiles…')
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(pickDashboardTiles).toHaveBeenCalledTimes(1)

    await act(async () => pick.resolve(null))
    await waitFor(() => expect(screen.getByTestId('report-builder-pick-tiles').disabled).toBe(false))
  })

  it('leaves the block as it is when the picker closes with nothing', async () => {
    const pick = deferred()
    const { spy } = setupPicking(around(EMPTY), { pickDashboardTiles: () => pick.promise })
    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    await act(async () => pick.resolve([]))
    await waitFor(() =>
      expect(screen.getByTestId('report-builder-pick-tiles').textContent).toBe('Pick dashboard tiles…'),
    )
    expect(spy).not.toHaveBeenCalled()
  })

  it('drops the tiles when the block was deleted while picking', async () => {
    const pick = deferred()
    const { lastReport } = setupPicking(around(EMPTY), { pickDashboardTiles: () => pick.promise })
    selectBlock('Data')
    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(lastReport().blocks.map((block) => block.id)).toStrictEqual(['a', 'z'])

    await act(async () => pick.resolve([pickedBlock('p1', 't1', 3)]))
    expect(lastReport().blocks.map((block) => block.id)).toStrictEqual(['a', 'z'])
  })

  it('does nothing once the builder has gone away', async () => {
    const pick = deferred()
    const { spy, unmount } = setupPicking(around(EMPTY), { pickDashboardTiles: () => pick.promise })
    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    unmount()
    await act(async () => pick.resolve([pickedBlock('p1', 't1', 3)]))
    expect(spy).not.toHaveBeenCalled()
  })

  it('reports a picker that failed, and keeps the block', async () => {
    const pick = deferred()
    const onErrorCallback = jest.fn()
    const { spy } = setupPicking(around(EMPTY), { pickDashboardTiles: () => pick.promise, onErrorCallback })
    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    const error = new Error('no dashboards')
    await act(async () => pick.reject(error))
    await waitFor(() => expect(onErrorCallback).toHaveBeenCalledWith(error))
    expect(spy).not.toHaveBeenCalled()
    expect(screen.getByTestId('report-builder-pick-tiles').disabled).toBe(false)
  })

  it('builds on what it last emitted when the host passes it back late', async () => {
    // A host that applies each change only when told to.
    let flush = () => {}
    const spy = jest.fn()
    const LateHost = ({ initial, ...props }) => {
      const [report, setReport] = React.useState(initial)
      flush = () => setReport(spy.mock.calls[spy.mock.calls.length - 1][0])
      return <ReportBuilder authentication={AUTH} dashboards={DASHBOARDS} report={report} onChange={spy} {...props} />
    }
    const pick = deferred()
    render(<LateHost initial={around(EMPTY)} enableDataBlocks pickDashboardTiles={() => pick.promise} />)

    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    fireEvent.change(screen.getByTestId('report-builder-title'), { target: { value: 'Q3 review' } })
    await act(async () => pick.resolve([pickedBlock('p1', 't1', 3)]))

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2))
    const last = spy.mock.calls[1][0]
    expect(last.title).toBe('Q3 review')
    expect(last.blocks.map((block) => block.id)).toStrictEqual(['a', 'p1', 'z'])
    act(() => flush())
  })

  it('gives a picked block a new id when it would clash with one in the report', async () => {
    const pick = deferred()
    const { lastReport } = setupPicking(around(EMPTY), { pickDashboardTiles: () => pick.promise })
    fireEvent.click(screen.getByTestId('report-builder-pick-tiles'))
    await act(async () => pick.resolve([pickedBlock('a', 't1', 3), pickedBlock('a', 't2', 2)]))
    await waitFor(() => expect(lastReport().blocks).toHaveLength(4))
    const ids = lastReport().blocks.map((block) => block.id)
    expect(new Set(ids).size).toBe(4)
    expect(ids[0]).toBe('a')
  })

  it('keeps running reports’ own Data block when both are on', () => {
    setup(createEmptyReport({ blocks: [EMPTY] }), {
      enableRunReport: true,
      enableDataBlocks: true,
      pickDashboardTiles: jest.fn(),
    })
    expect(screen.queryByTestId('report-builder-pick-tiles')).toBeNull()
    expect(screen.queryByTestId('report-builder-ask')).toBeNull()
    expect(screen.getByPlaceholderText('Type a query in your own words')).toBeTruthy()
  })
})

describe('questions asked in the builder (enableDataBlocks)', () => {
  const EMPTY = { id: 'e', type: 'data', source: null, rows: 25, width: 'full' }
  const captureOfRows = (n) => ({
    version: 1,
    capturedAt: new Date(2026, 8, 29, 13, 0).toISOString(),
    displayType: 'table',
    data: { columns: COLUMNS, rows: rowsOf(n), count_rows: n },
    table: { sort: [], filtered: false },
    config: { displayType: 'table' },
  })
  const ASKED = {
    id: 'q',
    type: 'data',
    width: 'full',
    rows: 25,
    source: { type: 'query', query: 'aum by account' },
    capture: captureOfRows(2),
    askedHere: true,
  }

  // An answer added with "Add to Report…" from the Query view, kept with how it was asked there (RW-409): by default
  // without a filter lock, and shaped by nothing there but its question.
  const QUERY_VIEW = { sessionFilterLocks: [], filtered: false, columnsChanged: false }
  const addedAnswer = (id, askedWith = QUERY_VIEW) => ({
    ...ASKED,
    id,
    askedHere: undefined,
    capture: { ...captureOfRows(2), askedWith },
  })

  const setupAsking = (initial, props = {}) => setup(initial, { enableDataBlocks: true, ...props })
  const ask = (text) => {
    const input = screen.getByTestId('report-builder-ask')
    fireEvent.change(input, { target: { value: text } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('asks a question once and keeps the answer, marked as asked here', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { lastReport } = setupAsking(createEmptyReport({ blocks: [EMPTY] }))

    ask('aum by account')
    // Loading dots where the question box was; what it's asking is still read out.
    const asking = screen.getByRole('status')
    expect(within(asking).getByTestId('loading-dots')).toBeTruthy()
    expect(within(asking).getByText('Asking “aum by account”…').className).toBe('react-autoql-report-builder-sr-only')
    expect(screen.queryByTestId('report-builder-ask')).toBeNull()

    await waitFor(() =>
      expect(lastReport()?.blocks[0]).toMatchObject({
        id: 'e',
        type: 'data',
        source: { type: 'query', query: 'aum by account' },
        askedHere: true,
        // Three rows fit the smallest option, so the block prints them all.
        rows: 10,
      }),
    )
    expect(runQuery).toHaveBeenCalledTimes(1)
    expect(runQuery.mock.calls[0][0]).toMatchObject({
      query: 'aum by account',
      source: 'report_builder.question',
      pageSize: 2000,
    })
    expect(lastReport().blocks[0].capture.data.rows).toHaveLength(3)
    expect(JSON.parse(JSON.stringify(lastReport()))).toStrictEqual(lastReport())
    expect(screen.getByText('“aum by account”')).toBeTruthy()
  })

  it('asks from the panel as well', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { lastReport } = setupAsking(createEmptyReport({ blocks: [EMPTY] }))
    selectBlock('Data')
    const box = within(panel()).getByTestId('report-builder-question')
    fireEvent.change(box, { target: { value: 'aum by account' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(lastReport()?.blocks[0].askedHere).toBe(true))
  })

  it('keeps a question that failed in the block, with why, to be asked again', async () => {
    runQuery.mockRejectedValue({ data: { message: 'The query timed out.', reference_id: '1.1.504' } })
    const { spy } = setupAsking(createEmptyReport({ blocks: [EMPTY] }))

    ask('aum by account')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('That question didn’t run. The query timed out.')
    expect(screen.getByTestId('report-builder-ask').value).toBe('aum by account')
    expect(spy).not.toHaveBeenCalled()

    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    ask('aum by account')
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
  })

  it('reruns a question, one added from the Query view too, keeping how the block is shown', async () => {
    // An answer added with "Add to Report…" from the Query view: a question, not marked as asked here (RW-409).
    const added = addedAnswer('x')
    const tile = { ...ASKED, id: 't', source: tileSourceOf('t1'), askedHere: undefined }
    const axes = { tableConfig: { stringColumnIndex: 0, numberColumnIndices: [1] } }
    const { lastReport } = setupAsking(
      createEmptyReport({ blocks: [{ ...ASKED, rows: 50, dataConfig: axes }, added, tile] }),
    )

    // A dashboard tile's block keeps what its dashboard showed.
    selectBlock('Data', 2)
    expect(within(panel()).queryByTestId('report-builder-rerun')).toBeNull()

    selectBlock('Data', 0)
    runQuery.mockResolvedValue(responseOf(rowsOf(5)))
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    expect(within(panel()).getByTestId('report-builder-rerun').textContent).toBe('Asking again…')

    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(5))
    expect(runQuery.mock.calls[0][0]).toMatchObject({ query: 'aum by account' })
    expect(lastReport().blocks[0]).toMatchObject({ id: 'q', rows: 50, askedHere: true, dataConfig: axes })
    expect(within(panel()).getByTestId('report-builder-rerun').textContent).toBe('Rerun')

    selectBlock('Data', 1)
    runQuery.mockResolvedValue(responseOf(rowsOf(4)))
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    await waitFor(() => expect(lastReport()?.blocks[1].capture.data.rows).toHaveLength(4))
    expect(runQuery).toHaveBeenCalledTimes(2)
    // Its answer is asked here now: what was kept of how the Query view asked the one before goes.
    expect(lastReport().blocks[1]).toMatchObject({
      id: 'x',
      source: { type: 'query', query: 'aum by account' },
      askedHere: true,
    })
    expect(lastReport().blocks[1].capture).not.toHaveProperty('askedWith')
    expect(lastReport().blocks[2].capture.data.rows).toHaveLength(2)
  })

  it('doesn’t rerun an answer the Query view showed more of than its question, and says why (RW-409)', () => {
    // Filtered there (or drilled into), given other columns there, and added before how it was asked was kept.
    const filtered = addedAnswer('f', { ...QUERY_VIEW, filtered: true })
    const columns = addedAnswer('c', { ...QUERY_VIEW, columnsChanged: true })
    const older = { ...ASKED, id: 'o', askedHere: undefined }
    setupAsking(createEmptyReport({ blocks: [filtered, columns, older] }))

    const shaped = /Rerun asks only its question, and in the Query view it was filtered, drilled into or given other/
    ;[
      [0, shaped],
      [1, shaped],
      [2, /it was added before reports kept the filter lock it was asked with/],
    ].forEach(([index, why]) => {
      selectBlock('Data', index)
      expect(within(panel()).queryByTestId('report-builder-rerun')).toBeNull()
      expect(within(panel()).getByText(/what the answer showed when it was added/)).toBeTruthy()
      expect(within(panel()).getByText(why)).toBeTruthy()
    })
    // Nor does Rerun all ask them.
    expect(screen.queryByTestId('report-builder-rerun-all')).toBeNull()
    fireEvent.click(screen.getByTestId('report-builder-options'))
    expect(screen.queryByRole('menuitem', { name: 'Rerun all' })).toBeNull()
  })

  it('reruns in the block’s table and chart settings, asking in the order its table is sorted by', async () => {
    const sorted = [{ name: 'aum', sort: 'DESC' }]
    const capture = {
      ...captureOfRows(2),
      table: { columnIndices: [1, 0], sort: sorted, filtered: false },
      config: {
        displayType: 'table',
        columnVisibility: { account: true, aum: true },
        dataConfig: { tableConfig: { stringColumnIndex: 0, numberColumnIndices: [1] } },
      },
    }
    const { lastReport } = setupAsking(createEmptyReport({ blocks: [{ ...ASKED, capture }] }))

    selectBlock('Data')
    runQuery.mockResolvedValue(responseOf(rowsOf(4)))
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))

    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(4))
    expect(runQuery.mock.calls[0][0]).toMatchObject({ query: 'aum by account', orders: sorted })
    expect(lastReport().blocks[0].capture).toMatchObject({
      displayType: 'table',
      table: { columnIndices: [1, 0], sort: sorted, filtered: false },
      config: { displayType: 'table', dataConfig: capture.config.dataConfig, orders: sorted },
    })
  })

  it('offers Rerun on a question with no answer yet, as a report made from a template has', async () => {
    // A template keeps how the block is shown, but no answer.
    const unanswered = {
      ...ASKED,
      capture: { version: 1, displayType: 'table', config: { displayType: 'table', columnVisibility: { aum: false } } },
    }
    const { lastReport } = setupAsking(createEmptyReport({ blocks: [unanswered] }))
    expect(screen.getByText('No answer yet. Rerun asks the question.')).toBeTruthy()

    selectBlock('Data')
    expect(within(panel()).getByText(/has its question and how to show the answer, but no answer yet/)).toBeTruthy()
    expect(within(panel()).queryByText(/Data blocks come from/)).toBeNull()
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))

    await waitFor(() => expect(lastReport()?.blocks[0].capture.data?.rows).toHaveLength(3))
    expect(lastReport().blocks[0].capture.config.columnVisibility).toStrictEqual({ account: true, aum: false })
    expect(lastReport().blocks[0].rows).toBe(25)
  })

  describe('Rerun all', () => {
    // As a report made from a template has them: questions, and how each is shown, but no answers.
    const unanswered = (id, query = `question ${id}`) => ({
      id,
      type: 'data',
      width: 'full',
      rows: 25,
      source: { type: 'query', query },
      askedHere: true,
      capture: { version: 1, displayType: 'table', config: { displayType: 'table', columnVisibility: { aum: false } } },
    })
    const bar = () => screen.queryByTestId('report-builder-rerun-all')
    // Answers that come when told to, and stop when their request is.
    const answers = () => {
      const waiting = []
      runQuery.mockImplementation(
        (request) =>
          new Promise((resolve, reject) => {
            waiting.push({ query: request.query, resolve, reject })
            request.cancelToken?.addEventListener?.('abort', () => reject(new Error('canceled')))
          }),
      )
      return waiting
    }

    it('asks every question in the report again, three at a time, each kept as its block is set up', async () => {
      const waiting = answers()
      // An answer added from the Query view is asked again too (RW-409); a dashboard tile's block isn't.
      const added = addedAnswer('x')
      const tile = { ...ASKED, id: 't', source: tileSourceOf('t1'), askedHere: undefined }
      const { lastReport } = setupAsking(
        createEmptyReport({
          blocks: [unanswered('a'), unanswered('b'), added, unanswered('c'), tile, unanswered('d')],
        }),
      )
      expect(bar()?.textContent).toContain('4 blocks have no answer yet.')

      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
      expect(waiting.map((w) => w.query)).toEqual(['question a', 'question b', 'aum by account'])
      expect(bar()?.textContent).toContain('Rerunning: 0 of 5 done…')

      await act(async () => waiting[0].resolve(responseOf(rowsOf(2))))
      expect(waiting.map((w) => w.query)).toEqual(['question a', 'question b', 'aum by account', 'question c'])
      expect(bar()?.textContent).toContain('Rerunning: 1 of 5 done…')
      await act(async () => waiting.slice(1).forEach((w) => w.resolve(responseOf(rowsOf(3)))))
      await waitFor(() => expect(waiting.map((w) => w.query)).toContain('question d'))
      await act(async () => waiting[4].resolve(responseOf(rowsOf(3))))

      await waitFor(() => expect(bar()).toBeNull())
      const blocks = lastReport().blocks
      expect(blocks.filter((block) => block.capture?.data).map((block) => block.id)).toEqual([
        'a',
        'b',
        'x',
        'c',
        't',
        'd',
      ])
      expect(blocks[0].capture.config.columnVisibility).toStrictEqual({ account: true, aum: false })
      expect(runQuery).toHaveBeenCalledTimes(5)
      // The Query view's answer is asked again; the tile's block is as it was.
      expect(blocks[2].capture.data.rows).toHaveLength(3)
      expect(blocks[4].capture.data.rows).toHaveLength(2)
      // All as of when Rerun all started.
      const asked = blocks.filter((block) => block.source?.type === 'query')
      expect(new Set(asked.map((block) => block.capture.capturedAt)).size).toBe(1)
    })

    it('is in Report options too, for questions that have answers already', async () => {
      runQuery.mockResolvedValue(responseOf(rowsOf(5)))
      const { lastReport } = setupAsking(createEmptyReport({ blocks: [ASKED] }))
      expect(bar()).toBeNull()

      fireEvent.click(screen.getByTestId('report-builder-options'))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rerun all' }))
      await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(5))
      expect(runQuery).toHaveBeenCalledTimes(1)
    })

    it('stops what’s on its way, and asks nothing more', async () => {
      const waiting = answers()
      const { spy } = setupAsking(createEmptyReport({ blocks: ['a', 'b', 'c', 'd'].map((id) => unanswered(id)) }))
      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
      expect(waiting).toHaveLength(3)

      await act(async () => fireEvent.click(screen.getByTestId('report-builder-rerun-all-stop')))
      expect(bar()?.textContent).toContain('4 blocks have no answer yet.')
      expect(waiting).toHaveLength(3)
      expect(spy).not.toHaveBeenCalled()
    })

    it('leaves a block already being rerun on its own to that Rerun, Stop and all, and doesn’t count it as rerun', async () => {
      const waiting = answers()
      setupAsking(createEmptyReport({ blocks: [unanswered('a'), unanswered('b'), unanswered('c')] }))
      // The first block's own Rerun, on its way.
      selectBlock('Data', 0)
      fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
      expect(waiting.map((w) => w.query)).toEqual(['question a'])

      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
      expect(waiting.map((w) => w.query)).toEqual(['question a', 'question b', 'question c'])
      // Stopping Rerun all leaves that Rerun be.
      await act(async () => fireEvent.click(screen.getByTestId('report-builder-rerun-all-stop')))
      expect(within(panel()).getByTestId('report-builder-rerun').textContent).toBe('Asking again…')
    })

    it('says a block it didn’t rerun wasn’t, rather than that all of them were', async () => {
      const waiting = answers()
      setupAsking(createEmptyReport({ blocks: [unanswered('a'), unanswered('b')] }))
      selectBlock('Data', 0)
      fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))

      await act(async () => waiting[1].resolve(responseOf(rowsOf(2))))
      await waitFor(() => expect(bar()?.textContent).toContain('1 of 2 blocks didn’t answer.'))
    })

    it('says how many didn’t answer, until that’s dismissed', async () => {
      runQuery.mockImplementation((request) =>
        request.query === 'question b'
          ? Promise.reject({ data: { message: 'The query timed out.', reference_id: '1.1.504' } })
          : Promise.resolve(responseOf(rowsOf(2))),
      )
      setupAsking(createEmptyReport({ blocks: [unanswered('a'), unanswered('b')] }))
      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))

      await waitFor(() => expect(bar()?.textContent).toContain('1 of 2 blocks didn’t answer. Select one to see why.'))
      fireEvent.click(screen.getByTestId('report-builder-rerun-all-dismiss'))
      expect(bar()?.textContent).toContain('1 block has no answer yet.')
    })

    it('isn’t offered without data blocks, nor while the report is read-only', () => {
      const report = createEmptyReport({ blocks: [unanswered('a')] })
      const { unmount } = setup(report)
      expect(bar()).toBeNull()
      unmount()
      setupAsking(report, { readOnly: true })
      expect(bar()).toBeNull()
    })

    it('asks a question kept with no answer and not marked as asked here, as a report saved running has (RW-409)', async () => {
      runQuery.mockResolvedValue(responseOf(rowsOf(3)))
      // Saved while Run report was on (enableRunReport), which keeps no answer, or by an older builder.
      const saved = {
        id: 'r',
        type: 'data',
        width: 'full',
        rows: 25,
        source: { type: 'query', query: 'aum by account' },
      }
      const { lastReport } = setupAsking(createEmptyReport({ blocks: [saved] }))
      expect(screen.getByText('No answer yet. Rerun asks the question.')).toBeTruthy()
      expect(bar()?.textContent).toContain('1 block has no answer yet.')
      selectBlock('Data')
      expect(within(panel()).getByText(/has its question and how to show the answer, but no answer yet/)).toBeTruthy()

      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
      await waitFor(() => expect(lastReport()?.blocks[0].capture?.data?.rows).toHaveLength(3))
      expect(runQuery.mock.calls[0][0]).toMatchObject({ query: 'aum by account' })
      expect(lastReport().blocks[0].askedHere).toBe(true)
      await waitFor(() => expect(bar()).toBeNull())
    })

    it('doesn’t count a question cleared while it was asked as one that didn’t answer', async () => {
      const waiting = answers()
      const { ref, lastReport } = setupAsking(createEmptyReport({ blocks: [unanswered('a'), unanswered('b')] }))
      fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
      expect(waiting.map((w) => w.query)).toEqual(['question a', 'question b'])
      // The second block's question goes while it's asked (an undo, or the host, say).
      act(() => ref.current.change(updateBlock(ref.current.getLatestReport(), 'b', { source: null })))

      await act(async () => waiting.forEach((w) => w.resolve(responseOf(rowsOf(2)))))
      await waitFor(() => expect(lastReport()?.blocks[0].capture.data?.rows).toHaveLength(2))
      expect(lastReport().blocks[1].capture.data).toBeUndefined()
      expect(bar()).toBeNull()
    })
  })

  it('says on paper that a question has no answer yet, without offering Rerun there', () => {
    const unanswered = { ...ASKED, capture: { version: 1, displayType: 'table', config: { displayType: 'table' } } }
    setupAsking(createEmptyReport({ blocks: [unanswered] }))
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))

    const preview = screen.getByTestId('report-builder-preview')
    expect(within(preview).getAllByText('No answer yet.').length).toBeGreaterThan(0)
    expect(within(preview).queryAllByText('No answer yet. Rerun asks the question.')).toHaveLength(0)
  })

  it('keeps a rerun’s answer in the block’s settings as they are when it comes', async () => {
    let answerWith
    runQuery.mockImplementation(() => new Promise((resolve) => (answerWith = resolve)))
    const { lastReport, ref } = setupAsking(createEmptyReport({ blocks: [ASKED] }))

    selectBlock('Data')
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    // While it's asked, the block's settings change (an undo, say).
    act(() => {
      const report = ref.current.getLatestReport()
      const { capture } = report.blocks[0]
      const columnVisibility = { account: false, aum: true }
      ref.current.change(
        updateBlock(report, 'q', { capture: { ...capture, config: { ...capture.config, columnVisibility } } }),
      )
    })
    await act(async () => answerWith(responseOf(rowsOf(4))))

    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(4))
    expect(lastReport().blocks[0].capture.config.columnVisibility).toStrictEqual({ account: false, aum: true })
  })

  it('drops the answer for a block deleted while asking', async () => {
    let answer
    runQuery.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { lastReport } = setupAsking(
      createEmptyReport({ blocks: [EMPTY, { id: 'z', type: 'heading', text: 'After', level: 2, width: 'full' }] }),
    )
    selectBlock('Data')
    ask('aum by account')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await act(async () => answer(responseOf(rowsOf(3))))
    expect(lastReport().blocks.map((block) => block.id)).toStrictEqual(['z'])
  })

  it('stops asking when the builder goes away', async () => {
    let request
    runQuery.mockImplementation((req) => {
      request = req
      return new Promise((resolve, reject) => {
        req.cancelToken.addEventListener('abort', () => reject(new Error('canceled')))
      })
    })
    const { spy, unmount } = setupAsking(createEmptyReport({ blocks: [EMPTY] }))
    ask('aum by account')
    unmount()

    expect(request.cancelToken.aborted).toBe(true)
    await act(async () => {})
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('analysis blocks (enableAnalysis)', () => {
  const CAPTURED_AT = new Date(2026, 8, 29, 13, 0).toISOString()
  const resultBlock = (extra = {}) => ({
    id: 'd',
    type: 'data',
    width: 'full',
    rows: 25,
    source: { type: 'query', query: 'aum by account' },
    capture: {
      version: 1,
      capturedAt: CAPTURED_AT,
      displayType: 'table',
      data: { columns: COLUMNS, rows: rowsOf(30), count_rows: 30, text: 'aum by account', query_id: 'q_1' },
      table: { sort: [], filtered: false },
      config: { displayType: 'table' },
    },
    ...extra,
  })
  const analysisBlock = (extra = {}) => ({
    id: 'a',
    type: 'analysis',
    width: 'full',
    target: 'd',
    focus: '',
    text: '',
    ...extra,
  })
  const reportOf = (...blocks) => createEmptyReport({ title: 'Q3', blocks })
  const sessionAnswer = (text) => ({ sessionId: 's_1', responseItems: [{ type: 'text', data: { text } }] })
  const summary = (text) => Promise.resolve(sessionAnswer(text))
  const analysisIn = (report) => report.blocks.find((block) => block.type === 'analysis')

  it('offers an Analysis block only with enableAnalysis, and says it costs a credit', () => {
    const { unmount } = setup()
    expect(screen.queryByRole('button', { name: 'Analysis' })).toBeNull()
    unmount()

    setup(createEmptyReport(), { enableAnalysis: true })
    fireEvent.click(screen.getByRole('button', { name: 'Analysis' }))
    expect(within(screen.getByRole('dialog')).getByText('Each run uses one Auto Analyze credit.')).toBeTruthy()
  })

  it('puts a new Analysis about the result just above where it goes, or the report’s only one', () => {
    const heading = { id: 'h', type: 'heading', text: 'Assets', level: 2, width: 'full' }
    const fees = resultBlock({ id: 'e', source: { type: 'query', query: 'fees by month' } })
    const insertAnalysis = () => {
      selectBlock('Heading')
      fireEvent.click(screen.getByRole('button', { name: 'Analysis' }))
      fireEvent.click(screen.getByRole('button', { name: 'Insert block' }))
    }

    const above = setup(reportOf(resultBlock(), heading, fees), { enableAnalysis: true })
    insertAnalysis()
    // After the heading, about the result above it.
    expect(above.lastReport().blocks.map((block) => block.type)).toStrictEqual(['data', 'heading', 'analysis', 'data'])
    expect(analysisIn(above.lastReport()).target).toBe('d')
    expect(within(panel()).getByTestId('report-builder-analysis-target').value).toBe('d')
    above.unmount()

    // Nothing above it, and two results below: the panel asks which.
    const none = setup(reportOf(heading, resultBlock(), fees), { enableAnalysis: true })
    insertAnalysis()
    expect(analysisIn(none.lastReport()).target).toBeNull()
    none.unmount()

    // The report's only result, wherever it is.
    const only = setup(reportOf(heading, resultBlock()), { enableAnalysis: true })
    insertAnalysis()
    expect(analysisIn(only.lastReport()).target).toBe('d')
  })

  it('writes about the chosen result, from the rows the block shows', async () => {
    analyzeDataset.mockReturnValue(summary('**Leader** leads.\n\n- one\n- two'))
    const { lastReport } = setup(reportOf(resultBlock(), analysisBlock()), { enableAnalysis: true })

    selectBlock('Analysis')
    expect(within(panel()).getByTestId('report-builder-analysis-target').value).toBe('d')
    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))
    expect(within(panel()).getByTestId('report-builder-analyze').textContent).toBe('Analyzing…')

    await waitFor(() => expect(analysisIn(lastReport())?.text).toBe('**Leader** leads.\n\n- one\n- two'))
    expect(analyzeDataset).toHaveBeenCalledTimes(1)
    const [request] = analyzeDataset.mock.calls[0]
    expect(request.question).toBe(DEFAULT_ANALYZE_QUESTION)
    expect(request.datasets[0].rows).toHaveLength(25)
    expect(request.datasets[0].columns).toHaveLength(2)
    expect(request.datasets[0].additional_context).toMatchObject({
      text: 'aum by account, first 25 of 30 rows',
      query_id: 'q_1',
    })
    expect(analysisIn(lastReport())).toMatchObject({
      targetAsOf: CAPTURED_AT,
      targetTitle: 'aum by account',
      focusUsed: '',
      rowsAnalyzed: 25,
    })
    expect(screen.getByText('Leader').tagName).toBe('STRONG')
    expect(screen.getByText('✦ Auto Analyze · from “aum by account”')).toBeTruthy()
    expect(within(panel()).getByTestId('report-builder-analyze').textContent).toBe('Analyze again')
  })

  it('asks again with the focus given, and replaces the wording', async () => {
    analyzeDataset.mockReturnValue(summary('Growth was uneven.'))
    const { lastReport } = setup(reportOf(resultBlock(), analysisBlock({ text: 'Old words.' })), {
      enableAnalysis: true,
    })

    selectBlock('Analysis')
    fireEvent.change(within(panel()).getByTestId('report-builder-analysis-focus'), { target: { value: 'growth' } })
    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))

    await waitFor(() => expect(analysisIn(lastReport()).text).toBe('Growth was uneven.'))
    expect(analyzeDataset.mock.calls[0][0].question).toBe('growth')
    expect(analysisIn(lastReport()).focusUsed).toBe('growth')
    expect(screen.getByText('✦ Auto Analyze · from “aum by account” · objective: growth')).toBeTruthy()
  })

  it('takes a detailed analysis objective of several paragraphs, in a box that grows', () => {
    const { lastReport } = setup(reportOf(resultBlock(), analysisBlock()), { enableAnalysis: true })
    selectBlock('Analysis')
    const objective = within(panel()).getByTestId('report-builder-analysis-focus')
    expect(objective.tagName).toBe('TEXTAREA')
    expect(objective.getAttribute('placeholder')).toBe(DEFAULT_ANALYZE_QUESTION)

    // Line breaks are kept, and Enter adds one.
    const detailed = 'Compare each region against last quarter.\n\nThen flag any account whose growth is unusual.'
    fireEvent.change(objective, { target: { value: detailed } })
    expect(analysisIn(lastReport()).focus).toBe(detailed)
    expect(fireEvent.keyDown(objective, { key: 'Enter' })).toBe(true)
  })

  it('says why Auto Analyze didn’t write, and changes nothing', async () => {
    analyzeDataset.mockReturnValue(
      Promise.reject({
        message: 'Usage ceiling reached',
        responseData: { data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' } },
      }),
    )
    const { spy } = setup(reportOf(resultBlock(), analysisBlock()), { enableAnalysis: true })
    selectBlock('Analysis')
    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))

    expect(await within(panel()).findByText(/at or over its monthly quota/)).toBeTruthy()
    expect(spy).not.toHaveBeenCalled()
    expect(within(panel()).getByTestId('report-builder-analyze').disabled).toBe(false)
  })

  it('adds an analysis after a result from its toolbar, and writes it', async () => {
    analyzeDataset.mockReturnValue(summary('A-30 is largest.'))
    const tail = { id: 'z', type: 'heading', text: 'After', level: 2, width: 'full' }
    const { lastReport } = setup(reportOf(resultBlock(), tail), { enableAnalysis: true })

    selectBlock('Data')
    fireEvent.click(screen.getByTestId('report-builder-analyze-result'))

    expect(lastReport().blocks.map((block) => block.type)).toStrictEqual(['data', 'analysis', 'heading'])
    expect(analysisIn(lastReport()).target).toBe('d')
    await waitFor(() => expect(analysisIn(lastReport()).text).toBe('A-30 is largest.'))
    expect(analyzeDataset).toHaveBeenCalledTimes(1)
  })

  it('can’t analyze a result kept without a query id', () => {
    const noId = resultBlock()
    delete noId.capture.data.query_id
    setup(reportOf(noId, analysisBlock()), { enableAnalysis: true })

    selectBlock('Data')
    expect(screen.queryByTestId('report-builder-analyze-result')).toBeNull()
    selectBlock('Analysis')
    expect(within(panel()).getByTestId('report-builder-analyze').disabled).toBe(true)
    expect(within(panel()).getByText(/without the query id Auto Analyze needs/)).toBeTruthy()
  })

  it('shows and prints an analysis without enableAnalysis, but won’t write one', async () => {
    const written = analysisBlock({ text: 'Up **18%** on Q2.', targetTitle: 'aum by account', targetAsOf: CAPTURED_AT })
    const { container } = setup(reportOf(resultBlock(), written))
    expect(screen.getByText('18%').tagName).toBe('STRONG')

    selectBlock('Analysis')
    expect(within(panel()).queryByTestId('report-builder-analyze')).toBeNull()
    selectBlock('Data')
    expect(screen.queryByTestId('report-builder-analyze-result')).toBeNull()

    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(container.querySelector('.react-autoql-report-builder-page')).not.toBeNull())
    const pages = [...container.querySelectorAll('.react-autoql-report-builder-page')]
    expect(pages.some((page) => page.textContent.includes('Up 18% on Q2.'))).toBe(true)
  })

  it('notes in the editor when its result has changed since, or was removed', () => {
    const changed = analysisBlock({ text: 'Old.', targetAsOf: '2026-09-01T00:00:00.000Z' })
    const { unmount } = setup(reportOf(resultBlock(), changed), { enableAnalysis: true })
    expect(screen.getByText(/Its result has changed since this was written/)).toBeTruthy()
    unmount()

    setup(reportOf(analysisBlock({ text: 'Orphan.', target: 'gone' })), { enableAnalysis: true })
    expect(screen.getByText(/has been removed from the report/)).toBeTruthy()
  })

  it('drops the wording for an analysis deleted while it was being written', async () => {
    let answer
    analyzeDataset.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { lastReport } = setup(reportOf(resultBlock(), analysisBlock()), { enableAnalysis: true })
    selectBlock('Analysis')
    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await act(async () => answer(sessionAnswer('Too late.')))
    expect(lastReport().blocks.map((block) => block.id)).toStrictEqual(['d'])
  })

  // A single value: the Query view and dashboards don't offer the magic wand on it either.
  const totalBlock = () =>
    resultBlock({
      id: 't',
      source: { type: 'query', query: 'total aum' },
      capture: {
        version: 1,
        capturedAt: CAPTURED_AT,
        displayType: 'single-value',
        data: { columns: [COLUMNS[1]], rows: [[4200000]], count_rows: 1, text: 'total aum', query_id: 'q_2' },
        config: { displayType: 'single-value' },
      },
    })

  it('won’t analyze a result the magic wand isn’t offered on', () => {
    setup(reportOf(totalBlock(), resultBlock(), analysisBlock({ target: 't' })), { enableAnalysis: true })

    selectBlock('Data', 0)
    expect(screen.queryByTestId('report-builder-analyze-result')).toBeNull()
    selectBlock('Data', 1)
    expect(screen.getByTestId('report-builder-analyze-result')).toBeTruthy()

    selectBlock('Analysis')
    const options = [...within(panel()).getByTestId('report-builder-analysis-target').options]
    const total = options.find((option) => option.value === 't')
    expect(total.disabled).toBe(true)
    expect(total.textContent).toBe('“total aum” (too little to analyze)')
    expect(options.find((option) => option.value === 'd').disabled).toBe(false)
    expect(within(panel()).getByTestId('report-builder-analyze').disabled).toBe(true)
    expect(within(panel()).getByText(/needs more than one row to write about/)).toBeTruthy()
    expect(screen.getByText(/can’t write about this result/)).toBeTruthy()

    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))
    expect(analyzeDataset).not.toHaveBeenCalled()
  })

  it('keeps what was written about a result that no longer qualifies, but won’t write it again', () => {
    const written = analysisBlock({
      target: 't',
      text: 'Up **18%**.',
      targetTitle: 'total aum',
      targetAsOf: CAPTURED_AT,
    })
    setup(reportOf(totalBlock(), written), { enableAnalysis: true })
    expect(screen.getByText('18%').tagName).toBe('STRONG')

    selectBlock('Analysis')
    const analyze = within(panel()).getByTestId('report-builder-analyze')
    expect(analyze.textContent).toBe('Analyze again')
    expect(analyze.disabled).toBe(true)
  })

  it('keeps Auto Analyze’s wording with real line breaks', async () => {
    analyzeDataset.mockReturnValue(summary('First.\\nSecond.'))
    const { lastReport } = setup(reportOf(resultBlock(), analysisBlock()), { enableAnalysis: true })
    selectBlock('Analysis')
    fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))
    await waitFor(() => expect(analysisIn(lastReport())?.text).toBe('First.\nSecond.'))
  })

  describe('editing the wording on the page', () => {
    // As some answers come back: with the characters "\\n" rather than a line break.
    const written = (text = 'Up **18%** on Q2.\\n- one') =>
      reportOf(resultBlock(), analysisBlock({ text, targetTitle: 'aum by account', targetAsOf: CAPTURED_AT }))
    const wording = () => screen.queryByTestId('report-builder-analysis-edit')

    it('edits it where it is, formatted, with the formatting bar; the panel only points there', () => {
      const { lastReport } = setup(written())
      selectBlock('Analysis')
      expect(within(panel()).queryByTestId('report-builder-analysis-text')).toBeNull()
      expect(within(panel()).getByText(/Edit the wording on the page/)).toBeTruthy()
      expect(wording().querySelector('strong').textContent).toBe('18%')
      expect(wording().querySelectorAll('li')).toHaveLength(1)

      startEditing(wording())
      act(() => editorOf(wording()).commands.selectAll())
      press('Italic')
      expect(analysisIn(lastReport()).text).toContain('*Up **18%** on Q2.*')
    })

    it('stays while it’s emptied, and gives the keyboard back to the block on Esc', () => {
      const { lastReport } = setup(written())
      startEditing(wording())
      act(() => {
        editorOf(wording()).commands.clearContent(true)
      })
      expect(analysisIn(lastReport()).text).toBe('')
      expect(wording()).not.toBeNull()
      expect(screen.queryByText('Nothing written yet')).toBeNull()

      fireEvent.keyDown(wording(), { key: 'Escape' })
      expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Analysis' }))
      fireEvent.blur(wording())
      expect(wording()).toBeNull()
      expect(screen.getByText('Nothing written yet')).toBeTruthy()
    })

    it('goes back to the page while Auto Analyze rewrites it', async () => {
      let answer
      analyzeDataset.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      setup(written(), { enableAnalysis: true })
      selectBlock('Analysis')
      expect(wording()).not.toBeNull()

      fireEvent.click(within(panel()).getByTestId('report-builder-analyze'))
      expect(wording()).toBeNull()

      await act(async () =>
        answer({ sessionId: 's_1', responseItems: [{ type: 'text', data: { text: 'New **words**.' } }] }),
      )
      expect(wording().textContent).toBe('New words.')
      expect(wording().querySelector('strong').textContent).toBe('words')
    })

    it('can’t be edited in the preview', async () => {
      const { container } = setup(written())
      fireEvent.click(screen.getByTestId('report-builder-open-preview'))
      await waitFor(() => expect(container.querySelector('.react-autoql-report-builder-page')).not.toBeNull())
      expect(container.querySelector('[contenteditable]')).toBeNull()
      expect(wording()).toBeNull()
      expect(screen.queryByTestId('report-builder-format-bar')).toBeNull()
    })
  })
})

describe('formatting text (RW-346)', () => {
  const textReport = (text = 'Plain words here') =>
    createEmptyReport({ blocks: [{ id: 't', type: 'text', text, width: 'full' }] })
  const paragraph = () => screen.getByTestId('report-builder-text-input')
  const textOf = (report) => report.blocks[0].text
  // Selects some of the paragraph: ProseMirror counts from 1, at the start of its first paragraph.
  const select = (from, to) => act(() => editorOf(paragraph()).commands.setTextSelection({ from, to }))
  // Selects a word wherever it is now (in a list, a heading), as someone would before pressing a button.
  const selectText = (word) =>
    act(() => {
      const editor = editorOf(paragraph())
      let range = null
      editor.state.doc.descendants((node, pos) => {
        if (!range && node.isText && node.text.includes(word)) {
          const from = pos + node.text.indexOf(word)
          range = { from, to: from + word.length }
        }
      })
      editor.commands.setTextSelection(range)
    })

  it('edits a paragraph where it is, formatted, and bolds and unbolds from the bar on top of it', () => {
    const { lastReport } = setup(textReport('Plain **bold** words'))
    expect(paragraph().querySelector('strong').textContent).toBe('bold')
    // No bar until some text has the caret; then it's on that text's block.
    expect(screen.queryByTestId('report-builder-format-bar')).toBeNull()

    startEditing(paragraph())
    expect(paragraph().closest('[data-block-id]').contains(bar())).toBe(true)
    expect(barButton('Bold').disabled).toBe(false)
    select(1, 6) // "Plain"
    press('Bold')
    expect(textOf(lastReport())).toBe('**Plain** **bold** words')
    expect(barButton('Bold').getAttribute('aria-pressed')).toBe('true')
    press('Bold')
    expect(textOf(lastReport())).toBe('Plain **bold** words')
    expect(barButton('Bold').getAttribute('aria-pressed')).toBe('false')
  })

  it('moves the bar to the block being edited, and takes it away when the text loses the caret', () => {
    setup(
      createEmptyReport({
        blocks: [
          { id: 'a', type: 'text', text: 'First', width: 'full' },
          { id: 'b', type: 'text', text: 'Second', width: 'full' },
        ],
      }),
    )
    const [first, second] = screen.getAllByTestId('report-builder-text-input')
    startEditing(first)
    expect(first.closest('[data-block-id]').contains(bar())).toBe(true)

    startEditing(second)
    expect(screen.getAllByTestId('report-builder-format-bar')).toHaveLength(1)
    expect(second.closest('[data-block-id]').contains(bar())).toBe(true)

    act(() => {
      fireEvent.blur(second)
    })
    expect(screen.queryByTestId('report-builder-format-bar')).toBeNull()
  })

  it('makes text italic, underlined or struck through, a list or a heading, and clears it again', () => {
    const { lastReport } = setup(textReport('Note'))
    startEditing(paragraph())
    const toggles = [
      ['Italic', '*Note*'],
      ['Underline', '++Note++'],
      ['Strikethrough', '~~Note~~'],
      ['Bulleted list', '- Note'],
      ['Numbered list', '1. Note'],
    ]
    toggles.forEach(([name, markdown]) => {
      selectText('Note')
      press(name)
      expect(textOf(lastReport())).toBe(markdown)
      selectText('Note')
      press(name)
      expect(textOf(lastReport())).toBe('Note')
    })

    const style = within(bar()).getByLabelText('Text style')
    fireEvent.change(style, { target: { value: 'heading' } })
    expect(textOf(lastReport())).toBe('### Note')
    expect(style.value).toBe('heading')
    fireEvent.change(style, { target: { value: 'subheading' } })
    expect(textOf(lastReport())).toBe('#### Note')
    fireEvent.change(style, { target: { value: 'paragraph' } })
    expect(textOf(lastReport())).toBe('Note')

    selectText('Note')
    press('Bold')
    press('Italic')
    expect(textOf(lastReport())).toBe('***Note***')
    press('Clear formatting')
    expect(textOf(lastReport())).toBe('Note')
  })

  it('links the selection from the bar, and takes the link off again', () => {
    const { lastReport } = setup(textReport('See the site'))
    startEditing(paragraph())
    select(5, 13) // "the site"
    press('Link')
    fireEvent.change(within(bar()).getByLabelText('Link address'), { target: { value: 'example.com' } })
    fireEvent.click(within(bar()).getByRole('button', { name: 'Apply' }))
    expect(textOf(lastReport())).toBe('See [the site](https://example.com)')
    expect(within(bar()).queryByLabelText('Link address')).toBeNull()

    select(7, 7)
    press('Link')
    expect(within(bar()).getByLabelText('Link address').value).toBe('https://example.com')
    fireEvent.click(within(bar()).getByRole('button', { name: 'Remove link' }))
    expect(textOf(lastReport())).toBe('See the site')
  })

  it('opens the link field on ⌘K / Ctrl+K, and turns down what isn’t a link', () => {
    const { spy } = setup(textReport('See the site'))
    startEditing(paragraph())
    select(5, 13)
    // jsdom isn't a Mac, so the shortcut is Ctrl+K.
    fireEvent.keyDown(paragraph(), { key: 'k', ctrlKey: true })
    const field = within(bar()).getByLabelText('Link address')
    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } })
    fireEvent.submit(field.closest('form'))
    expect(within(bar()).getByRole('alert').textContent).toBe(
      'Use a web address, like example.com, or an email address.',
    )
    expect(spy).not.toHaveBeenCalled()

    fireEvent.click(within(bar()).getByRole('button', { name: 'Cancel' }))
    expect(within(bar()).queryByLabelText('Link address')).toBeNull()
  })

  it('prints a paragraph formatted, and shows no bar in the preview', async () => {
    const { container } = setup(textReport('**Bold**, ++under++ and [a link](https://example.com)\n\n- one\n- two'))
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(container.querySelector('.react-autoql-report-builder-page')).not.toBeNull())
    const text = container.querySelector('.react-autoql-report-builder-page .react-autoql-report-builder-text')
    expect(text.querySelector('strong').textContent).toBe('Bold')
    expect(text.querySelector('u').textContent).toBe('under')
    expect(text.querySelector('a').getAttribute('href')).toBe('https://example.com')
    expect(text.querySelectorAll('li')).toHaveLength(2)
    expect(text.hasAttribute('contenteditable')).toBe(false)
    expect(screen.queryByTestId('report-builder-format-bar')).toBeNull()
  })
})

describe('Get started (onGetStarted)', () => {
  it('offers a new report when the host can start one', () => {
    const { unmount } = setup()
    expect(screen.queryByTestId('report-builder-get-started')).toBeNull()
    unmount()

    const onGetStarted = jest.fn()
    setup(createEmptyReport(), { onGetStarted })
    expect(screen.getByText('Start from a question, a dashboard, or a blank page.')).toBeTruthy()
    fireEvent.click(screen.getByTestId('report-builder-get-started'))
    expect(onGetStarted).toHaveBeenCalledTimes(1)
  })
})

describe('the host’s toolbar status (toolbarStatus)', () => {
  const toolbarOf = (container) => container.querySelector('.react-autoql-report-builder-toolbar')

  it('adds nothing to the toolbar by default', () => {
    const { container } = setup()
    expect(screen.queryByTestId('report-builder-toolbar-status')).toBeNull()
    expect(toolbarOf(container).querySelector('.react-autoql-report-builder-toolbar-separator')).toBeNull()
  })

  it('shows the host’s element just before Preview, and keeps it in the preview', () => {
    const { container } = setup(createEmptyReport({ title: 'Board pack' }), {
      toolbarStatus: <button type='button'>Saved</button>,
    })
    const status = within(toolbarOf(container)).getByTestId('report-builder-toolbar-status')
    expect(within(status).getByRole('button', { name: 'Saved' })).toBeTruthy()
    const preview = screen.getByTestId('report-builder-open-preview')
    expect(status.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(preview)
    expect(within(toolbarOf(container)).getByRole('button', { name: 'Saved' })).toBeTruthy()
    expect(screen.getByTestId('report-builder-close-preview')).toBeTruthy()
  })
})

describe('the report options menu, and the organisation’s branding (enableBranding)', () => {
  const PANEL_KEY = 'react-autoql-report-builder-panel-open'
  const HOST = { name: 'Acme Wealth' }
  const FONT = 'data:font/woff2;base64,d09GMgABAAAAAA=='
  const LOGO = 'data:image/png;base64,iVBORw0KGgo='
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"/>'
  const options = () => screen.getByTestId('report-builder-options')
  const menuItems = () => screen.getAllByRole('menuitem').map((item) => item.textContent)
  // A host that lets this user change the branding, with what the organisation set in AutoQL (fetchBranding).
  const setupBranding = async (org = {}, props = {}, report = createEmptyReport({ title: 'Q3 review' })) => {
    fetchBranding.mockResolvedValue(org)
    const utils = setup(report, { branding: HOST, enableBranding: true, canEditBranding: true, ...props })
    await act(async () => {})
    return utils
  }
  const openBranding = () => {
    fireEvent.click(options())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Branding…' }))
    return screen.getByTestId('report-builder-branding')
  }
  const statusOf = (dialog) => within(dialog).getByTestId('report-builder-branding-status').textContent
  const pageHeader = (container) =>
    container.querySelector('.react-autoql-report-builder-sheet .react-autoql-report-builder-running-header')
  const upload = (dialog, testId, file) =>
    fireEvent.change(within(dialog).getByTestId(`${testId}-file`), { target: { files: [file] } })

  beforeEach(() => {
    fetchBranding.mockReset()
    saveBranding.mockReset()
  })
  afterEach(() => window.localStorage.removeItem(PANEL_KEY))

  it('offers Save as template… where the host makes templates from reports, and calls it', async () => {
    const onSaveAsTemplate = jest.fn()
    await setupBranding({}, { canEditBranding: false, onSaveAsTemplate })
    fireEvent.click(options())
    expect(menuItems()).toEqual(['Page setup', 'Save as template…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save as template…' }))
    expect(onSaveAsTemplate).toHaveBeenCalledTimes(1)
  })

  it('offers Page setup, and Branding… only where AutoQL answers and the host lets this user change it', async () => {
    const { unmount } = setup()
    fireEvent.click(options())
    expect(menuItems()).toEqual(['Page setup'])
    expect(options().getAttribute('aria-expanded')).toBe('true')
    // Escape closes only the menu, and focus goes back to its button.
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(options())
    expect(fetchBranding).not.toHaveBeenCalled()
    unmount()

    let view = await setupBranding({}, { canEditBranding: false })
    fireEvent.click(options())
    expect(menuItems()).toEqual(['Page setup'])
    view.unmount()

    fetchBranding.mockRejectedValue({ response: { status: 404 } })
    view = setup(createEmptyReport(), { branding: HOST, enableBranding: true, canEditBranding: true })
    await act(async () => {})
    fireEvent.click(options())
    expect(menuItems()).toEqual(['Page setup'])
    view.unmount()

    await setupBranding()
    expect(fetchBranding).toHaveBeenLastCalledWith({ authentication: AUTH })
    fireEvent.click(options())
    expect(menuItems()).toEqual(['Page setup', 'Branding…'])
    expect(document.activeElement.textContent).toBe('Page setup')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' })
    expect(document.activeElement.textContent).toBe('Branding…')
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows Page setup in the panel with nothing selected, showing a hidden panel', () => {
    setup(createEmptyReport({ blocks: [{ id: 'h', type: 'heading', text: 'Revenue', level: 2, width: 'full' }] }))
    selectBlock('Heading')
    fireEvent.click(screen.getByTestId('report-builder-panel-toggle'))
    expect(screen.queryByTestId('report-builder-panel')).toBeNull()

    fireEvent.click(options())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Page setup' }))
    expect(panel().getAttribute('aria-label')).toBe('Page setup')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(window.localStorage.getItem(PANEL_KEY)).toBeNull()
  })

  it('has no menu in the preview', () => {
    setup()
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    expect(screen.queryByTestId('report-builder-options')).toBeNull()
  })

  it('draws what the organisation set over the host’s branding, and offers its colours in the pickers', async () => {
    const report = createEmptyReport({
      title: 'Q3 review',
      blocks: [{ id: 'h', type: 'heading', text: 'Revenue', level: 2, width: 'full' }],
    })
    const { container } = await setupBranding(
      { wordmarkUrl: LOGO, position: 'center', colors: ['#0bbfad', '#1b4d8f'] },
      {},
      report,
    )
    const head = pageHeader(container)
    expect(head.getAttribute('data-brand-position')).toBe('center')
    // The wordmark takes the name's place, and with no logo it stands alone.
    expect(within(head).getByRole('img', { name: 'Acme Wealth' }).getAttribute('src')).toBe(LOGO)
    expect(head.querySelector('.react-autoql-report-builder-brand-logo')).toBeNull()

    selectBlock('Heading')
    expect(within(panel()).getAllByRole('button', { name: 'Brand colour 1 (#0BBFAD)' })).toHaveLength(2)
    expect(within(panel()).getAllByRole('button', { name: 'Brand colour 2 (#1B4D8F)' })).toHaveLength(2)
  })

  it('edits the branding with the page’s own header as its sample, and saves the whole of it to AutoQL', async () => {
    let finishSave
    saveBranding.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve
        }),
    )
    const { container } = await setupBranding()
    const dialog = openBranding()
    expect(within(dialog).getByRole('heading', { name: 'Branding' })).toBeTruthy()
    const name = within(dialog).getByLabelText('Organisation name')
    expect(document.activeElement).toBe(name)
    expect(name.value).toBe('Acme Wealth')
    expect(statusOf(dialog)).toBe('Saved for your organisation.')
    expect(within(dialog).getByTestId('report-builder-branding-save').disabled).toBe(true)

    const sample = within(dialog).getByTestId('report-builder-branding-sample')
    expect(sample.textContent).toContain('Q3 review')
    fireEvent.change(name, { target: { value: 'Northwind Wealth ' } })
    // With no logo the name stands alone: no badge of its initials.
    expect(within(sample).getByText('Northwind Wealth')).toBeTruthy()
    expect(sample.querySelector('.react-autoql-report-builder-brand').textContent).toBe('Northwind Wealth')
    const position = within(dialog).getByTestId('report-builder-branding-position')
    fireEvent.click(within(position).getByRole('button', { name: 'Right' }))
    expect(sample.querySelector('[data-brand-position]').getAttribute('data-brand-position')).toBe('right')

    // A colour typed as HEX or RGB; one that can't be read holds the save.
    fireEvent.click(within(dialog).getByTestId('report-builder-branding-add-colour'))
    fireEvent.change(within(dialog).getByLabelText('Brand colour 1'), { target: { value: 'teal' } })
    expect(within(dialog).getByText('Use HEX, like #1B4D8F, or RGB, like 27, 77, 143.')).toBeTruthy()
    expect(within(dialog).getByTestId('report-builder-branding-save').disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Brand colour 1'), { target: { value: 'rgb(27, 77, 143)' } })
    expect(within(dialog).getByLabelText('Pick brand colour 1').value).toBe('#1b4d8f')
    expect(statusOf(dialog)).toBe('Unsaved changes.')

    fireEvent.click(within(dialog).getByTestId('report-builder-branding-save'))
    expect(saveBranding).toHaveBeenCalledWith({
      authentication: AUTH,
      branding: { name: 'Northwind Wealth', position: 'right', colors: ['#1b4d8f'] },
    })
    expect(within(dialog).getByTestId('report-builder-branding-save').textContent).toBe('Saving…')
    await act(async () => finishSave({ name: 'Northwind Wealth', position: 'right', colors: ['#1b4d8f'] }))
    expect(screen.queryByTestId('report-builder-branding')).toBeNull()
    expect(document.activeElement).toBe(options())
    // The pages take what was saved.
    expect(pageHeader(container).getAttribute('data-brand-position')).toBe('right')
    expect(within(pageHeader(container)).getByText('Northwind Wealth')).toBeTruthy()
  })

  it('stays open with what was typed, and says so, when the save fails', async () => {
    saveBranding.mockRejectedValue(new Error('403'))
    await setupBranding()
    const dialog = openBranding()
    fireEvent.change(within(dialog).getByLabelText('Organisation name'), { target: { value: 'Acme' } })
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('report-builder-branding-save'))
    })
    expect(statusOf(dialog)).toBe('Your branding wasn’t saved. Try again.')
    expect(within(dialog).getByLabelText('Organisation name').value).toBe('Acme')
    expect(within(dialog).getByTestId('report-builder-branding-save').disabled).toBe(false)
  })

  it('reads a logo, a wordmark and fonts, and turns away files it can’t use', async () => {
    saveBranding.mockResolvedValue({})
    await setupBranding()
    const dialog = openBranding()

    upload(dialog, 'report-builder-branding-logo', new File(['GIF89a'], 'logo.gif', { type: 'image/gif' }))
    expect(await within(dialog).findByText('Use a PNG, JPEG, SVG or WebP image.')).toBeTruthy()
    const big = new File([new Uint8Array(256 * 1024 + 1)], 'big.png', { type: 'image/png' })
    upload(dialog, 'report-builder-branding-logo', big)
    expect(await within(dialog).findByText('That image is 257 KB. Use one of 256 KB or less.')).toBeTruthy()
    upload(dialog, 'report-builder-branding-logo', new File([SVG], 'mark.svg', { type: 'image/svg+xml' }))
    const logo = await within(dialog).findByTestId('report-builder-branding-logo-image')
    upload(dialog, 'report-builder-branding-wordmark', new File([SVG], 'name.svg', { type: 'image/svg+xml' }))
    const wordmark = await within(dialog).findByTestId('report-builder-branding-wordmark-image')
    // In the header the logo comes first, and the wordmark takes the name's place.
    const sample = within(dialog).getByTestId('report-builder-branding-sample')
    expect(sample.querySelector('.react-autoql-report-builder-brand-logo').getAttribute('src')).toBe(
      logo.getAttribute('src'),
    )
    expect(within(sample).getByRole('img', { name: 'Acme Wealth' }).getAttribute('src')).toBe(
      wordmark.getAttribute('src'),
    )
    expect(within(sample).queryByText('Acme Wealth')).toBeNull()

    upload(dialog, 'report-builder-branding-heading-font', new File(['x'], 'Acme.png', { type: 'image/png' }))
    expect(await within(dialog).findByText('Use a WOFF2, WOFF, TTF or OTF font file.')).toBeTruthy()
    const bigFont = new File([new Uint8Array(500 * 1024 + 1)], 'Big.woff2', { type: '' })
    upload(dialog, 'report-builder-branding-body-font', bigFont)
    expect(await within(dialog).findByText('That font is 501 KB. Use one of 500 KB or less.')).toBeTruthy()
    // Named from the file, keeping only what AutoQL keeps in a font's name (letters, digits, spaces, - and _).
    upload(
      dialog,
      'report-builder-branding-body-font',
      new File(['wOF2font'], 'Avenir Next (1) v2.0.woff2', { type: '' }),
    )
    expect(await within(dialog).findByText('Avenir Next 1 v2 0')).toBeTruthy()
    upload(dialog, 'report-builder-branding-body-font', new File(['wOF2font'], '(★).woff2', { type: '' }))
    expect(await within(dialog).findByText('Brand font')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Body text fonts' }))
    upload(dialog, 'report-builder-branding-heading-font', new File(['wOF2font'], 'Acme-Sans_Bold.woff2', { type: '' }))
    expect(await within(dialog).findByText('Acme Sans Bold')).toBeTruthy()
    // Previewed under families of the dialog's own, so the pages keep theirs until it's saved.
    expect(dialog.querySelector('style[data-report-brand-fonts]').textContent).toContain(
      "font-family:'react-autoql-brand-heading-draft';src:url(\"data:font/woff2;base64,",
    )

    fireEvent.click(within(dialog).getByTestId('report-builder-branding-save'))
    expect(saveBranding.mock.calls[0][0].branding).toEqual({
      name: 'Acme Wealth',
      position: 'left',
      colors: [],
      logoUrl: logo.getAttribute('src'),
      wordmarkUrl: wordmark.getAttribute('src'),
      headingFont: { name: 'Acme Sans Bold', url: expect.stringMatching(/^data:font\/woff2;base64,/) },
    })
  })

  it('sets reports on the theme’s typeface in the organisation’s fonts, and a chosen typeface as it is', async () => {
    const { container } = await setupBranding({
      headingFont: { name: 'Acme Serif', url: FONT },
      bodyFont: { name: 'Acme Sans', url: FONT },
    })
    const css = container.querySelector('style[data-report-brand-fonts]').textContent
    expect(css).toContain("font-family:'react-autoql-brand-heading'")
    expect(css).toContain("font-family:'react-autoql-brand-body'")
    const sheet = container.querySelector('.react-autoql-report-builder-sheet')
    expect(sheet.style.getPropertyValue('--react-autoql-report-builder-body-font')).toMatch(
      /^'react-autoql-brand-body'/,
    )
    const typeface = within(panel()).getByLabelText('Typeface')
    expect(within(typeface).getByRole('option', { name: 'Theme default (brand fonts)' }).selected).toBe(true)

    fireEvent.change(typeface, { target: { value: 'newsreader' } })
    expect(sheet.style.getPropertyValue('--react-autoql-report-builder-body-font')).toBe('')
    expect(sheet.style.fontFamily).toContain('Newsreader')
  })

  it('removes a logo, puts back what was saved with Discard, and closes on Escape', async () => {
    await setupBranding({ logoUrl: LOGO })
    const dialog = openBranding()
    fireEvent.click(within(dialog).getByTestId('report-builder-branding-logo-remove'))
    expect(within(dialog).queryByTestId('report-builder-branding-logo-image')).toBeNull()
    fireEvent.change(within(dialog).getByLabelText('Organisation name'), { target: { value: ' ' } })
    expect(within(dialog).getByText('Add your organisation’s name.')).toBeTruthy()
    expect(within(dialog).getByTestId('report-builder-branding-save').disabled).toBe(true)

    fireEvent.click(within(dialog).getByTestId('report-builder-branding-discard'))
    expect(within(dialog).getByLabelText('Organisation name').value).toBe('Acme Wealth')
    expect(within(dialog).getByTestId('report-builder-branding-logo-image')).toBeTruthy()
    expect(within(dialog).getByTestId('report-builder-branding-discard').disabled).toBe(true)

    fireEvent.keyDown(within(dialog).getByLabelText('Organisation name'), { key: 'Escape' })
    expect(screen.queryByTestId('report-builder-branding')).toBeNull()
    expect(saveBranding).not.toHaveBeenCalled()
  })
})

describe('the pages’ zoom', () => {
  afterEach(() => window.localStorage.clear())

  it('shows the page in a zoom frame, at fit until another zoom is picked', () => {
    const { container } = setup()
    const frame = screen.getByTestId('report-builder-zoom-frame')
    expect(frame.querySelector('.react-autoql-report-builder-sheet')).toBeTruthy()
    expect(container.querySelector('.react-autoql-report-builder-sheet').style.width).toBe('8.5in')
    const zoom = screen.getByTestId('report-builder-zoom')
    expect(zoom.value).toBe('fit')
    expect(Array.from(zoom.options).map((option) => option.textContent)).toEqual([
      'Fit (100%)',
      '50%',
      '75%',
      '100%',
      '125%',
      '150%',
    ])
  })

  it('lays a landscape page out at its true width too', () => {
    const { container } = setup(createEmptyReport({ page: { orientation: 'landscape' } }))
    expect(container.querySelector('.react-autoql-report-builder-sheet').style.width).toBe('11in')
  })

  it('remembers the zoom picked in this browser, and uses it in the preview', () => {
    const { unmount } = setup()
    fireEvent.change(screen.getByTestId('report-builder-zoom'), { target: { value: '0.75' } })
    expect(screen.getByTestId('report-builder-zoom').value).toBe('0.75')
    expect(window.localStorage.getItem('react-autoql-report-builder-zoom')).toBe('0.75')
    unmount()

    setup()
    expect(screen.getByTestId('report-builder-zoom').value).toBe('0.75')
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    expect(screen.getByTestId('report-builder-zoom').value).toBe('0.75')
    expect(
      screen.getByTestId('report-builder-preview').querySelector('.react-autoql-report-builder-zoom-frame'),
    ).toBeTruthy()
  })
})

describe('edits made before the host passes the report back', () => {
  it('build on the last one emitted, so none is lost', () => {
    const onChange = jest.fn()
    const ref = React.createRef()
    const initial = createEmptyReport({ blocks: [{ id: 't', type: 'text', text: 'One' }] })
    // A host that applies onChange later (a debounced or async store): the builder keeps the report it was given.
    render(<ReportBuilder ref={ref} authentication={AUTH} report={initial} onChange={onChange} />)
    act(() => {
      ref.current.onTitleChange('Quarterly review')
      ref.current.onText('t', 'One, edited')
      ref.current.onStyleChange('t', { align: 'center' })
    })
    expect(onChange).toHaveBeenCalledTimes(3)
    const last = onChange.mock.calls[2][0]
    expect(last.title).toBe('Quarterly review')
    expect(last.blocks[0]).toMatchObject({ id: 't', text: 'One, edited', style: { align: 'center' } })
  })
})

describe('a report’s filter lock (RW-351)', () => {
  const BROWN = { key: 'household', value: 'Brown Family', filter_type: 'include', format_txt: 'Brown Family' }
  const NGUYEN = { key: 'household', value: 'Nguyen Family', filter_type: 'include', format_txt: 'Nguyen Family' }
  const asked = (id, query = `question ${id}`) => ({
    id,
    type: 'data',
    width: 'full',
    rows: 25,
    source: { type: 'query', query },
    capture: {
      version: 1,
      capturedAt: new Date(2026, 8, 29, 13, 0).toISOString(),
      displayType: 'table',
      data: { columns: COLUMNS, rows: rowsOf(2), count_rows: 2 },
      table: { sort: [], filtered: false },
      config: { displayType: 'table' },
    },
    askedHere: true,
  })
  const locked = (blocks, locks = [BROWN]) => ({ ...createEmptyReport({ blocks }), sessionFilterLocks: locks })
  const setupLocked = (initial, props = {}) => setup(initial, { enableDataBlocks: true, ...props })
  const rerunAllBar = () => screen.queryByTestId('report-builder-rerun-all')
  // An answer added with "Add to Report…" from the Query view, asked there with `locks` (RW-409).
  const added = (id, locks, query) => {
    const block = asked(id, query)
    const askedWith = { sessionFilterLocks: locks, filtered: false, columnsChanged: false }
    return { ...block, askedHere: undefined, capture: { ...block.capture, askedWith } }
  }

  it('asks every question with it, and says so in the panel', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(4)))
    const { lastReport } = setupLocked(locked([asked('q', 'aum by account')]))

    selectBlock('Data')
    expect(within(panel()).getByText('It’s asked for Brown Family, as is every question in this report.')).toBeTruthy()
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))

    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(4))
    expect(runQuery.mock.calls[0][0]).toMatchObject({ query: 'aum by account', filters: [BROWN] })
  })

  it('asks with no lock in a report without one', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(4)))
    const { lastReport } = setupLocked(createEmptyReport({ blocks: [asked('q')] }))

    selectBlock('Data')
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(4))
    expect(runQuery.mock.calls[0][0]).not.toHaveProperty('filters')
  })

  it('drops an answer that comes back after the lock changed', async () => {
    let answer
    runQuery.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { ref, lastReport } = setupLocked(locked([asked('q')]))

    selectBlock('Data')
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    act(() => ref.current.onFilterLocksChange([NGUYEN]))
    await act(async () => answer(responseOf(rowsOf(7))))

    expect(lastReport().sessionFilterLocks).toStrictEqual([NGUYEN])
    expect(lastReport().blocks[0].capture.data.rows).toHaveLength(2)
  })

  it('offers Rerun all once it changes, which asks every question for the new one', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { ref, lastReport } = setupLocked(locked([asked('a'), asked('b')]))
    expect(rerunAllBar()).toBeNull()

    act(() => ref.current.onFilterLocksChange([NGUYEN]))
    expect(rerunAllBar()?.textContent).toContain(
      'This report is now for Nguyen Family. Rerun all asks every question for it.',
    )
    fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))

    await waitFor(() => expect(rerunAllBar()).toBeNull())
    expect(runQuery).toHaveBeenCalledTimes(2)
    runQuery.mock.calls.forEach(([request]) => expect(request.filters).toStrictEqual([NGUYEN]))
    expect(lastReport().blocks.every((block) => block.capture.data.rows.length === 3)).toBe(true)
  })

  it('offers Rerun all for answers added from the Query view too, once it changes (RW-409)', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    // Answers added with "Add to Report…" from the Query view, asked there for the report's lock, and a dashboard
    // tile's block.
    const tile = { ...asked('t'), source: tileSourceOf('t1'), askedHere: undefined }
    const { ref, lastReport } = setupLocked(locked([added('a', [BROWN]), tile, added('b', [BROWN])]))
    expect(rerunAllBar()).toBeNull()

    act(() => ref.current.onFilterLocksChange([NGUYEN]))
    expect(rerunAllBar()?.textContent).toContain(
      'This report is now for Nguyen Family. Rerun all asks every question for it.',
    )
    fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))

    await waitFor(() => expect(rerunAllBar()).toBeNull())
    expect(runQuery.mock.calls.map(([request]) => request.query)).toEqual(['question a', 'question b'])
    runQuery.mock.calls.forEach(([request]) => expect(request.filters).toStrictEqual([NGUYEN]))
    const [a, t, b] = lastReport().blocks
    expect(a.capture.data.rows).toHaveLength(3)
    expect(b.capture.data.rows).toHaveLength(3)
    // The tile's block keeps what its dashboard showed.
    expect(t.capture.data.rows).toHaveLength(2)
  })

  it('warns that Rerun asks an answer added for one household without the lock this report doesn’t have (RW-409)', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(5)))
    // Asked for Nguyen Family in the Query view, then added to a report without a lock.
    const { lastReport } = setupLocked(createEmptyReport({ blocks: [added('a', [NGUYEN], 'aum by account')] }))
    expect(rerunAllBar()?.textContent).toContain(
      'This report isn’t locked to a filter, but 1 answer was asked with one. Rerun all asks every question without one.',
    )
    selectBlock('Data')
    const warning = within(panel()).getByText(
      'This answer was asked for Nguyen Family. Rerun asks it without a filter lock, as it does every question in this report.',
    )
    expect(warning.closest('[data-tone]')?.getAttribute('data-tone')).toBe('warning')

    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))
    await waitFor(() => expect(lastReport()?.blocks[0].capture.data.rows).toHaveLength(5))
    expect(runQuery.mock.calls[0][0]).toMatchObject({ query: 'aum by account' })
    expect(runQuery.mock.calls[0][0]).not.toHaveProperty('filters')
    // Asked here now, with the report's lock: there's nothing more to warn of.
    expect(lastReport().blocks[0]).toMatchObject({ askedHere: true })
    expect(lastReport().blocks[0].capture).not.toHaveProperty('askedWith')
    expect(rerunAllBar()).toBeNull()
    expect(within(panel()).queryByText(/This answer was asked for/)).toBeNull()
  })

  it('says which answers weren’t asked for the report’s lock, which Rerun all asks them for (RW-409)', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { lastReport } = setupLocked(locked([added('a', [NGUYEN]), added('b', [BROWN]), added('c', [])]))
    expect(rerunAllBar()?.textContent).toContain(
      'This report is for Brown Family, but 2 answers were asked with another filter lock. Rerun all asks every question for Brown Family.',
    )
    selectBlock('Data', 1)
    expect(within(panel()).getByText('It’s asked for Brown Family, as is every question in this report.')).toBeTruthy()
    selectBlock('Data', 2)
    expect(
      within(panel()).getByText(
        'This answer was asked without a filter lock. Rerun asks it for Brown Family, as it does every question in this report.',
      ),
    ).toBeTruthy()

    fireEvent.click(screen.getByTestId('report-builder-rerun-all-start'))
    await waitFor(() => expect(rerunAllBar()).toBeNull())
    expect(runQuery).toHaveBeenCalledTimes(3)
    runQuery.mock.calls.forEach(([request]) => expect(request.filters).toStrictEqual([BROWN]))
    expect(lastReport().blocks.every((block) => block.askedHere && block.capture.data.rows.length === 3)).toBe(true)
  })

  it('stops offering it once every answer is from after the change', async () => {
    runQuery.mockResolvedValue(responseOf(rowsOf(3)))
    const { ref } = setupLocked(locked([asked('a')]))

    act(() => ref.current.onFilterLocksChange([NGUYEN]))
    expect(rerunAllBar()?.textContent).toContain('This report is now for Nguyen Family.')
    selectBlock('Data')
    fireEvent.click(within(panel()).getByTestId('report-builder-rerun'))

    await waitFor(() => expect(rerunAllBar()).toBeNull())
    expect(runQuery.mock.calls[0][0].filters).toStrictEqual([NGUYEN])
  })

  it('offers it when the host says it gave the report its lock after the answers came', () => {
    const report = locked([asked('a')])
    const { rerender } = render(<ReportBuilder authentication={AUTH} enableDataBlocks report={report} />)
    expect(rerunAllBar()).toBeNull()

    rerender(<ReportBuilder authentication={AUTH} enableDataBlocks report={report} lockChangedAt={Date.now()} />)
    expect(rerunAllBar()?.textContent).toContain('This report is now for Brown Family.')
  })

  it('offers it when the host gives the report a lock, and says when there is none', () => {
    const report = createEmptyReport({ blocks: [asked('a')] })
    const { rerender } = render(<ReportBuilder authentication={AUTH} enableDataBlocks report={report} />)
    expect(rerunAllBar()).toBeNull()

    rerender(
      <ReportBuilder authentication={AUTH} enableDataBlocks report={{ ...report, sessionFilterLocks: [BROWN] }} />,
    )
    expect(rerunAllBar()?.textContent).toContain('This report is now for Brown Family.')

    rerender(<ReportBuilder authentication={AUTH} enableDataBlocks report={report} />)
    expect(rerunAllBar()?.textContent).toContain('no longer locked to a filter')
  })

  it('shows after the title, on the page and as it prints', () => {
    setupLocked(locked([asked('a')], [BROWN, NGUYEN]))
    expect(screen.getAllByTestId('report-running-lock')[0].textContent).toBe(' · Brown Family +1')
  })

  it('is set in the panel when nothing is selected, with enableFilterLocks and the host’s words', () => {
    const labels = { title: 'Households', none: 'All households' }
    setupLocked(createEmptyReport(), { enableFilterLocks: true, filterLockLabels: labels })
    expect(within(panel()).getByText('Households')).toBeTruthy()
    expect(within(panel()).getByTestId('report-filter-lock-value').textContent).toBe('All households')
    expect(within(panel()).getByTestId('report-filter-lock-change').textContent).toBe('Change…')
  })

  it('isn’t in the panel without enableFilterLocks', () => {
    setupLocked(locked([]))
    expect(within(panel()).queryByTestId('report-filter-lock')).toBeNull()
  })
})

describe('the title where it shows on the page (RW-363)', () => {
  const BROWN = { key: 'household', value: 'Brown Family', filter_type: 'include', format_txt: 'Brown Family' }
  const LABELS = { title: 'Households', none: 'All households' }
  const heading = { id: 'h', type: 'heading', text: 'Overview', level: 2, width: 'full' }
  const withFrontMatter = (report) => ({ ...report, page: { ...report.page, coverPage: true, tableOfContents: true } })

  it('renames the report from the page’s header, as the title field does', () => {
    const { lastReport, container } = setup(createEmptyReport({ title: 'Quarterly review' }))
    const [title] = screen.getAllByTestId('report-running-title')
    expect(title.textContent).toBe('Quarterly review')
    expect(title.title).toBe('Click to rename the report')

    fireEvent.click(title)
    const input = screen.getByTestId('report-running-title-input')
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: 'Monthly review' } })
    expect(lastReport().title).toBe('Monthly review')
    expect(screen.getByTestId('report-builder-title').value).toBe('Monthly review')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.queryByTestId('report-running-title-input')).toBeNull()
    expect(screen.getAllByTestId('report-running-title')[0].textContent).toBe('Monthly review')
    // The toolbar's field says it can be changed too.
    expect(container.querySelector('.react-autoql-report-builder-title-pencil')).toBeTruthy()
  })

  it('puts the title back on Escape, and keeps a new one on Return or when the field is left', () => {
    const { lastReport } = setup(createEmptyReport({ title: 'Quarterly review' }))
    const rename = (to) => {
      fireEvent.click(screen.getAllByTestId('report-running-title')[0])
      const input = screen.getByTestId('report-running-title-input')
      fireEvent.change(input, { target: { value: to } })
      return input
    }

    fireEvent.keyDown(rename('Monthly review'), { key: 'Escape' })
    expect(screen.queryByTestId('report-running-title-input')).toBeNull()
    expect(lastReport().title).toBe('Quarterly review')

    fireEvent.keyDown(rename('Monthly review'), { key: 'Enter' })
    expect(lastReport().title).toBe('Monthly review')

    fireEvent.blur(rename('Yearly review'))
    expect(screen.queryByTestId('report-running-title-input')).toBeNull()
    expect(lastReport().title).toBe('Yearly review')
  })

  it('puts the toolbar’s title back on Escape too, and keeps a new one on Return', () => {
    const { lastReport } = setup(createEmptyReport({ title: 'Quarterly review' }))
    const field = screen.getByTestId('report-builder-title')

    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Monthly review' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(lastReport().title).toBe('Quarterly review')
    expect(document.activeElement).not.toBe(field)

    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Monthly review' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(lastReport().title).toBe('Monthly review')
  })

  it('opens the household picker from what the report is for, whatever was selected', async () => {
    setup(
      { ...createEmptyReport({ blocks: [heading] }), sessionFilterLocks: [BROWN] },
      { enableFilterLocks: true, filterLockLabels: LABELS },
    )
    selectBlock('Heading')
    expect(within(panel()).queryByTestId('report-filter-lock-change')).toBeNull()

    const [lock] = screen.getAllByTestId('report-running-lock-button')
    expect(lock.textContent).toBe('Brown Family')
    expect(lock.title).toBe('Change households in the side panel')
    fireEvent.click(lock)
    // Not only the setting, which may already be in view: its picker, so the click shows something.
    expect(within(panel()).getByTestId('report-filter-lock-change')).toBeTruthy()
    expect(await screen.findByPlaceholderText('Search & select a filter')).toBeTruthy()
  })

  it('works from the keyboard, and reads as it prints until it’s renamed', async () => {
    setup(
      { ...createEmptyReport({ title: 'Quarterly review' }), sessionFilterLocks: [BROWN] },
      { enableFilterLocks: true, filterLockLabels: LABELS },
    )
    const [title] = screen.getAllByTestId('report-running-title')
    expect(title.getAttribute('role')).toBe('button')
    expect(title.closest('.react-autoql-report-builder-running-title').textContent).toBe(
      'Quarterly review · Brown Family',
    )
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(screen.getByTestId('report-running-title-input')).toBeTruthy()
    fireEvent.keyDown(screen.getByTestId('report-running-title-input'), { key: 'Escape' })

    fireEvent.keyDown(screen.getAllByTestId('report-running-lock-button')[0], { key: ' ' })
    expect(await screen.findByPlaceholderText('Search & select a filter')).toBeTruthy()
  })

  it('scrolls the line to what a Tab reaches, and not for a click', () => {
    setup(
      { ...createEmptyReport({ title: 'Quarterly review' }), sessionFilterLocks: [BROWN] },
      { enableFilterLocks: true, filterLockLabels: LABELS },
    )
    const [lock] = screen.getAllByTestId('report-running-lock-button')
    lock.scrollIntoView = jest.fn()
    const matches = jest.spyOn(lock, 'matches')

    // A click focuses it without :focus-visible: the line stays as it prints.
    matches.mockReturnValue(false)
    act(() => lock.focus())
    expect(lock.scrollIntoView).not.toHaveBeenCalled()

    act(() => lock.blur())
    matches.mockImplementation((selector) => selector === ':focus-visible')
    act(() => lock.focus())
    expect(lock.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })

  it('leaves what the report is for as it is without enableFilterLocks', () => {
    setup({ ...createEmptyReport(), sessionFilterLocks: [BROWN] })
    expect(screen.queryByTestId('report-running-lock-button')).toBeNull()
    expect(screen.getAllByTestId('report-running-lock')[0].textContent).toBe(' · Brown Family')
  })

  // A report made for each household is titled "<its title> — <the household>" (RW-353).
  it('names the household once when the title already ends with it (RW-373)', () => {
    setup(
      { ...createEmptyReport({ title: 'Quarterly review — Brown Family' }), sessionFilterLocks: [BROWN] },
      { enableFilterLocks: true, filterLockLabels: LABELS },
    )
    const titles = screen.getAllByTestId('report-running-title')
    titles.forEach((title) =>
      expect(title.closest('.react-autoql-report-builder-running-title').textContent).toBe(
        'Quarterly review — Brown Family',
      ),
    )
    expect(screen.queryAllByTestId('report-running-lock')).toHaveLength(0)
    // It's still set in the side panel.
    expect(within(panel()).getByTestId('report-filter-lock-value').textContent).toBe('Brown Family')
  })

  it('still names the household when the title ends with another one (RW-373)', () => {
    const NGUYEN = { key: 'household', value: 'Nguyen Family', filter_type: 'include', format_txt: 'Nguyen Family' }
    setup(
      { ...createEmptyReport({ title: 'Quarterly review — Brown Family' }), sessionFilterLocks: [NGUYEN] },
      { enableFilterLocks: true, filterLockLabels: LABELS },
    )
    const [title] = screen.getAllByTestId('report-running-title')
    expect(title.closest('.react-autoql-report-builder-running-title').textContent).toBe(
      'Quarterly review — Brown Family · Nguyen Family',
    )
  })

  it('says what the cover and contents are made from, and opens their settings and the preview', async () => {
    setup(withFrontMatter(createEmptyReport({ blocks: [heading] })))
    expect(screen.getByText(/made from the report’s title and headings\./)).toBeTruthy()
    selectBlock('Heading')

    fireEvent.click(screen.getByTestId('report-front-matter-settings'))
    expect(document.activeElement).toBe(within(panel()).getByRole('switch', { name: 'Cover page' }))

    fireEvent.click(screen.getByTestId('report-front-matter-preview'))
    await waitFor(() => expect(screen.getByTestId('report-builder-toolbar-heading').textContent).toBe('Print preview'))
  })
})
