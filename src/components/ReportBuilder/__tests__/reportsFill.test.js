import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { Reports } from '../workspace/Reports'
import {
  createReportFolder,
  createReportFromTemplate,
  fetchReport,
  fetchReportDataStatus,
  fetchReportFolders,
  fetchReports,
  fetchReportTags,
  ReportsApiError,
  saveReport,
} from '../run/reportsApi'
import { captureQuestion } from '../run/captureRun'
import { lookUpFilterLock } from '../run/filterLockLookup'
import { batchFolderOf, madeForBatch, picksUp } from '../workspace/documents'
import { loadStoppedBatch, saveStoppedBatch } from '../workspace/tabs'

// A report started from a template (enableTemplates): made from it, then shown read-only while AutoQL fills in its data,
// read again as blocks fill, and said how it went. The waits are short here, so the fill can be followed in real time.

jest.mock('../workspace/reportsConstants', () => ({
  ...jest.requireActual('../workspace/reportsConstants'),
  FILL_POLL_MS: 5,
  FILL_POLL_MAX_MS: 20,
  FILL_STALL_MS: 150,
}))

// Questions asked from this page, filling in a report AutoQL doesn't fill itself: they answer when a test says.
jest.mock('../run/captureRun', () => ({ captureQuestion: jest.fn() }))

// A household picked by name, looked up as its report is made (RW-371).
jest.mock('../run/filterLockLookup', () => ({ lookUpFilterLock: jest.fn() }))

jest.mock('../run/reportsApi', () => {
  const actual = jest.requireActual('../run/reportsApi')
  return {
    ...actual,
    fetchReports: jest.fn(),
    fetchReport: jest.fn(),
    saveReport: jest.fn(),
    createReport: jest.fn(),
    createReportFolder: jest.fn(),
    createReportFromTemplate: jest.fn(),
    fetchReportDataStatus: jest.fn(),
    fetchReportFolders: jest.fn(),
    fetchReportTags: jest.fn(),
  }
})

// The builder is a stand-in that shows what it was given and hands back edits.
const mockBuilder = { props: null }
jest.mock('../ReportBuilder', () => ({
  ReportBuilder: (props) => {
    mockBuilder.props = props
    return (
      <div data-test='builder' data-readonly={props.readOnly || undefined}>
        <span data-test='builder-title'>{props.report?.title}</span>
        {props.toolbarStatus}
      </div>
    )
  },
}))

const mockDialogs = { newReport: null, saveAsTemplate: null, manage: null }
jest.mock('../workspace/NewReportDialog', () => ({
  NewReportDialog: (props) => {
    mockDialogs.newReport = props
    return <div data-test='new-report-dialog' />
  },
}))
jest.mock('../workspace/SaveAsTemplateDialog', () => ({
  SaveAsTemplateDialog: (props) => {
    mockDialogs.saveAsTemplate = props
    return <div data-test='save-as-template-dialog' />
  },
}))
jest.mock('../workspace/ManageTemplatesDialog', () => ({
  ManageTemplatesDialog: (props) => {
    mockDialogs.manage = props
    return <div data-test='manage-templates-dialog' />
  },
}))

// The template editor is a stand-in too, which shows what it was given.
const mockEditor = { props: null, saveNow: jest.fn(), unsaved: false }
jest.mock('../workspace/TemplateEditor', () => {
  const React = require('react')
  class TemplateEditor extends React.Component {
    saveNow = () => mockEditor.saveNow()
    hasUnsaved = () => mockEditor.unsaved
    render() {
      mockEditor.props = this.props
      return <div data-test='template-editor' />
    }
  }
  return { TemplateEditor }
})

const b64url = (value) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const AUTH = { apiKey: 'key', domain: 'https://example.test', token: `h.${b64url({ project_id: 'p1' })}.s` }

const T = 'cccccccc-0000-4000-8000-000000000003'
const A = 'aaaaaaaa-0000-4000-8000-000000000001'

const answered = {
  version: 1,
  capturedAt: '2026-10-28T18:00:00Z',
  displayType: 'table',
  data: { columns: [{ name: 'aum' }], rows: [[1]], count_rows: 1 },
  config: {},
}
const dataBlock = (id, capture) => ({
  id,
  type: 'data',
  rows: 25,
  source: { type: 'query', query: `question ${id}` },
  askedHere: true,
  ...(capture ? { capture } : {}),
})
const documentOf = (blocks) => ({ schemaVersion: 1, title: 'Quarterly review', page: {}, blocks })
const stored = ({ id = T, version = 1, dataStatus = 'NONE', dataErrors = [], blocks = [] } = {}) => ({
  id,
  title: 'Quarterly review',
  sizeBytes: 100,
  version,
  folderId: null,
  tagIds: [],
  templateId: 'tp1',
  dataStatus,
  createdAt: '2026-10-28T18:00:00Z',
  updatedAt: '2026-10-28T18:00:00Z',
  projectId: 'p1',
  dataErrors,
  report: documentOf(blocks),
})

const homeProps = { current: null }
const renderHome = (home) => {
  homeProps.current = home
  return <div data-test='home' />
}

const setup = (props = {}) =>
  render(
    <Reports
      authentication={AUTH}
      renderHome={renderHome}
      storageKeyPrefix='test.'
      saveDelay={0}
      enableTemplates
      {...props}
    />,
  )

const fillNotice = () => screen.queryByTestId('reports-fill-notice')

// A fill's heartbeat (data_heartbeat_at), the nth time it moved on.
const heartbeat = (n) => new Date(Date.UTC(2026, 10, 9, 18) + n * 1000).toISOString()

// New report › Start from a template, as the dialog does it (`start`: more it says, such as the template's name).
const startFromTemplate = async (start = {}) => {
  await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
  fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
  expect(mockDialogs.newReport.enableTemplates).toBe(true)
  await act(() => mockDialogs.newReport.onStartFromTemplate({ templateId: 'tp1', id: T, ...start }))
}

beforeEach(() => {
  jest.clearAllMocks()
  localStorage.clear()
  mockBuilder.props = null
  mockDialogs.newReport = null
  mockEditor.props = null
  mockEditor.unsaved = false
  homeProps.current = null
  fetchReports.mockResolvedValue({ reports: [] })
  fetchReportFolders.mockResolvedValue([{ id: 'f1', name: 'Clients', reportCount: 0 }])
  fetchReportTags.mockResolvedValue([])
  saveReport.mockImplementation(async ({ id, version }) => ({ id, version: version + 1, updatedAt: 'now' }))
  captureQuestion.mockReturnValue(new Promise(() => {}))
})

describe('starting a report from a template', () => {
  it('makes it in the folder the home page shows, asking in the browser’s time zone, and opens it as it came back', async () => {
    // No questions in it, so there's nothing to fill in.
    createReportFromTemplate.mockResolvedValue({ ...stored(), created: true })
    setup({ newReportFolderId: 'f1' })
    await waitFor(() => expect(homeProps.current?.folders).toHaveLength(1))

    await startFromTemplate()

    expect(createReportFromTemplate).toHaveBeenCalledWith({
      authentication: AUTH,
      id: T,
      templateId: 'tp1',
      folderId: 'f1',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(screen.getByTestId('builder-title')).toHaveTextContent('Quarterly review')
    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.dataFill).toBeNull()
    expect(fetchReport).not.toHaveBeenCalled()
    expect(fetchReportDataStatus).not.toHaveBeenCalled()
    expect(homeProps.current.reports[0]).toMatchObject({ id: T, templateId: 'tp1', dataStatus: 'NONE' })
    expect(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'Quarterly review' })).toBeTruthy()
  })

  it('hands the dialog why a template couldn’t be started, and opens nothing', async () => {
    createReportFromTemplate.mockRejectedValue(new ReportsApiError({ status: 404, code: 'REPORT_TEMPLATE_NOT_FOUND' }))
    setup()
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))

    await expect(
      act(() => mockDialogs.newReport.onStartFromTemplate({ templateId: 'tp1', id: T })),
    ).rejects.toMatchObject({ code: 'REPORT_TEMPLATE_NOT_FOUND' })
    expect(screen.queryByTestId('builder')).toBeNull()
    expect(screen.getByTestId('new-report-dialog')).toBeTruthy()
  })
})

// AutoQL makes it from the template's document, titled as the report the template was saved from ('Quarterly review'
// here): it's titled with the template's name once it can be changed.
describe('a report started from a template, titled with the template’s name', () => {
  const tab = (name) => within(screen.getByTestId('reports-tabs')).queryByRole('button', { name })
  const savedAs = (title, rest = {}) =>
    expect(saveReport).toHaveBeenCalledWith(
      expect.objectContaining({ id: T, ...rest, report: expect.objectContaining({ title }) }),
    )

  it('is titled with it from the start when it’s filled in here', async () => {
    createReportFromTemplate.mockResolvedValue({ ...stored({ blocks: [dataBlock('d1')] }), created: true })
    setup()
    await startFromTemplate({ title: 'Monthly review' })

    expect(screen.getByTestId('builder-title')).toHaveTextContent('Monthly review')
    expect(tab('Monthly review')).toBeTruthy()
    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ query: 'question d1' }))
    await waitFor(() => savedAs('Monthly review'))
    expect(localStorage.getItem('test.reportPendingTitles')).toBeNull()
  })

  it('is titled with it once AutoQL’s fill is over, not while it fills', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus
      .mockResolvedValueOnce({ dataStatus: 'RUNNING', version: 2, dataErrors: [] })
      .mockResolvedValue({ dataStatus: 'DONE', version: 3, dataErrors: [] })
    fetchReport.mockResolvedValue({
      ...stored({ version: 3, dataStatus: 'DONE' }),
      report: documentOf([dataBlock('d1', answered)]),
    })
    setup()
    await startFromTemplate({ title: 'Monthly review' })

    // Not while it's filled in: what the fill leaves would take its place.
    expect(mockBuilder.props.readOnly).toBe(true)
    expect(screen.getByTestId('builder-title')).toHaveTextContent('Quarterly review')

    await waitFor(() => expect(screen.getByTestId('builder-title')).toHaveTextContent('Monthly review'))
    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.report.blocks[0].capture).toEqual(answered)
    expect(tab('Monthly review')).toBeTruthy()
    await waitFor(() => savedAs('Monthly review', { version: 3 }))
  })

  it('keeps it in this browser, so the report is titled with it after a reload while it filled', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
    const page = setup()
    await startFromTemplate({ title: 'Monthly review' })
    expect(JSON.parse(localStorage.getItem('test.reportPendingTitles'))).toStrictEqual({ [T]: 'Monthly review' })
    page.unmount()

    // The page opened again on the report, once its fill is over.
    fetchReports.mockResolvedValue({ reports: [{ ...stored(), report: undefined }] })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataErrors: [] })
    fetchReport.mockResolvedValue({
      ...stored({ version: 3, dataStatus: 'DONE' }),
      report: documentOf([dataBlock('d1', answered)]),
    })
    setup({ shownReportId: T })

    await waitFor(() => expect(mockBuilder.props?.report.title).toBe('Monthly review'))
    await waitFor(() => savedAs('Monthly review'))
    expect(localStorage.getItem('test.reportPendingTitles')).toBeNull()
  })

  it('keeps nothing for a report already titled with it', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
    setup()
    await startFromTemplate({ title: ' Quarterly review ' })

    expect(screen.getByTestId('builder-title')).toHaveTextContent('Quarterly review')
    expect(localStorage.getItem('test.reportPendingTitles')).toBeNull()
  })
})

describe('a report started from a template for a filter lock (RW-351)', () => {
  const BROWN = { key: 'household', value: 'Brown Family', filter_type: 'include', format_txt: 'Brown Family' }
  const startFor = async (locks) => {
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    await act(() => mockDialogs.newReport.onStartFromTemplate({ templateId: 'tp1', id: T, sessionFilterLocks: locks }))
  }
  const filledLater = (report) => {
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataErrors: [] })
    fetchReport.mockResolvedValue({ ...stored({ version: 3, dataStatus: 'DONE' }), report })
  }

  it('asks AutoQL to make it for the lock, and leaves a report it made that way as it is', async () => {
    const report = { ...documentOf([dataBlock('d1', answered)]), sessionFilterLocks: [BROWN] }
    createReportFromTemplate.mockResolvedValue({ ...stored({ dataStatus: 'PENDING' }), report, created: true })
    filledLater(report)
    setup({ enableFilterLocks: true })
    expect(mockDialogs.newReport).toBeNull()
    await startFor([{ ...BROWN, isSession: true }])

    expect(createReportFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ sessionFilterLocks: [BROWN] }))
    await waitFor(() => expect(mockBuilder.props.readOnly).toBe(false))
    expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN])
    expect(saveReport).not.toHaveBeenCalled()
  })

  it('puts the lock on a report AutoQL made without it, once its fill is over, and saves it', async () => {
    const report = documentOf([dataBlock('d1', answered)])
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    filledLater(report)
    setup({ enableFilterLocks: true })
    await startFor([BROWN])

    // Not while it's filled in: what the fill leaves would take its place.
    expect(mockBuilder.props.readOnly).toBe(true)
    expect(mockBuilder.props.report.sessionFilterLocks).toBeUndefined()

    await waitFor(() => expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN]))
    expect(mockBuilder.props.readOnly).toBe(false)
    // The builder hears when, to offer Rerun all for the answers the fill left.
    expect(typeof mockBuilder.props.lockChangedAt).toBe('number')
    await waitFor(() =>
      expect(saveReport).toHaveBeenCalledWith(
        expect.objectContaining({
          id: T,
          version: 3,
          report: expect.objectContaining({ sessionFilterLocks: [BROWN] }),
        }),
      ),
    )
  })

  it('puts the lock on and titles it with the template’s name together, once its fill is over', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    filledLater(documentOf([dataBlock('d1', answered)]))
    setup({ enableFilterLocks: true })
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    await act(() =>
      mockDialogs.newReport.onStartFromTemplate({
        templateId: 'tp1',
        title: 'Monthly review',
        id: T,
        sessionFilterLocks: [BROWN],
      }),
    )

    await waitFor(() => expect(mockBuilder.props.report.title).toBe('Monthly review'))
    expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN])
    await waitFor(() =>
      expect(saveReport).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: T,
          version: 3,
          report: expect.objectContaining({ title: 'Monthly review', sessionFilterLocks: [BROWN] }),
        }),
      ),
    )
  })

  it('asks every question with the lock from the start when it’s filled in here', async () => {
    createReportFromTemplate.mockResolvedValue({ ...stored({ blocks: [dataBlock('d1')] }), created: true })
    setup({ enableFilterLocks: true })
    await startFor([BROWN])

    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ query: 'question d1', filters: [BROWN] }))
    expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN])
    // Asked with it from the start: nothing to rerun.
    expect(mockBuilder.props.lockChangedAt).toBeUndefined()
  })

  it('fills it in here as of after the lock is on, so its answers aren’t taken for older than the lock', async () => {
    let madeAt
    createReportFromTemplate.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      madeAt = Date.now()
      return { ...stored({ blocks: [dataBlock('d1')] }), created: true }
    })
    setup({ enableFilterLocks: true })
    await startFor([BROWN])

    expect(captureQuestion).toHaveBeenCalledTimes(1)
    expect(Date.parse(captureQuestion.mock.calls[0][0].capturedAt)).toBeGreaterThanOrEqual(madeAt)
  })

  it('keeps a lock AutoQL didn’t in this browser, so it’s put on after a reload while the report filled', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
    const page = setup({ enableFilterLocks: true })
    await startFor([BROWN])
    expect(JSON.parse(localStorage.getItem('test.reportPendingLocks'))).toStrictEqual({ [T]: [BROWN] })
    page.unmount()

    // The page opened again on the report, once its fill is over.
    fetchReports.mockResolvedValue({ reports: [{ ...stored(), report: undefined }] })
    filledLater(documentOf([dataBlock('d1', answered)]))
    setup({ enableFilterLocks: true, shownReportId: T })

    await waitFor(() => expect(mockBuilder.props?.report.sessionFilterLocks).toStrictEqual([BROWN]))
    expect(typeof mockBuilder.props.lockChangedAt).toBe('number')
    await waitFor(() =>
      expect(saveReport).toHaveBeenCalledWith(
        expect.objectContaining({ id: T, report: expect.objectContaining({ sessionFilterLocks: [BROWN] }) }),
      ),
    )
    expect(localStorage.getItem('test.reportPendingLocks')).toBeNull()
  })

  // A template that kept a lock, which AutoQL's copy of it then comes with: what's picked is what the report is for.
  const copyLockedTo = (lock, { dataStatus } = {}) => ({
    ...stored({ dataStatus, blocks: [dataBlock('d1')] }),
    report: { ...documentOf([dataBlock('d1')]), sessionFilterLocks: [lock] },
    created: true,
  })

  it('makes it for everything when no lock is picked, even if AutoQL’s copy came with one', async () => {
    createReportFromTemplate.mockResolvedValue(copyLockedTo(BROWN))
    setup({ enableFilterLocks: true })
    await startFor(undefined)

    expect(createReportFromTemplate).toHaveBeenCalledWith(
      expect.not.objectContaining({ sessionFilterLocks: expect.anything() }),
    )
    expect(captureQuestion.mock.calls.map(([options]) => options.filters)).toStrictEqual([undefined])
    expect(mockBuilder.props.report.sessionFilterLocks).toBeUndefined()
    expect(mockBuilder.props.lockChangedAt).toBeUndefined()
  })

  it('sends none picked over a template’s own lock as it is, and makes it for everything', async () => {
    createReportFromTemplate.mockResolvedValue(copyLockedTo(BROWN))
    setup({ enableFilterLocks: true })
    await startFor([])

    expect(createReportFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ sessionFilterLocks: [] }))
    expect(captureQuestion.mock.calls.map(([options]) => options.filters)).toStrictEqual([undefined])
    expect(mockBuilder.props.report.sessionFilterLocks).toBeUndefined()
  })

  it('takes a lock AutoQL’s copy came with off when none is picked, once its fill is over', async () => {
    createReportFromTemplate.mockResolvedValue(copyLockedTo(BROWN, { dataStatus: 'PENDING' }))
    filledLater({ ...documentOf([dataBlock('d1', answered)]), sessionFilterLocks: [BROWN] })
    setup({ enableFilterLocks: true })
    await startFor(undefined)

    expect(mockBuilder.props.readOnly).toBe(true)
    expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN])

    await waitFor(() => expect(mockBuilder.props.report.sessionFilterLocks).toBeUndefined())
    expect(mockBuilder.props.readOnly).toBe(false)
    // The answers the fill left may be for the copy's lock: the builder offers Rerun all.
    expect(typeof mockBuilder.props.lockChangedAt).toBe('number')
    await waitFor(() =>
      expect(saveReport).toHaveBeenCalledWith(
        expect.objectContaining({
          id: T,
          version: 3,
          report: expect.not.objectContaining({ sessionFilterLocks: expect.anything() }),
        }),
      ),
    )
  })

  it('leaves a report as AutoQL made it, the template’s lock and all, when no choice was made', async () => {
    // A host without filter locks: the dialog sends none.
    createReportFromTemplate.mockResolvedValue(copyLockedTo(BROWN))
    setup()
    await startFromTemplate()

    expect(createReportFromTemplate.mock.calls[0][0]).not.toHaveProperty('sessionFilterLocks')
    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ query: 'question d1', filters: [BROWN] }))
    expect(mockBuilder.props.report.sessionFilterLocks).toStrictEqual([BROWN])
    expect(localStorage.getItem('test.reportPendingLocks')).toBeNull()
  })
})

describe('a report whose data AutoQL fills in', () => {
  it('is read-only while it fills, read again as blocks fill, then says how it went and saves from there', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1'), dataBlock('d2')] }),
      created: true,
    })
    fetchReportDataStatus
      .mockResolvedValueOnce({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
      .mockResolvedValueOnce({ dataStatus: 'RUNNING', version: 2, dataErrors: [] })
      .mockResolvedValue({
        dataStatus: 'PARTIAL',
        version: 3,
        dataErrors: [{ blockId: 'd2', reason: 'not_confident' }],
      })
    fetchReport
      .mockResolvedValueOnce(
        stored({ version: 2, dataStatus: 'RUNNING', blocks: [dataBlock('d1', answered), dataBlock('d2')] }),
      )
      .mockResolvedValue(
        stored({
          version: 3,
          dataStatus: 'PARTIAL',
          dataErrors: [{ blockId: 'd2', reason: 'not_confident' }],
          blocks: [dataBlock('d1', answered), dataBlock('d2')],
        }),
      )
    setup()
    await startFromTemplate()

    expect(mockBuilder.props.readOnly).toBe(true)
    expect(mockBuilder.props.dataFill).toEqual({ state: 'filling' })
    expect(mockBuilder.props.toolbarStatus).toBeUndefined()
    expect(fillNotice()).toHaveTextContent(
      'Filling in your data: 0 of 2 blocks so far. You can edit the report once it’s done.',
    )
    // Nothing changes it meanwhile.
    act(() => mockBuilder.props.onChange(documentOf([])))
    expect(saveReport).not.toHaveBeenCalled()

    await waitFor(() => expect(fillNotice()).toHaveTextContent('Filling in your data: 1 of 2 blocks so far.'))
    await waitFor(() => expect(mockBuilder.props.readOnly).toBe(false))
    expect(fetchReport).toHaveBeenCalledTimes(2)
    expect(mockBuilder.props.dataFill).toEqual({ state: 'filled', errors: { d2: { reason: 'not_confident' } } })
    expect(fillNotice()).toHaveTextContent(
      '1 of 2 blocks were filled in. Select the others to see why, and Rerun them.',
    )

    // Its next save is from the version the fill left.
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Q3 review' }))
    await waitFor(() => expect(saveReport).toHaveBeenCalledWith(expect.objectContaining({ id: T, version: 3 })))

    // The home page's list has how it went, too.
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'All reports' }))
    expect(homeProps.current.reports[0].dataStatus).toBe('PARTIAL')
  })

  it('says when every block was filled in', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1'), dataBlock('d2')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataErrors: [] })
    fetchReport.mockResolvedValue(
      stored({ version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered), dataBlock('d2', answered)] }),
    )
    setup()
    await startFromTemplate()

    await waitFor(() => expect(fillNotice()).toHaveTextContent('Your data is in: all 2 blocks were filled in.'))
    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.dataFill).toBeNull()
  })

  it('says the data is in once the blocks it couldn’t fill were rerun', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1'), dataBlock('d2')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({
      dataStatus: 'PARTIAL',
      version: 2,
      dataErrors: [{ blockId: 'd2', reason: 'timeout' }],
    })
    fetchReport.mockResolvedValue(
      stored({
        version: 2,
        dataStatus: 'PARTIAL',
        dataErrors: [{ blockId: 'd2', reason: 'timeout' }],
        blocks: [dataBlock('d1', answered), dataBlock('d2')],
      }),
    )
    setup()
    await startFromTemplate()
    await waitFor(() => expect(fillNotice()).toHaveTextContent('1 of 2 blocks were filled in.'))

    // Rerun answered the other one.
    act(() =>
      mockBuilder.props.onChange({
        ...mockBuilder.props.report,
        blocks: [dataBlock('d1', answered), dataBlock('d2', answered)],
      }),
    )
    expect(fillNotice()).toHaveTextContent('Your data is in: all 2 blocks were filled in.')
  })

  it('says when no block could be filled in, whatever the status says', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({
      dataStatus: 'PARTIAL',
      version: 1,
      dataErrors: [{ blockId: 'd1', reason: 'no_data' }],
    })
    fetchReport.mockResolvedValue(
      stored({ dataStatus: 'PARTIAL', dataErrors: [{ blockId: 'd1', reason: 'no_data' }], blocks: [dataBlock('d1')] }),
    )
    setup()
    await startFromTemplate()
    await waitFor(() =>
      expect(fillNotice()).toHaveTextContent('The block couldn’t be filled in. Select it to see why, and Rerun it.'),
    )
  })

  it('takes a fill with no news for long enough to have stopped, and lets the report be changed', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
    setup()
    await startFromTemplate()
    expect(mockBuilder.props.readOnly).toBe(true)

    await waitFor(() => expect(mockBuilder.props.readOnly).toBe(false))
    expect(fillNotice()).toHaveTextContent('Filling in your data stopped before it finished.')
    expect(fetchReport).not.toHaveBeenCalled()
  })

  it('counts a heartbeat that moves on as news, so a slow fill isn’t taken to have stopped (RW-366)', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    // No block filled for twice as long as a fill can go without news, but its questions asked all along.
    const started = Date.now()
    let beats = 0
    fetchReportDataStatus.mockImplementation(async () =>
      Date.now() - started < 300
        ? { dataStatus: 'RUNNING', version: 1, dataHeartbeatAt: heartbeat(++beats), dataErrors: [] }
        : { dataStatus: 'DONE', version: 2, dataHeartbeatAt: null, dataErrors: [] },
    )
    fetchReport.mockResolvedValue(stored({ version: 2, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] }))
    setup()
    await startFromTemplate()

    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(mockBuilder.props.readOnly).toBe(true)
    await waitFor(() => expect(fillNotice()).toHaveTextContent('Your data is in.'))
  })

  it('takes a fill whose heartbeat stopped moving to have stopped, as one with no news', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockResolvedValue({
      dataStatus: 'RUNNING',
      version: 1,
      dataHeartbeatAt: heartbeat(1),
      dataErrors: [],
    })
    setup()
    await startFromTemplate()

    await waitFor(() => expect(mockBuilder.props.readOnly).toBe(false))
    expect(fillNotice()).toHaveTextContent('Filling in your data stopped before it finished.')
  })

  it('drops a report deleted just as its fill moved on, as when asking how it’s going finds it gone', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    // A block was filled (the version moved on), but the report is gone by the time it's read.
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 2, dataErrors: [] })
    fetchReport.mockRejectedValue(new ReportsApiError({ status: 404, code: 'REPORT_NOT_FOUND' }))
    setup()
    await startFromTemplate()

    await waitFor(() => expect(screen.queryByTestId('builder')).toBeNull())
    expect(homeProps.current.notices).toEqual([
      expect.objectContaining({ text: '“Quarterly review” was deleted in another tab or window.' }),
    ])
    // No longer followed.
    const asked = fetchReportDataStatus.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(fetchReportDataStatus).toHaveBeenCalledTimes(asked)
  })

  it('keeps asking, more slowly, when asking fails', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus
      .mockRejectedValueOnce(new ReportsApiError({ status: 0 }))
      .mockResolvedValue({ dataStatus: 'DONE', version: 2, dataErrors: [] })
    fetchReport.mockResolvedValue(stored({ version: 2, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] }))
    setup()
    await startFromTemplate()

    await waitFor(() => expect(fillNotice()).toHaveTextContent('Your data is in.'))
    expect(fetchReportDataStatus).toHaveBeenCalledTimes(2)
  })

  it('follows the fill of a report opened while it’s filling, and says nothing of a fill that ended before', async () => {
    fetchReports.mockResolvedValue({ reports: [{ ...stored({ id: A }), report: undefined }] })
    fetchReport.mockResolvedValueOnce(stored({ id: A, dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }))
    fetchReport.mockResolvedValue(
      stored({ id: A, version: 2, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] }),
    )
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 2, dataErrors: [] })
    setup({ shownReportId: A })

    await waitFor(() => expect(mockBuilder.props?.readOnly).toBe(true))
    await waitFor(() => expect(fillNotice()).toHaveTextContent('Your data is in.'))
    expect(mockBuilder.props.readOnly).toBe(false)
  })

  it('shows why blocks weren’t filled in when a report is opened after its fill, without a word over it', async () => {
    fetchReports.mockResolvedValue({ reports: [{ ...stored({ id: A }), report: undefined }] })
    fetchReport.mockResolvedValue(
      stored({
        id: A,
        dataStatus: 'FAILED',
        dataErrors: [{ blockId: 'd1', reason: 'query_failed', message: 'Column not found' }],
        blocks: [dataBlock('d1')],
      }),
    )
    setup({ shownReportId: A })

    await waitFor(() => expect(mockBuilder.props?.report).toBeTruthy())
    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.dataFill).toEqual({
      state: 'filled',
      errors: { d1: { reason: 'query_failed', message: 'Column not found' } },
    })
    expect(fillNotice()).toBeNull()
    expect(fetchReportDataStatus).not.toHaveBeenCalled()
  })
})

describe('a report made from a template that AutoQL doesn’t fill in (NONE)', () => {
  // Answers that come when told to.
  const answers = () => {
    const waiting = []
    captureQuestion.mockImplementation(
      (request) => new Promise((resolve) => waiting.push({ query: request.query, request, resolve })),
    )
    return waiting
  }
  const answeredAt = (capturedAt) => ({ ok: true, capture: { ...answered, capturedAt } })

  it('asks its questions from here, read-only until every one has answered, all as of when it was started', async () => {
    const waiting = answers()
    createReportFromTemplate.mockResolvedValue({
      ...stored({ blocks: [dataBlock('d1'), dataBlock('d2')] }),
      created: true,
    })
    setup()
    const before = Date.now()
    await startFromTemplate()

    expect(mockBuilder.props.readOnly).toBe(true)
    expect(mockBuilder.props.dataFill).toEqual({ state: 'filling' })
    expect(fillNotice()).toHaveTextContent('Filling in your data: 0 of 2 blocks so far.')
    expect(waiting.map((w) => w.query)).toEqual(['question d1', 'question d2'])
    const [first, second] = waiting.map((w) => w.request)
    expect(first).toMatchObject({ authentication: AUTH, rerun: { kept: undefined } })
    expect(first.capturedAt).toBe(second.capturedAt)
    expect(Date.parse(first.capturedAt)).toBeGreaterThanOrEqual(before - 1000)
    // Nothing changes it meanwhile but the answers.
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Changed' }))

    await act(async () => waiting[0].resolve(answeredAt(first.capturedAt)))
    expect(fillNotice()).toHaveTextContent('Filling in your data: 1 of 2 blocks so far.')
    await act(async () => waiting[1].resolve(answeredAt(first.capturedAt)))

    expect(fillNotice()).toHaveTextContent('Your data is in: all 2 blocks were filled in.')
    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.dataFill).toBeNull()
    await waitFor(() => expect(saveReport).toHaveBeenCalled())
    const saved = saveReport.mock.calls[saveReport.mock.calls.length - 1][0].report
    expect(saved.title).toBe('Quarterly review')
    expect(saved.blocks.map((block) => block.capture?.capturedAt)).toEqual([first.capturedAt, first.capturedAt])
  })

  it('says why a question didn’t fill its block, as AutoQL says it', async () => {
    const waiting = answers()
    createReportFromTemplate.mockResolvedValue({
      ...stored({ blocks: [dataBlock('d1'), dataBlock('d2'), dataBlock('d3')] }),
      created: true,
    })
    setup()
    await startFromTemplate()
    await act(async () => {
      waiting[0].resolve(answeredAt('2026-10-29T10:00:00.000Z'))
      waiting[1].resolve({ ok: false, reason: 'error', error: { message: 'Not sure', referenceId: '1.1.430' } })
      waiting[2].resolve({ ok: false, reason: 'error', error: { message: 'Column gone', referenceId: '1.1.500' } })
    })

    expect(mockBuilder.props.readOnly).toBe(false)
    expect(mockBuilder.props.dataFill).toEqual({
      state: 'filled',
      errors: {
        d2: { reason: 'not_confident', message: undefined },
        d3: { reason: 'query_failed', message: 'Column gone' },
      },
    })
    expect(fillNotice()).toHaveTextContent('1 of 3 blocks were filled in.')
  })

  it('leaves the filling to AutoQL where it fills reports in itself', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'PENDING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockReturnValue(new Promise(() => {}))
    setup()
    await startFromTemplate()
    expect(mockBuilder.props.readOnly).toBe(true)
    expect(captureQuestion).not.toHaveBeenCalled()
  })

  it('stops a fill under way when the same report is filled in again, so whoever waits on it hears it stopped', async () => {
    answers()
    createReportFromTemplate.mockResolvedValue({ ...stored({ blocks: [dataBlock('d1')] }), created: true })
    const workspace = React.createRef()
    setup({ ref: workspace })
    await startFromTemplate()

    const { sourceId } = workspace.current
    let first
    act(() => {
      first = workspace.current.fillHere(T, sourceId, new Date().toISOString())
    })
    act(() => {
      workspace.current.fillHere(T, sourceId, new Date().toISOString())
    })
    const waited = new Promise((resolve) => setTimeout(() => resolve('still waiting'), 50))
    await expect(Promise.race([first, waited])).resolves.toBeNull()
  })

  it('doesn’t put the stored copy over a report this page is still filling in', async () => {
    answers()
    createReportFromTemplate.mockResolvedValue({ ...stored({ blocks: [dataBlock('d1')] }), created: true })
    const workspace = React.createRef()
    setup({ ref: workspace })
    await startFromTemplate()

    const filling = workspace.current.savers.get(T)
    fetchReport.mockResolvedValue(stored({ version: 2, blocks: [dataBlock('d1', answered)] }))
    await act(() => workspace.current.readFilled({ id: T, sourceId: workspace.current.sourceId }))
    expect(workspace.current.savers.get(T)).toBe(filling)
  })
})

describe('templates, for those who manage them (canManageTemplates)', () => {
  it('saves the report shown as a template, from what it saved first', async () => {
    createReportFromTemplate.mockResolvedValue({ ...stored(), created: true })
    setup({ canManageTemplates: true })
    await startFromTemplate()

    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Q3 review' }))
    act(() => mockBuilder.props.onSaveAsTemplate())
    expect(screen.getByTestId('save-as-template-dialog')).toBeTruthy()
    expect(mockDialogs.saveAsTemplate).toMatchObject({ authentication: AUTH, reportId: T })
    expect(mockDialogs.saveAsTemplate.report.title).toBe('Q3 review')
    await expect(mockDialogs.saveAsTemplate.flush()).resolves.toBe(true)
    expect(saveReport).toHaveBeenCalledWith(
      expect.objectContaining({ id: T, report: expect.objectContaining({ title: 'Q3 review' }) }),
    )

    // Made: Manage templates is where it's published.
    act(() => mockDialogs.saveAsTemplate.onManage())
    expect(screen.queryByTestId('save-as-template-dialog')).toBeNull()
    expect(screen.getByTestId('manage-templates-dialog')).toBeTruthy()
    act(() => mockDialogs.manage.onClose())
    expect(screen.queryByTestId('manage-templates-dialog')).toBeNull()
  })

  it('offers neither while a report fills, nor to those who don’t manage templates', async () => {
    createReportFromTemplate.mockResolvedValue({
      ...stored({ dataStatus: 'RUNNING', blocks: [dataBlock('d1')] }),
      created: true,
    })
    fetchReportDataStatus.mockReturnValue(new Promise(() => {}))
    const { unmount } = setup({ canManageTemplates: true })
    await startFromTemplate()
    expect(mockBuilder.props.onSaveAsTemplate).toBeUndefined()
    unmount()

    createReportFromTemplate.mockResolvedValue({ ...stored({ blocks: [dataBlock('d1')] }), created: true })
    setup()
    await startFromTemplate()
    expect(mockBuilder.props.onSaveAsTemplate).toBeUndefined()
    expect(mockDialogs.newReport.onManageTemplates).toBeUndefined()
  })

  it('opens Manage templates from the home page and from the templates', async () => {
    setup({ canManageTemplates: true })
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    act(() => homeProps.current.manageTemplates())
    expect(screen.getByTestId('manage-templates-dialog')).toBeTruthy()
    act(() => mockDialogs.manage.onClose())

    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    act(() => mockDialogs.newReport.onManageTemplates())
    expect(screen.queryByTestId('new-report-dialog')).toBeNull()
    expect(screen.getByTestId('manage-templates-dialog')).toBeTruthy()
  })

  it('goes from Manage templates to New report, for a report to save as a template', async () => {
    setup({ canManageTemplates: true })
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    act(() => homeProps.current.manageTemplates())
    act(() => mockDialogs.manage.onNewReport())
    expect(screen.queryByTestId('manage-templates-dialog')).toBeNull()
    expect(screen.getByTestId('new-report-dialog')).toBeTruthy()
  })

  it('edits a template from Manage templates in place of the tabs, and goes back to Manage templates after', async () => {
    createReportFromTemplate.mockResolvedValue({ ...stored(), created: true })
    const getAuthenticationForProject = jest.fn()
    setup({
      canManageTemplates: true,
      autoQLConfig: { enableDrilldowns: true },
      enableApproval: true,
      approverName: 'Dana Lee',
      getAuthenticationForProject,
    })
    await startFromTemplate()
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Q3 review' }))
    act(() => homeProps.current.manageTemplates())
    expect(mockDialogs.manage.onEdit).toEqual(expect.any(Function))

    act(() => mockDialogs.manage.onEdit({ id: 'tp9', title: 'Monthly review', status: 'DRAFT' }))
    expect(screen.queryByTestId('manage-templates-dialog')).toBeNull()
    expect(screen.queryByTestId('reports-tabs')).toBeNull()
    expect(screen.queryByTestId('builder')).toBeNull()
    expect(screen.getByTestId('template-editor')).toBeTruthy()
    expect(mockEditor.props).toMatchObject({
      authentication: AUTH,
      templateId: 'tp9',
      title: 'Monthly review',
      builderProps: { authentication: AUTH, autoQLConfig: { enableDrilldowns: true } },
    })
    // A template is never approved (RW-372): its builder has no approval.
    expect(mockEditor.props.builderProps).not.toHaveProperty('enableApproval')
    expect(mockEditor.props.builderProps).not.toHaveProperty('approverName')
    // A tile on another project is asked with its own project's token there too.
    expect(mockEditor.props.builderProps.getAuthenticationForProject).toBe(getAuthenticationForProject)
    // What was waiting in the report shown was saved first.
    await waitFor(() =>
      expect(saveReport).toHaveBeenCalledWith(
        expect.objectContaining({ id: T, report: expect.objectContaining({ title: 'Q3 review' }) }),
      ),
    )

    // ⌘S saves the template, not the report.
    saveReport.mockClear()
    const press = fireEvent.keyDown(window, { key: 's', metaKey: true })
    expect(press).toBe(false)
    expect(mockEditor.saveNow).toHaveBeenCalledTimes(1)
    expect(saveReport).not.toHaveBeenCalled()

    // Its changes that aren't saved count, for the host and the browser.
    mockEditor.unsaved = true
    expect(screen.getByTestId('template-editor')).toBeTruthy()
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    expect(leaving.defaultPrevented).toBe(true)

    act(() => mockEditor.props.onClose())
    expect(screen.queryByTestId('template-editor')).toBeNull()
    expect(screen.getByTestId('manage-templates-dialog')).toBeTruthy()
    expect(screen.getByTestId('reports-tabs')).toBeTruthy()
    expect(screen.getByTestId('builder-title')).toHaveTextContent('Q3 review')
    // With the focus on the template's row (RW-370), back where it was edited from; not once it's opened anew.
    expect(mockDialogs.manage.focusTemplateId).toBe('tp9')
    act(() => mockDialogs.manage.onClose())
    act(() => homeProps.current.manageTemplates())
    expect(mockDialogs.manage.focusTemplateId).toBeNull()
  })
})

describe('a report for each household from a template (RW-353)', () => {
  const lock = (value) => ({ key: 'household', value, filter_type: 'include', format_txt: value })
  const BROWN = lock('Brown Family')
  const NGUYEN = lock('Nguyen Family')
  const R1 = 'aaaaaaaa-0000-4000-8000-0000000000b1'
  const R2 = 'aaaaaaaa-0000-4000-8000-0000000000b2'
  const STARTS = [
    { id: R1, lock: BROWN },
    { id: R2, lock: NGUYEN },
  ]
  const FOLDER = /^Monthly review — [A-Z][a-z]{2} \d{1,2}, \d{4}$/
  // A report AutoQL made from the template for the lock asked for, in the folder asked for.
  const made = ({ id, sessionFilterLocks, folderId }, rest = {}) => {
    const report = stored({ id, blocks: [dataBlock('d1'), dataBlock('d2')], ...rest })
    return { ...report, folderId, report: { ...report.report, sessionFilterLocks }, created: true }
  }
  const startEach = async (starts = STARTS, more = {}) => {
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    await act(() =>
      mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts, ...more }),
    )
  }
  const listed = (id) => homeProps.current.reports.find((report) => report.id === id)
  const lastSaveOf = (id) =>
    saveReport.mock.calls
      .map(([call]) => call)
      .filter((call) => call.id === id)
      .pop()

  beforeEach(() => {
    createReportFolder.mockImplementation(async ({ id, name }) => ({ id, name, reportCount: 0, created: true }))
    captureQuestion.mockImplementation(async ({ filters }) => ({
      ok: true,
      capture: { ...answered, config: { household: filters?.[0]?.value } },
    }))
  })

  it('makes one for each in a folder of their own, fills in those AutoQL leaves to the page, and names each', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    setup({ enableFilterLocks: true })
    await startEach()

    expect(screen.queryByTestId('new-report-dialog')).toBeNull()
    expect(createReportFolder).toHaveBeenCalledWith(expect.objectContaining({ name: expect.stringMatching(FOLDER) }))
    const folderId = createReportFolder.mock.calls[0][0].id
    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in “Monthly review — /))
    expect(homeProps.current.notices).toHaveLength(1)

    expect(createReportFromTemplate).toHaveBeenCalledWith({
      authentication: AUTH,
      id: R1,
      templateId: 'tp1',
      folderId,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      sessionFilterLocks: [BROWN],
    })
    expect(createReportFromTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ id: R2, sessionFilterLocks: [NGUYEN] }),
    )
    // Each question asked one at a time, with the household its report is for.
    expect(captureQuestion).toHaveBeenCalledTimes(4)
    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ query: 'question d1', filters: [BROWN] }))
    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ query: 'question d2', filters: [NGUYEN] }))

    const brown = lastSaveOf(R1).report
    expect(brown.title).toBe('Monthly review — Brown Family')
    expect(brown.blocks.map((block) => block.capture?.config.household)).toEqual(['Brown Family', 'Brown Family'])
    expect(lastSaveOf(R2).report.title).toBe('Monthly review — Nguyen Family')
    expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family', folderId, dataStatus: 'DONE' })
    expect(listed(R2)).toMatchObject({ title: 'Monthly review — Nguyen Family', folderId, dataStatus: 'DONE' })
    // The home page stays as it was: no tab opened for any of them.
    expect(screen.queryByTestId('builder')).toBeNull()
    // Run to its end, it's not one to pick up (RW-387).
    expect(loadStoppedBatch('test.', 'p1', 'tp1')).toBeNull()
  })

  it('follows the fills AutoQL runs, and names each report once it’s filled', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    const polls = {}
    fetchReportDataStatus.mockImplementation(async ({ id }) => {
      polls[id] = (polls[id] || 0) + 1
      return polls[id] < 2
        ? { dataStatus: 'RUNNING', version: 2, dataUpdatedAt: null, dataErrors: [] }
        : { dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] }
    })
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in/))
    expect(captureQuestion).not.toHaveBeenCalled()
    expect(lastSaveOf(R1)).toMatchObject({ version: 3, report: { title: 'Monthly review — Brown Family' } })
    expect(lastSaveOf(R1).report.blocks[0].capture).toEqual(answered)
    expect(listed(R2)).toMatchObject({ title: 'Monthly review — Nguyen Family', dataStatus: 'DONE' })
  })

  it('keeps following a fill whose heartbeat moves on, past when it’d be taken to have stopped (RW-366)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    const started = Date.now()
    let beats = 0
    fetchReportDataStatus.mockImplementation(async () =>
      Date.now() - started < 300
        ? { dataStatus: 'RUNNING', version: 2, dataHeartbeatAt: heartbeat(++beats), dataErrors: [] }
        : { dataStatus: 'DONE', version: 3, dataHeartbeatAt: null, dataErrors: [] },
    )
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in/))
    // Neither was taken to have stopped while its heartbeat moved on: both were filled in by AutoQL.
    expect(homeProps.current.notices[0].text).not.toMatch(/missing some data/)
    expect(listed(R1)).toMatchObject({ dataStatus: 'DONE' })
    expect(listed(R2)).toMatchObject({ dataStatus: 'DONE' })
    expect(captureQuestion).not.toHaveBeenCalled()
  })

  it('puts the household on a report AutoQL made for the template’s own (before RW-352), and fills it in here', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made({ ...start, sessionFilterLocks: undefined }))
    setup({ enableFilterLocks: true })
    await startEach([{ id: R1, lock: BROWN }])

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Your report is in “Monthly review — /))
    expect(captureQuestion).toHaveBeenCalledWith(expect.objectContaining({ filters: [BROWN] }))
    expect(lastSaveOf(R1).report).toMatchObject({
      title: 'Monthly review — Brown Family',
      sessionFilterLocks: [BROWN],
    })
  })

  it('says which reports are missing data, and why any weren’t made', async () => {
    createReportFromTemplate.mockImplementation(async (start) => {
      if (start.id === R2) {
        throw new ReportsApiError({ status: 404, code: 'REPORT_TEMPLATE_NOT_FOUND' })
      }
      return made(start)
    })
    captureQuestion.mockImplementation(async ({ query }) =>
      query === 'question d2'
        ? { ok: false, reason: 'error', error: { message: 'Failed' } }
        : { ok: true, capture: answered },
    )
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices).toHaveLength(2))
    expect(homeProps.current.notices).toEqual([
      {
        tone: 'error',
        text: '1 of the 2 reports wasn’t made: that template isn’t published any more. Start it again from the template.',
      },
      {
        tone: 'info',
        text: expect.stringMatching(
          /^1 of 2 reports is in “Monthly review — .+”\. 1 of them is missing some data: open it to see why, and Rerun it\.$/,
        ),
      },
    ])
    expect(listed(R1)).toMatchObject({ dataStatus: 'PARTIAL' })
    expect(listed(R2)).toBeUndefined()
  })

  it('makes one batch at a time, and says so', async () => {
    createReportFromTemplate.mockReturnValue(new Promise(() => {}))
    setup({ enableFilterLocks: true })
    await startEach()
    expect(homeProps.current.notices[0].text).toMatch(/^Making 2 reports in “Monthly review — .+”: 0 done so far\./)

    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    await expect(
      mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS }),
    ).rejects.toMatchObject({ code: 'REPORT_BATCH_UNDER_WAY' })
  })

  it('ends a batch one of whose reports went wrong, saying so, and another can be started', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    const workspace = React.createRef()
    setup({ enableFilterLocks: true, ref: workspace })
    const fill = workspace.current.fillBatchReport
    workspace.current.fillBatchReport = (batch, detail, forLock) =>
      detail.id === R2 ? Promise.reject(new Error('Lost on the way')) : fill(batch, detail, forLock)
    await startEach()

    // It was made, so it's in the folder: not finished, rather than not made.
    await waitFor(() =>
      expect(homeProps.current.notices).toEqual([
        {
          tone: 'info',
          text: expect.stringMatching(
            /^Both reports are in “Monthly review — .+”\. 1 of them wasn’t finished here: open it to check its data and its name\.$/,
          ),
        },
      ]),
    )

    createReportFromTemplate.mockReturnValue(new Promise(() => {}))
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    await act(() =>
      mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS }),
    )
    expect(homeProps.current.notices[0].text).toMatch(/^Making 2 reports in “Monthly review — .+”: 0 done so far\./)
  })

  it('leaves a report whose fill went quiet to AutoQL, unnamed, and says it wasn’t finished here', async () => {
    createReportFromTemplate.mockImplementation(async (start) =>
      made(start, start.id === R1 ? { dataStatus: 'RUNNING' } : {}),
    )
    // AutoQL's fill of the first never moves on.
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'RUNNING', version: 1, dataErrors: [] })
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() =>
      expect(homeProps.current.notices).toEqual([
        {
          tone: 'info',
          text: expect.stringMatching(
            /^Both reports are in “Monthly review — .+”\. 1 of them wasn’t finished here: open it to check its data and its name\.$/,
          ),
        },
      ]),
    )
    // Nothing written to it from here, while AutoQL may still be: no name, and none of this page's answers.
    expect(lastSaveOf(R1)).toBeUndefined()
    expect(captureQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ filters: [BROWN] }))
    expect(lastSaveOf(R2).report.title).toBe('Monthly review — Nguyen Family')
  })

  it('names a batch report through the saver it has now, not one replaced while it was filled in', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    // Read again at a later version, as the report shown is while AutoQL fills it.
    fetchReport.mockImplementation(async ({ id }) => ({ ...made({ id, sessionFilterLocks: [BROWN] }), version: 9 }))
    const workspace = React.createRef()
    setup({ enableFilterLocks: true, ref: workspace })
    const fill = workspace.current.fillBatchReport
    workspace.current.fillBatchReport = async (batch, detail, forLock) => {
      const filled = await fill(batch, detail, forLock)
      if (detail.id === R1) {
        // Its saver replaced meanwhile: the one it was filled through is gone.
        workspace.current.savers.get(R1).dispose()
        workspace.current.savers.delete(R1)
      }
      return filled
    }
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in “Monthly review — /))
    expect(lastSaveOf(R1)).toMatchObject({ version: 9, report: { title: 'Monthly review — Brown Family' } })
  })

  it('keeps nothing of a batch report once it’s named and saved', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    const workspace = React.createRef()
    setup({ enableFilterLocks: true, ref: workspace })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in “Monthly review — /))
    expect(workspace.current.savers.has(R1)).toBe(false)
    expect(workspace.current.savers.has(R2)).toBe(false)
  })

  it('makes none when their folder can’t be made, and can be tried again', async () => {
    createReportFolder.mockRejectedValueOnce(new ReportsApiError({ status: 0 }))
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    setup({ enableFilterLocks: true })
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    const start = () =>
      mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS })

    // Turned down before anything changes, so outside act: act doesn't wait for a rejection.
    await expect(start()).rejects.toMatchObject({ status: 0 })
    expect(createReportFromTemplate).not.toHaveBeenCalled()
    expect(screen.getByTestId('new-report-dialog')).toBeTruthy()

    await act(start)
    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in/))
  })

  it('isn’t offered without enableFilterLocks', async () => {
    setup()
    await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
    expect(mockDialogs.newReport.onStartEachFromTemplate).toBeUndefined()
  })

  it('makes them in the folder named before they started (RW-387)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    setup({ enableFilterLocks: true })
    await startEach(STARTS, { folderName: '  Q4 household reviews  ' })

    expect(createReportFolder).toHaveBeenCalledTimes(1)
    expect(createReportFolder).toHaveBeenCalledWith(expect.objectContaining({ name: 'Q4 household reviews' }))
    const folderId = createReportFolder.mock.calls[0][0].id
    await waitFor(() => expect(homeProps.current.notices[0].text).toBe('Both reports are in “Q4 household reviews”.'))
    expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family', folderId })
  })

  it('makes them in the day’s folder when the name before they started is blank (RW-387)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start))
    setup({ enableFilterLocks: true })
    await startEach(STARTS, { folderName: '   ' })

    expect(createReportFolder).toHaveBeenCalledWith(expect.objectContaining({ name: expect.stringMatching(FOLDER) }))
    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in “Monthly review — /))
  })

  it('lists each report under the name it’s given while AutoQL is still filling it in (RW-386)', async () => {
    // AutoQL makes them under the template's own title ("Quarterly review").
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    let fill
    const filled = new Promise((resolve) => {
      fill = resolve
    })
    fetchReportDataStatus.mockImplementation(async () => {
      await filled
      return { dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] }
    })
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(listed(R2)).toBeTruthy())
    expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family', dataStatus: 'PENDING' })
    expect(listed(R2)).toMatchObject({ title: 'Monthly review — Nguyen Family', dataStatus: 'PENDING' })
    expect(saveReport).not.toHaveBeenCalled()

    await act(async () => fill())
    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/^Both reports are in/))
    expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family', dataStatus: 'DONE' })
    expect(lastSaveOf(R1).report.title).toBe('Monthly review — Brown Family')
  })

  it('keeps the name on a batch report’s tab and row when it’s opened while AutoQL fills it in (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    let fill
    const filled = new Promise((resolve) => {
      fill = resolve
    })
    fetchReportDataStatus.mockImplementation(async () => {
      await filled
      return { dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] }
    })
    // Read while AutoQL fills it in: as it's stored, under the template's own title ("Quarterly review").
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 2, dataStatus: 'RUNNING', blocks: [dataBlock('d1')] },
      )
    })
    const tabNamed = (name) => within(screen.getByTestId('reports-tabs')).queryByRole('button', { name })
    setup({ enableFilterLocks: true })
    await startEach()
    await waitFor(() => expect(listed(R2)).toBeTruthy())

    await act(async () => homeProps.current.openReport(R1))
    await waitFor(() => expect(fetchReport).toHaveBeenCalledWith(expect.objectContaining({ id: R1 })))
    await waitFor(() => expect(mockBuilder.props?.report?.title).toBe('Quarterly review'))
    expect(tabNamed('Monthly review — Brown Family')).toBeTruthy()
    expect(tabNamed('Quarterly review')).toBeNull()
    // Back on the home page, its row has the name too.
    fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'All reports' }))
    await waitFor(() => expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family' }))

    await act(async () => fill())
    await waitFor(() => expect(lastSaveOf(R1)?.report.title).toBe('Monthly review — Brown Family'))
  })

  it('keeps them under their names when the list is loaded again, but not one renamed meanwhile (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    let fill
    const filled = new Promise((resolve) => {
      fill = resolve
    })
    fetchReportDataStatus.mockImplementation(async () => {
      await filled
      return { dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] }
    })
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    // What the service lists meanwhile: the batch's reports as AutoQL made them, under the template's own title.
    let onServer = []
    fetchReports.mockImplementation(async ({ folderId } = {}) => ({ reports: folderId ? [] : onServer, totalPages: 1 }))
    setup({ enableFilterLocks: true })
    await startEach()
    await waitFor(() => expect(listed(R2)).toBeTruthy())
    const folderId = createReportFolder.mock.calls[0][0].id
    const asStored = (id, rest = {}) => ({
      ...stored({ id, dataStatus: 'RUNNING' }),
      folderId,
      report: undefined,
      ...rest,
    })

    onServer = [asStored(R1), asStored(R2)]
    await act(async () => homeProps.current.retryList())
    await waitFor(() => expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family' }))
    expect(listed(R2)).toMatchObject({ title: 'Monthly review — Nguyen Family' })

    // One renamed meanwhile is listed as it is, not under its batch name.
    onServer = [asStored(R1, { title: 'Brown — for Thursday' }), asStored(R2)]
    await act(async () => homeProps.current.retryList())
    await waitFor(() => expect(listed(R1)).toMatchObject({ title: 'Brown — for Thursday' }))
    expect(listed(R2)).toMatchObject({ title: 'Monthly review — Nguyen Family' })

    await act(async () => fill())
    await waitFor(() => expect(lastSaveOf(R2)?.report.title).toBe('Monthly review — Nguyen Family'))
  })

  it('lists one under its name once a save of it goes through after all, as on new credentials (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] })
    fetchReport.mockImplementation(async ({ id }) =>
      made(
        { id, sessionFilterLocks: [BROWN] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      ),
    )
    // Its name is turned away with the token, and saved once there's a new one (when, as the service says it).
    saveReport.mockImplementation(async ({ id, version }) => ({
      id,
      version: version + 1,
      updatedAt: new Date().toISOString(),
    }))
    saveReport.mockRejectedValueOnce(new ReportsApiError({ status: 401, code: 'UNAUTHORIZED' }))
    const view = setup({ enableFilterLocks: true })
    await startEach([{ id: R1, lock: BROWN }])
    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/wasn’t finished here/))
    expect(listed(R1)).toMatchObject({ title: 'Quarterly review' })

    view.rerender(
      <Reports
        authentication={{ ...AUTH, token: `h.${b64url({ project_id: 'p1', renewed: true })}.s` }}
        renderHome={renderHome}
        storageKeyPrefix='test.'
        saveDelay={0}
        enableTemplates
        enableFilterLocks
      />,
    )
    await waitFor(() => expect(saveReport).toHaveBeenCalledTimes(2))
    expect(lastSaveOf(R1).report.title).toBe('Monthly review — Brown Family')
    await waitFor(() => expect(listed(R1)).toMatchObject({ title: 'Monthly review — Brown Family' }))
  })

  it('keeps the name a user gives a batch report while it’s made, and the batch leaves it named so (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] })
    // The batch reads it first, to name it, and that read is slow; opened meanwhile, it's read at once.
    let release
    const slow = new Promise((resolve) => {
      release = resolve
    })
    let reads = 0
    fetchReport.mockImplementation(async () => {
      reads += 1
      if (reads === 1) {
        await slow
      }
      return made(
        { id: R1, sessionFilterLocks: [BROWN] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    const tabNamed = (name) => within(screen.getByTestId('reports-tabs')).queryByRole('button', { name })
    // Edits wait to be saved, so the batch's naming is what saves them.
    setup({ enableFilterLocks: true, saveDelay: 60000 })
    await startEach([{ id: R1, lock: BROWN }])
    await waitFor(() => expect(reads).toBe(1))

    await act(async () => homeProps.current.openReport(R1))
    await waitFor(() => expect(mockBuilder.props?.report?.title).toBe('Quarterly review'))
    // Its title still the template's, its tab has the batch's name.
    expect(tabNamed('Monthly review — Brown Family')).toBeTruthy()
    // Renamed, and then back to the template's own title: what the user typed shows, not the batch's name.
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Brown — mine' }))
    expect(tabNamed('Brown — mine')).toBeTruthy()
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Quarterly review' }))
    expect(tabNamed('Quarterly review')).toBeTruthy()
    act(() => mockBuilder.props.onChange({ ...mockBuilder.props.report, title: 'Brown — final' }))

    // The batch's read comes back: it saves the report through the open saver, with the user's name.
    await act(async () => release())
    await waitFor(() => expect(lastSaveOf(R1)?.report.title).toBe('Brown — final'))
    expect(saveReport.mock.calls.map(([call]) => call.report.title)).not.toContain('Monthly review — Brown Family')
  })

  it('lists one whose name couldn’t be saved under the template’s title again, as it’s stored (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] })
    fetchReport.mockImplementation(async ({ id }) => {
      const start = STARTS.find((s) => s.id === id)
      return made(
        { id, sessionFilterLocks: [start.lock] },
        { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
      )
    })
    // The service turns its name down.
    saveReport.mockRejectedValue(new ReportsApiError({ status: 422, code: 'REPORT_INVALID' }))
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/weren’t finished here/))
    expect(saveReport).toHaveBeenCalledWith(expect.objectContaining({ id: R1 }))
    expect(listed(R1)).toMatchObject({ title: 'Quarterly review', dataStatus: 'DONE' })
    expect(listed(R2)).toMatchObject({ title: 'Quarterly review', dataStatus: 'DONE' })
  })

  it('lists one it couldn’t name under the template’s title again, as it’s stored (RW-386)', async () => {
    createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
    fetchReportDataStatus.mockResolvedValue({ dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] })
    // Filled in by AutoQL, then it can't be read to be named.
    fetchReport.mockRejectedValue(new ReportsApiError({ status: 0 }))
    setup({ enableFilterLocks: true })
    await startEach()

    await waitFor(() => expect(homeProps.current.notices[0].text).toMatch(/weren’t finished here/))
    expect(listed(R1)).toMatchObject({ title: 'Quarterly review', dataStatus: 'DONE' })
    expect(listed(R2)).toMatchObject({ title: 'Quarterly review', dataStatus: 'DONE' })
    expect(saveReport).not.toHaveBeenCalled()
  })

  describe('every household at once, safely (RW-371)', () => {
    const R3 = 'aaaaaaaa-0000-4000-8000-0000000000b3'
    const R4 = 'aaaaaaaa-0000-4000-8000-0000000000b4'
    const R5 = 'aaaaaaaa-0000-4000-8000-0000000000b5'
    const deferred = () => {
      const out = {}
      out.promise = new Promise((resolve) => {
        out.resolve = resolve
      })
      return out
    }
    const batchNotice = () => homeProps.current.notices.find((notice) => notice.action || /^Stopping/.test(notice.text))
    const finalNotice = async (pattern) =>
      waitFor(() => expect(homeProps.current.notices.map((notice) => notice.text).join('\n')).toMatch(pattern))

    it('looks each household picked by name up as its report is made, and says which weren’t found', async () => {
      lookUpFilterLock.mockImplementation(async ({ value }) => {
        if (value === 'Gone Family') {
          throw Object.assign(new Error('No filterable value found'), { code: 'NOT_FOUND' })
        }
        return lock(value)
      })
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      setup({ enableFilterLocks: true })
      await startEach([
        { id: R1, name: 'Brown Family' },
        { id: R2, name: 'Gone Family' },
        { id: R3, name: 'Nguyen Family' },
      ])

      await finalNotice(
        /^2 of 3 reports are in “Monthly review — .+”\. No report was made for Gone Family: it wasn’t found in your data\.$/,
      )
      expect(lookUpFilterLock).toHaveBeenCalledWith({ authentication: AUTH, value: 'Brown Family' })
      expect(createReportFromTemplate).toHaveBeenCalledTimes(2)
      expect(createReportFromTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ id: R1, sessionFilterLocks: [BROWN] }),
      )
      expect(createReportFromTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ id: R3, sessionFilterLocks: [NGUYEN] }),
      )
      expect(lastSaveOf(R3).report.title).toBe('Monthly review — Nguyen Family')
    })

    it('stops when asked: those under way finish, no more start, and it says how many were made and where', async () => {
      const waits = []
      createReportFromTemplate.mockImplementation((start) => {
        const wait = deferred()
        waits.push(() => wait.resolve(made(start)))
        return wait.promise
      })
      setup({ enableFilterLocks: true })
      await startEach(
        ['Adeyemi', 'Brown', 'Chen', 'Diaz', 'Evans'].map((name, i) => ({
          id: [R1, R2, R3, R4, R5][i],
          lock: lock(name),
        })),
      )
      expect(batchNotice().text).toMatch(/^Making 5 reports in “Monthly review — .+”: 0 done so far\./)
      expect(batchNotice().action.label).toBe('Stop')
      expect(createReportFromTemplate).toHaveBeenCalledTimes(3)

      act(() => batchNotice().action.onClick())
      expect(batchNotice()).toEqual({
        tone: 'info',
        text: expect.stringMatching(/^Stopping: the reports under way are being finished in “Monthly review — .+”\.$/),
      })
      await act(async () => waits.forEach((go) => go()))
      await finalNotice(
        /^Stopped\. 3 of 5 reports are in “Monthly review — .+”\. Starting the same ones again picks up where it stopped\.$/,
      )
      expect(createReportFromTemplate).toHaveBeenCalledTimes(3)
      // Kept to be picked up in its folder (RW-387).
      expect(loadStoppedBatch('test.', 'p1', 'tp1')).toMatchObject({ folderName: expect.stringMatching(FOLDER) })
    })

    it('skips the households with a report named in the batch’s folder earlier today, and finishes one not named yet', async () => {
      const ADEYEMI = lock('Adeyemi Family')
      createReportFolder.mockImplementation(async ({ id, name }) => ({ id, name, reportCount: 3, created: true }))
      const today = new Date().toISOString()
      const inFolder = (folderId) => [
        {
          ...stored({ id: 'old-brown' }),
          title: 'Monthly review — Brown Family',
          folderId,
          createdAt: today,
          report: undefined,
        },
        // Its page closed before it was named (maybe before its data was in): what it's for is in it, and it's finished
        // rather than skipped or made again (RW-387).
        { ...stored({ id: 'old-nguyen' }), folderId, createdAt: today, report: undefined },
        // Another template's.
        {
          ...stored({ id: 'other' }),
          title: 'Monthly review — Adeyemi Family',
          templateId: 'tp2',
          folderId,
          createdAt: today,
        },
        // Made in this folder on another day (RW-387: a folder can be named, and used again): made again.
        { ...stored({ id: 'last-month' }), title: 'Monthly review — Adeyemi Family', folderId },
      ]
      fetchReports.mockImplementation(async ({ folderId } = {}) => ({
        reports: folderId ? inFolder(folderId) : [],
        totalPages: 1,
      }))
      fetchReport.mockImplementation(async ({ id }) =>
        id === 'old-nguyen'
          ? { ...stored({ id }), report: { ...documentOf([]), sessionFilterLocks: [NGUYEN] } }
          : stored({ id }),
      )
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      setup({ enableFilterLocks: true })
      await startEach([...STARTS, { id: R3, lock: ADEYEMI }], { madeAs: 'Quarterly review' })

      await finalNotice(
        /^Both reports are in “Monthly review — .+”\. 1 was there already from earlier today, so it wasn’t made again\.$/,
      )
      // Only Adeyemi's is made; Nguyen's, made before, is finished: filled in here and named, not made again.
      expect(createReportFromTemplate).toHaveBeenCalledTimes(1)
      expect(createReportFromTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ id: R3, sessionFilterLocks: [ADEYEMI] }),
      )
      expect(lastSaveOf('old-nguyen').report.title).toBe('Monthly review — Nguyen Family')
      expect(lastSaveOf('old-brown')).toBeUndefined()
      // Nguyen's is read to see what it's for, and again, as it is now, to be filled in.
      expect(fetchReport).toHaveBeenCalledTimes(2)
    })

    it('picks a stopped batch up in its folder, whatever the day: named ones aren’t made again, an unnamed one is finished (RW-387)', async () => {
      const firstStarted = new Date(Date.now() - 31 * 60 * 60 * 1000).toISOString()
      const madeThen = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString()
      saveStoppedBatch('test.', 'p1', 'tp1', { folderName: 'Monthly review — then', startedAt: firstStarted })
      createReportFolder.mockImplementation(async ({ id, name }) => ({ id, name, reportCount: 1, created: true }))
      fetchReports.mockImplementation(async ({ folderId } = {}) => ({
        reports: folderId
          ? [
              {
                ...stored({ id: 'brown-then' }),
                title: 'Monthly review — Brown Family',
                folderId,
                createdAt: madeThen,
              },
              // Its page closed before it was named; AutoQL filled it in meanwhile.
              {
                ...stored({ id: 'nguyen-then', dataStatus: 'DONE' }),
                folderId,
                createdAt: madeThen,
                report: undefined,
              },
            ]
          : [],
        totalPages: 1,
      }))
      fetchReport.mockImplementation(async ({ id }) => ({
        ...stored({ id, version: 2, dataStatus: 'DONE' }),
        report: { ...documentOf([]), sessionFilterLocks: [NGUYEN] },
      }))
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      setup({ enableFilterLocks: true })
      await startEach(STARTS, { folderName: 'Monthly review — then', madeAs: 'Quarterly review' })

      await finalNotice(
        /^Your report is in “Monthly review — then”\. 1 was made before it stopped, so it wasn’t made again\.$/,
      )
      // Nguyen's isn't made again: the report left unnamed is named, and that's all.
      expect(createReportFromTemplate).not.toHaveBeenCalled()
      expect(lastSaveOf('nguyen-then').report.title).toBe('Monthly review — Nguyen Family')
      // Run to its end now, it's not one to pick up any more.
      expect(loadStoppedBatch('test.', 'p1', 'tp1')).toBeNull()
    })

    it('forgets a batch stopped once its last were under way, and says they’re all made (RW-387)', async () => {
      createReportFromTemplate.mockImplementation(async (start) => made(start, { dataStatus: 'PENDING' }))
      let fill
      const filled = new Promise((resolve) => {
        fill = resolve
      })
      fetchReportDataStatus.mockImplementation(async () => {
        await filled
        return { dataStatus: 'DONE', version: 3, dataUpdatedAt: 'now', dataErrors: [] }
      })
      fetchReport.mockImplementation(async ({ id }) =>
        made(
          { id, sessionFilterLocks: [STARTS.find((s) => s.id === id).lock] },
          { version: 3, dataStatus: 'DONE', blocks: [dataBlock('d1', answered)] },
        ),
      )
      setup({ enableFilterLocks: true })
      await startEach()
      // Both under way at once (a few at a time): none left to start when Stop is pressed.
      await waitFor(() => expect(createReportFromTemplate).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(batchNotice()?.action?.label).toBe('Stop'))
      act(() => batchNotice().action.onClick())
      await act(async () => fill())

      await finalNotice(/^Both reports are in “Monthly review — .+”\.$/)
      expect(loadStoppedBatch('test.', 'p1', 'tp1')).toBeNull()
    })

    it('leaves alone a report the user renamed, rather than finish it under its batch name (RW-387)', async () => {
      const today = new Date().toISOString()
      fetchReports.mockImplementation(async ({ folderId } = {}) => ({
        reports: folderId
          ? [
              {
                ...stored({ id: 'smith-final' }),
                title: 'Brown — final',
                folderId,
                createdAt: today,
                report: undefined,
              },
            ]
          : [],
        totalPages: 1,
      }))
      fetchReport.mockImplementation(async ({ id }) => ({
        ...stored({ id, version: 2, dataStatus: 'DONE' }),
        title: 'Brown — final',
        report: { ...documentOf([]), title: 'Brown — final', sessionFilterLocks: [BROWN] },
      }))
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      setup({ enableFilterLocks: true })
      await startEach(STARTS, { madeAs: 'Quarterly review' })

      await finalNotice(
        /^Your report is in “Monthly review — .+”\. 1 was there already from earlier today, so it wasn’t made again\.$/,
      )
      // Brown's, renamed by the user, isn't made again, nor renamed back: only Nguyen's is made.
      expect(createReportFromTemplate).toHaveBeenCalledTimes(1)
      expect(createReportFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ sessionFilterLocks: [NGUYEN] }))
      expect(lastSaveOf('smith-final')).toBeUndefined()
    })

    it('finishes a report made earlier through the saver it has open, keeping what wasn’t saved yet (RW-387)', async () => {
      const today = new Date().toISOString()
      // Made earlier today, its page closed before it was named; AutoQL leaves its data to the page.
      const half = {
        ...stored({ id: 'nguyen-half', blocks: [dataBlock('d1')] }),
        folderId: 'f-batch',
        createdAt: today,
      }
      const withLock = { ...half, report: { ...half.report, sessionFilterLocks: [NGUYEN] } }
      fetchReports.mockImplementation(async ({ folderId } = {}) => ({
        reports: [{ ...withLock, folderId: folderId || 'f-batch', report: undefined }],
        totalPages: 1,
      }))
      fetchReport.mockImplementation(async () => withLock)
      createReportFolder.mockImplementation(async ({ name }) => ({
        id: 'f-batch',
        name,
        reportCount: 1,
        created: true,
      }))
      // Open in a tab, with an edit that waits to be saved.
      setup({ enableFilterLocks: true, saveDelay: 60000 })
      await waitFor(() => expect(homeProps.current?.reports?.length).toBe(1))
      await act(async () => homeProps.current.openReport('nguyen-half'))
      await waitFor(() => expect(mockBuilder.props?.report?.blocks).toHaveLength(1))
      act(() =>
        mockBuilder.props.onChange({
          ...mockBuilder.props.report,
          blocks: [...mockBuilder.props.report.blocks, { id: 'note', type: 'text', text: 'Mine, not saved yet' }],
        }),
      )

      await startEach([{ id: R2, lock: NGUYEN }], { madeAs: 'Quarterly review' })
      await waitFor(() => expect(lastSaveOf('nguyen-half')?.report.title).toBe('Monthly review — Nguyen Family'))
      const saved = lastSaveOf('nguyen-half').report
      expect(saved.blocks.map((block) => block.id)).toEqual(['d1', 'note'])
      expect(saved.blocks[0].capture?.config.household).toBe('Nguyen Family')
      expect(createReportFromTemplate).not.toHaveBeenCalled()
    })

    it('makes nothing when every household has its report there already, and says so', async () => {
      const today = new Date().toISOString()
      const inFolder = (folderId) => [
        { ...stored({ id: 'b' }), title: 'Monthly review — Brown Family', folderId, createdAt: today },
        { ...stored({ id: 'n' }), title: 'Monthly review — Nguyen Family', folderId, createdAt: today },
      ]
      fetchReports.mockImplementation(async ({ folderId } = {}) => ({
        reports: folderId ? inFolder(folderId) : [],
        totalPages: 1,
      }))
      setup({ enableFilterLocks: true })
      await startEach()
      await finalNotice(/^All 2 reports are already in “Monthly review — .+”\.$/)
      expect(createReportFromTemplate).not.toHaveBeenCalled()
    })

    it('makes one batch at a time in this browser, whichever tab: a lease another tab holds turns it down', async () => {
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      localStorage.setItem('test.reportBatch', JSON.stringify({ owner: 'another tab', heartbeatAt: Date.now() }))
      setup({ enableFilterLocks: true })
      await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
      fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
      await expect(
        mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS }),
      ).rejects.toMatchObject({ code: 'REPORT_BATCH_ELSEWHERE' })
      expect(createReportFolder).not.toHaveBeenCalled()

      // Not kept by that tab any more (it closed): this one makes it, and lets the lease go once it's done.
      localStorage.setItem(
        'test.reportBatch',
        JSON.stringify({ owner: 'another tab', heartbeatAt: Date.now() - 3 * 60000 }),
      )
      const waits = []
      createReportFromTemplate.mockImplementation((start) => {
        const wait = deferred()
        waits.push(() => wait.resolve(made(start)))
        return wait.promise
      })
      await act(() =>
        mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS }),
      )
      expect(JSON.parse(localStorage.getItem('test.reportBatch')).owner).not.toBe('another tab')
      await act(async () => waits.forEach((go) => go()))
      await finalNotice(/^Both reports are in/)
      expect(localStorage.getItem('test.reportBatch')).toBeNull()
    })

    it('tells the host while one runs, asks before the page closes, and lets it go when the workspace does', async () => {
      createReportFromTemplate.mockReturnValue(new Promise(() => {}))
      const onBatchRunningChange = jest.fn()
      const workspace = React.createRef()
      const page = setup({ enableFilterLocks: true, onBatchRunningChange, ref: workspace })
      expect(workspace.current.isBatchRunning()).toBe(false)
      await startEach()
      expect(onBatchRunningChange).toHaveBeenLastCalledWith(true)
      expect(workspace.current.isBatchRunning()).toBe(true)

      const leaving = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(leaving)
      expect(leaving.defaultPrevented).toBe(true)

      page.unmount()
      expect(onBatchRunningChange).toHaveBeenLastCalledWith(false)
      expect(localStorage.getItem('test.reportBatch')).toBeNull()
    })

    it('offers Stop on the home page the workspace draws where the host draws none', async () => {
      createReportFromTemplate.mockReturnValue(new Promise(() => {}))
      setup({ enableFilterLocks: true, renderHome: undefined })
      const newReport = within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' })
      await waitFor(() => expect(newReport).toBeEnabled())
      fireEvent.click(newReport)
      await act(() =>
        mockDialogs.newReport.onStartEachFromTemplate({ templateId: 'tp1', title: 'Monthly review', starts: STARTS }),
      )
      expect(screen.getByText(/^Making 2 reports in “Monthly review — .+”: 0 done so far\./)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
      expect(screen.getByText(/^Stopping: the reports under way are being finished/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    })

    it('says only how the batch under way is going, not how the one before ended', async () => {
      createReportFromTemplate.mockImplementation(async (start) => made(start))
      setup({ enableFilterLocks: true })
      await startEach()
      await finalNotice(/^Both reports are in/)

      createReportFromTemplate.mockReturnValue(new Promise(() => {}))
      fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
      await act(() =>
        mockDialogs.newReport.onStartEachFromTemplate({
          templateId: 'tp1',
          title: 'Monthly review',
          starts: [{ id: R3, lock: lock('Chen Family') }],
        }),
      )
      expect(homeProps.current.notices.map((notice) => notice.text)).toEqual([
        expect.stringMatching(
          /^Making 1 report in “Monthly review — .+”: 0 done so far\. Keep this page open until it’s done\.$/,
        ),
      ])
    })

    it('hands the host’s limit to New report', async () => {
      setup({ enableFilterLocks: true, batchLimit: null })
      await waitFor(() => expect(homeProps.current?.reports).not.toBeNull())
      fireEvent.click(within(screen.getByTestId('reports-tabs')).getByRole('button', { name: 'New report' }))
      expect(mockDialogs.newReport.batchLimit).toBeNull()
    })
  })
})

describe('madeForBatch and picksUp: what a batch counts as made already (RW-371, RW-387)', () => {
  it('counts, for a new batch, only what was made the same day', () => {
    expect(madeForBatch('2026-11-29T21:00:00', { startedAt: '2026-11-29T23:00:00' })).toBe(true)
    // A folder used again the next morning: last night's are made again.
    expect(madeForBatch('2026-11-29T21:00:00', { startedAt: '2026-11-30T08:00:00' })).toBe(false)
    expect(madeForBatch(undefined, { startedAt: '2026-11-30T08:00:00' })).toBe(false)
  })

  it('counts, for a batch picked up, what was made since it was first started, across midnight too', () => {
    const since = '2026-11-29T23:50:00'
    expect(madeForBatch('2026-11-29T23:55:00', { startedAt: '2026-11-30T00:10:00', since })).toBe(true)
    // Give or take the service's clock.
    expect(madeForBatch('2026-11-29T23:45:00', { startedAt: '2026-11-30T00:10:00', since })).toBe(true)
    expect(madeForBatch('2026-11-29T21:00:00', { startedAt: '2026-11-30T00:10:00', since })).toBe(false)
    expect(madeForBatch(null, { startedAt: '2026-11-30T00:10:00', since })).toBe(false)
  })

  it('picks the template’s stopped batch up in its folder, whatever its case, for a week', () => {
    const stopped = { folderName: 'Monthly review — Nov 29, 2026', startedAt: '2026-11-29T23:50:00' }
    const after = new Date('2026-11-30T00:10:00')
    expect(picksUp(stopped, '  monthly review — nov 29, 2026 ', after)).toBe(true)
    expect(picksUp(stopped, 'Monthly review — Nov 30, 2026', after)).toBe(false)
    expect(picksUp(stopped, stopped.folderName, new Date('2026-12-07T00:00:00'))).toBe(false)
    expect(picksUp(null, stopped.folderName, after)).toBe(false)
  })
})

describe('batchFolderOf: the folder a batch goes into (RW-387)', () => {
  it('is the name given, trimmed and never cut, or the one suggested for the template and the day', () => {
    const day = new Date(2026, 10, 27)
    const long = `${'a'.repeat(85)}😀`
    expect(batchFolderOf(`  ${long}  `, 'Monthly review', day)).toBe(long)
    expect(batchFolderOf('   ', 'Monthly review', day)).toMatch(/^Monthly review — Nov 27, 2026$/)
    expect(batchFolderOf(null, 'Monthly review', day)).toMatch(/^Monthly review — Nov 27, 2026$/)
  })
})
