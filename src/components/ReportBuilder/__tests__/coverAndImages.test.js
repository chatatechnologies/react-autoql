import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ReportBuilder } from '..'
import { createEmptyReport } from '../model/reportSchema'
import { ImageFileError, readImageFile } from '../run/imageFile'

// Images, and a cover edited on its page (enableCoverAndImages, RW-391): Image blocks hold a picture chosen, dropped or
// pasted, with a caption; with Cover page on, the cover is the editor's first page, with a hero image, the title with a
// few lines under it, who the report is prepared for and by, and a disclosure. A report that has them prints them,
// whether or not the host turns the editing on.

// Charts aren't drawn in jsdom: QueryOutput is a stub, as in ReportBuilder.test.js.
jest.mock('../../QueryOutput', () => {
  const mockReact = require('react')
  return { QueryOutput: () => mockReact.createElement('div', { className: 'react-autoql-chart-container' }, 'chart') }
})
jest.mock('../run/brandingApi', () => ({ fetchBranding: jest.fn(), saveBranding: jest.fn() }))
jest.mock('../print/printFrame', () => {
  const actual = jest.requireActual('../print/printFrame')
  return { ...actual, printFrame: jest.fn(() => ({ printed: Promise.resolve(true), remove: jest.fn() })) }
})
// jsdom draws no pictures: what a file is read as is set by each test.
jest.mock('../run/imageFile', () => ({ ...jest.requireActual('../run/imageFile'), readImageFile: jest.fn() }))

const AUTH = { token: 't', apiKey: 'k', domain: 'https://example.test' }
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const IMAGE = { url: PNG, width: 1600, height: 900 }
const OTHER = { url: PNG, width: 400, height: 400 }
const BROWN = { key: 'household', value: 'Brown Family', filter_type: 'include', format_txt: 'Brown Family' }
const FILE = new File(['x'], 'chart.png', { type: 'image/png' })

const Host = ({ initial, spy, ...props }) => {
  const [report, setReport] = React.useState(initial)
  return (
    <ReportBuilder
      authentication={AUTH}
      report={report}
      onChange={(next) => {
        spy(next)
        setReport(next)
      }}
      {...props}
    />
  )
}

const setup = (initial = createEmptyReport(), props = {}) => {
  const spy = jest.fn()
  const utils = render(<Host initial={initial} spy={spy} enableCoverAndImages userName='Dana Okafor' {...props} />)
  return { ...utils, spy, lastReport: () => spy.mock.calls[spy.mock.calls.length - 1]?.[0] }
}

const palette = () => screen.getByRole('complementary', { name: 'Add a block' })
const panel = () => screen.getByTestId('report-builder-panel')
const pagesOf = (container) => Array.from(container.querySelectorAll('.react-autoql-report-builder-page'))
const choose = (testId, file = FILE) =>
  fireEvent.change(screen.getByTestId(`${testId}-file`), { target: { files: [file] } })
const filesOf = (file = FILE) => ({ files: [file], items: [], types: ['Files'] })

// What reading an image gives back, held until the test lets it go.
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const imageBlock = (props = {}) => ({ id: 'img', type: 'image', width: 'full', image: IMAGE, caption: '', ...props })
const withCover = (report, cover) => ({
  ...report,
  page: { ...report.page, coverPage: true },
  ...(cover ? { cover } : {}),
})

beforeEach(() => {
  readImageFile.mockReset()
})

describe('the Image block', () => {
  it('is in the palette only with enableCoverAndImages', () => {
    const { unmount } = setup(createEmptyReport(), { enableCoverAndImages: false })
    expect(within(palette()).queryByRole('button', { name: 'Image' })).toBeNull()
    unmount()
    setup()
    expect(within(palette()).getByRole('button', { name: 'Image' })).toBeTruthy()
  })

  it('arrives empty, and keeps the image chosen for it, saying so while it’s read', async () => {
    const reading = deferred()
    readImageFile.mockReturnValue(reading.promise)
    const { lastReport } = setup()
    fireEvent.click(within(palette()).getByRole('button', { name: 'Image' }))
    fireEvent.click(screen.getByTestId('report-builder-insert'))
    expect(lastReport().blocks).toMatchObject([{ type: 'image', image: null, caption: '' }])
    expect(screen.getByText('Add an image')).toBeTruthy()

    choose('report-builder-image-drop-choose')
    expect(readImageFile).toHaveBeenCalledWith(FILE)
    expect(screen.getByText('Reading the image…')).toHaveAttribute('role', 'status')
    await act(async () => reading.resolve(IMAGE))
    expect(lastReport().blocks[0].image).toStrictEqual(IMAGE)
    expect(screen.getByTestId('report-builder-image').getAttribute('src')).toBe(PNG)
    expect(screen.queryByText('Reading the image…')).toBeNull()
  })

  it('says why an image wasn’t kept, and keeps the report as it was', async () => {
    readImageFile.mockRejectedValue(new ImageFileError('type'))
    const { spy } = setup(createEmptyReport({ blocks: [imageBlock({ image: null })] }))
    choose('report-builder-image-drop-choose')
    expect(await screen.findByRole('alert')).toHaveTextContent('Use a PNG, JPEG, GIF, WebP or SVG image.')
    expect(spy).not.toHaveBeenCalled()
  })

  it('won’t keep an image that leaves the report too large to save', async () => {
    readImageFile.mockResolvedValue({ ...IMAGE, url: `data:image/png;base64,${'A'.repeat(4.6 * 1024 * 1024)}` })
    const { spy } = setup(createEmptyReport({ blocks: [imageBlock({ image: null })] }))
    choose('report-builder-image-drop-choose')
    expect(await screen.findByRole('alert')).toHaveTextContent('larger than the 5 MB a report can be')
    expect(spy).not.toHaveBeenCalled()
  })

  it('takes a caption written under it, and prints both; one with no image doesn’t print', async () => {
    const { container, lastReport } = setup(
      createEmptyReport({ blocks: [imageBlock(), imageBlock({ id: 'empty', image: null, caption: 'Not yet' })] }),
    )
    fireEvent.change(screen.getByTestId('report-builder-image-caption'), {
      target: { value: 'Asset allocation, from the custodian' },
    })
    expect(lastReport().blocks[0].caption).toBe('Asset allocation, from the custodian')

    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(container)).toHaveLength(1))
    const [page] = pagesOf(container)
    expect(within(page).getByRole('img', { name: 'Asset allocation, from the custodian' })).toBeTruthy()
    expect(within(page).getByText('Asset allocation, from the custodian')).toBeTruthy()
    expect(within(page).queryByText('Not yet')).toBeNull()
    expect(page.style.getPropertyValue('--react-autoql-report-builder-image-max')).toBe('8in')
  })

  it('takes an image dropped on it in place of its own, and shows its image in the panel', async () => {
    readImageFile.mockResolvedValue(OTHER)
    const { lastReport } = setup(createEmptyReport({ blocks: [imageBlock()] }))
    fireEvent.mouseDown(screen.getByRole('group', { name: 'Image' }))
    expect(within(panel()).getByTestId('report-builder-panel-image-thumb').getAttribute('src')).toBe(PNG)
    fireEvent.drop(screen.getByTestId('report-builder-image'), { dataTransfer: filesOf() })
    await waitFor(() => expect(lastReport().blocks).toHaveLength(1))
    expect(lastReport().blocks[0].image).toStrictEqual(OTHER)
  })

  it('makes an image pasted on the report a new Image block after the one selected', async () => {
    readImageFile.mockResolvedValue(IMAGE)
    const { lastReport } = setup(
      createEmptyReport({
        blocks: [
          { id: 'h', type: 'heading', text: 'Allocation', level: 2 },
          { id: 'p', type: 'text', text: 'Last.' },
        ],
      }),
    )
    fireEvent.mouseDown(screen.getAllByRole('group', { name: 'Heading' })[0])
    fireEvent.paste(screen.getAllByRole('group', { name: 'Heading' })[0], { clipboardData: filesOf() })
    expect(lastReport().blocks.map((block) => block.type)).toStrictEqual(['heading', 'image', 'text'])
    await waitFor(() => expect(lastReport().blocks[1].image).toStrictEqual(IMAGE))
    expect(screen.getByRole('group', { name: 'Image' })).toHaveAttribute('data-selected')
  })

  it('takes a pasted image into the selected Image block, and leaves a paste into words alone', async () => {
    readImageFile.mockResolvedValue(OTHER)
    const { lastReport } = setup(
      createEmptyReport({ blocks: [{ id: 'h', type: 'heading', text: 'Allocation', level: 2 }, imageBlock()] }),
    )
    fireEvent.paste(screen.getByDisplayValue('Allocation'), { clipboardData: filesOf() })
    expect(readImageFile).not.toHaveBeenCalled()

    fireEvent.mouseDown(screen.getByRole('group', { name: 'Image' }))
    fireEvent.paste(screen.getByRole('group', { name: 'Image' }), { clipboardData: filesOf() })
    await waitFor(() => expect(lastReport()?.blocks[1].image).toStrictEqual(OTHER))
    expect(lastReport().blocks).toHaveLength(2)
  })

  it('makes an image dropped anywhere else on the report a new Image block at its end', async () => {
    readImageFile.mockResolvedValue(IMAGE)
    const { lastReport } = setup(createEmptyReport({ blocks: [{ id: 'h', type: 'heading', text: 'A', level: 2 }] }))
    fireEvent.drop(screen.getByTestId('report-builder'), { dataTransfer: filesOf() })
    await waitFor(() => expect(lastReport()?.blocks[1]?.image).toStrictEqual(IMAGE))
    expect(lastReport().blocks.map((block) => block.type)).toStrictEqual(['heading', 'image'])
  })

  it('isn’t added to by a paste or a drop without enableCoverAndImages, and still prints', async () => {
    const { container, spy } = setup(createEmptyReport({ blocks: [imageBlock({ caption: 'Kept' })] }), {
      enableCoverAndImages: false,
    })
    fireEvent.drop(screen.getByTestId('report-builder'), { dataTransfer: filesOf() })
    fireEvent.paste(screen.getByTestId('report-builder'), { clipboardData: filesOf() })
    expect(readImageFile).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(container)).toHaveLength(1))
    expect(within(pagesOf(container)[0]).getByText('Kept')).toBeTruthy()
  })
})

describe('the cover, edited on its page', () => {
  const report = () => ({ ...withCover(createEmptyReport({ title: 'Q3 review' })), sessionFilterLocks: [BROWN] })

  it('is the editor’s first page with Cover page on, its lines from what the report is for and who’s signed in', () => {
    setup(report())
    expect(screen.getByTestId('report-builder-cover-sheet')).toBeTruthy()
    expect(screen.getByTestId('report-cover-title')).toHaveValue('Q3 review')
    expect(screen.getByTestId('report-cover-preparedFor')).toHaveValue('Brown Family')
    expect(screen.getByTestId('report-cover-preparedBy')).toHaveValue('Dana Okafor')
    expect(screen.queryByText(/Starts with a cover page/)).toBeNull()
  })

  it('isn’t, without enableCoverAndImages, and isn’t without Cover page', () => {
    const { unmount } = setup(report(), { enableCoverAndImages: false })
    expect(screen.queryByTestId('report-builder-cover-sheet')).toBeNull()
    expect(screen.getByText(/Starts with a cover page/)).toBeTruthy()
    unmount()
    setup(createEmptyReport())
    expect(screen.queryByTestId('report-builder-cover-sheet')).toBeNull()
  })

  it('says only that a table of contents comes before the first page', () => {
    const contents = { ...report(), page: { ...report().page, tableOfContents: true } }
    setup({ ...contents, blocks: [{ id: 'h', type: 'heading', text: 'Overview', level: 1 }] })
    expect(screen.getByText(/A table of contents comes before this page/)).toBeTruthy()
  })

  it('renames the report from its title', () => {
    const { lastReport } = setup(report())
    fireEvent.change(screen.getByTestId('report-cover-title'), { target: { value: 'Q3 household review' } })
    expect(lastReport().title).toBe('Q3 household review')
  })

  it('types over a line, goes back to its default once emptied, and Escape puts back what it said', () => {
    const { lastReport } = setup(report())
    const line = screen.getByTestId('report-cover-preparedFor')
    fireEvent.focus(line)
    fireEvent.change(line, { target: { value: 'John and Mary Brown' } })
    expect(lastReport().cover).toStrictEqual({ preparedFor: 'John and Mary Brown' })

    fireEvent.change(line, { target: { value: '' } })
    expect('cover' in lastReport()).toBe(false)
    expect(line).toHaveValue('')
    expect(line).toHaveAttribute('placeholder', 'Brown Family')
    fireEvent.blur(line)
    expect(line).toHaveValue('Brown Family')

    fireEvent.focus(line)
    fireEvent.change(line, { target: { value: 'Someone else' } })
    fireEvent.keyDown(line, { key: 'Escape' })
    expect('cover' in lastReport()).toBe(false)
    expect(line).toHaveValue('Brown Family')
  })

  it('takes the text under the title and the disclosure as formatted text', () => {
    const { lastReport } = setup(report())
    act(() => {
      screen.getByTestId('report-cover-text').editor.commands.insertContent('A look at the quarter.')
    })
    act(() => {
      screen.getByTestId('report-cover-disclosure').editor.commands.insertContent('Past performance is no guarantee.')
    })
    expect(lastReport().cover).toStrictEqual({
      text: 'A look at the quarter.',
      disclosure: 'Past performance is no guarantee.',
    })
  })

  it('shows its settings in the panel when selected: its image, and its lines on or off', async () => {
    readImageFile.mockResolvedValue(IMAGE)
    const { lastReport } = setup(report())
    fireEvent.mouseDown(screen.getByTestId('report-builder-cover-sheet'))
    expect(panel()).toHaveAttribute('aria-label', 'Cover page')
    expect(within(panel()).getByText(/Shows what the report is for, Brown Family/)).toBeTruthy()
    expect(within(panel()).getByText(/Shows your name, Dana Okafor/)).toBeTruthy()

    fireEvent.click(within(panel()).getByRole('switch', { name: 'Prepared for' }))
    expect(lastReport().cover).toStrictEqual({ preparedFor: null })
    expect(screen.queryByTestId('report-cover-preparedFor')).toBeNull()
    fireEvent.click(within(panel()).getByRole('switch', { name: 'Prepared for' }))
    expect('cover' in lastReport()).toBe(false)

    choose('report-builder-panel-cover-image-choose')
    await waitFor(() => expect(lastReport().cover).toStrictEqual({ image: IMAGE }))
    expect(screen.getByTestId('report-cover-hero')).toBeTruthy()
    fireEvent.click(within(panel()).getByTestId('report-builder-panel-cover-image-remove'))
    expect('cover' in lastReport()).toBe(false)
  })

  it('puts a line’s default back after it was typed over', () => {
    const { lastReport } = setup(withCover(report(), { preparedBy: 'Someone else' }))
    expect(screen.getByTestId('report-cover-preparedBy')).toHaveValue('Someone else')
    fireEvent.mouseDown(screen.getByTestId('report-builder-cover-sheet'))
    expect(within(panel()).getByText('As typed on the cover.')).toBeTruthy()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Use “Dana Okafor”' }))
    expect('cover' in lastReport()).toBe(false)
  })

  it('takes a hero image dropped where one goes, or pasted while it’s selected', async () => {
    readImageFile.mockResolvedValueOnce(IMAGE).mockResolvedValueOnce(OTHER)
    const { lastReport } = setup(report())
    fireEvent.drop(screen.getByTestId('report-cover-image-drop'), { dataTransfer: filesOf() })
    await waitFor(() => expect(lastReport()?.cover).toStrictEqual({ image: IMAGE }))
    fireEvent.mouseDown(screen.getByTestId('report-builder-cover-sheet'))
    fireEvent.paste(screen.getByTestId('report-builder-cover-sheet'), { clipboardData: filesOf() })
    await waitFor(() => expect(lastReport().cover).toStrictEqual({ image: OTHER }))
    expect(lastReport().blocks).toHaveLength(0)
  })
})

describe('the cover, printed', () => {
  const coverOf = (container) => pagesOf(container)[0]

  it('has its hero image, its words, its lines and its disclosure', async () => {
    const report = {
      ...withCover(createEmptyReport({ title: 'Q3 review' }), {
        image: IMAGE,
        text: 'A look at **the quarter**.',
        preparedBy: 'Dana Okafor, CFP',
        disclosure: 'Past performance is no guarantee of future results.',
      }),
      sessionFilterLocks: [BROWN],
    }
    const { container } = setup(report)
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(container).length).toBeGreaterThan(0))
    const cover = coverOf(container)
    expect(within(cover).getByTestId('report-cover-hero')).toBeTruthy()
    expect(within(cover).getByRole('heading', { name: 'Q3 review' })).toBeTruthy()
    expect(within(cover).getByTestId('report-cover-text').innerHTML).toContain('<strong>the quarter</strong>')
    expect(within(cover).getByTestId('report-cover-preparedFor')).toHaveTextContent('Brown Family')
    expect(within(cover).getByTestId('report-cover-preparedBy')).toHaveTextContent('Dana Okafor, CFP')
    expect(within(cover).getByTestId('report-cover-disclosure')).toHaveTextContent('Past performance is no guarantee')
    expect(within(cover).queryByTestId('report-cover-lock')).toBeNull()
  })

  it('leaves off a line taken off, or with nothing to say', async () => {
    const report = { ...withCover(createEmptyReport(), { preparedFor: null }), sessionFilterLocks: [BROWN] }
    const { container } = setup(report, { userName: undefined })
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(container).length).toBeGreaterThan(0))
    expect(within(coverOf(container)).queryByTestId('report-cover-preparedFor')).toBeNull()
    expect(within(coverOf(container)).queryByTestId('report-cover-preparedBy')).toBeNull()
  })

  it('is the plain cover without enableCoverAndImages, unless the report has a cover of its own', async () => {
    const plain = { ...withCover(createEmptyReport({ title: 'Q3 review' })), sessionFilterLocks: [BROWN] }
    const { container, unmount } = setup(plain, { enableCoverAndImages: false })
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(container).length).toBeGreaterThan(0))
    expect(within(coverOf(container)).getByTestId('report-cover-lock')).toHaveTextContent('Brown Family')
    unmount()

    const own = setup(withCover(plain, { preparedBy: 'Dana Okafor' }), { enableCoverAndImages: false })
    fireEvent.click(screen.getByTestId('report-builder-open-preview'))
    await waitFor(() => expect(pagesOf(own.container).length).toBeGreaterThan(0))
    const cover = coverOf(own.container)
    expect(within(cover).getByTestId('report-cover-preparedBy')).toHaveTextContent('Dana Okafor')
    expect(within(cover).getByTestId('report-cover-preparedFor')).toHaveTextContent('Brown Family')
  })
})
