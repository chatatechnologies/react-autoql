import React from 'react'
import PropTypes from 'prop-types'
import axios from 'axios'
import { v4 as uuid } from 'uuid'
import {
  authenticationDefault,
  autoQLConfigDefault,
  dataFormattingDefault,
  deepEqual,
  REQUEST_CANCELLED_ERROR,
} from 'autoql-fe-utils'

import { ErrorBoundary } from '../../containers/ErrorHOC'
import { withTheme } from '../../theme'
import { authenticationType, autoQLConfigType, dataFormattingType } from '../../props/types'

import { BLOCK_TYPES, ORIENTATION_OPTIONS, RB, RERUN_ALL_CONCURRENCY } from './constants'
import { STRINGS } from './strings'
import { createBlock, normalizeBlock, normalizeReport } from './model/reportSchema'
import {
  duplicateBlock,
  insertBlock,
  insertBlockAt,
  moveBlock,
  removeBlock,
  replaceBlock,
  replaceDataSource,
  resetBlockStyle,
  setDataSource,
  setSessionFilterLocks,
  setTitle,
  updateBlock,
  updateBlockStyle,
  updatePageSetup,
} from './model/reportOperations'
import { buildTileIndex, resolveTile } from './model/tiles'
import { filterLocksKey, summarizeFilterLocks } from './model/filterLocks'
import { approveReport, heldApproval, withoutApproval } from './model/approval'
import { coverDefaults, setCoverPart } from './model/cover'
import { fitsInReport } from './model/images'
import { carriesFiles, imageFileOf, imageFileProblem, readImageFile } from './run/imageFile'
import { canRerun, getDataBlockView, isCapture, otherLockOf } from './model/blockView'
import {
  getAnalysisBlocker,
  getAnalysisInput,
  getAnalysisTargets,
  getAnalysisView,
  toAnalysisMarkdown,
} from './model/analysis'
import { runAnalysis } from './run/analysis'
import { getAnalysisObjectiveUsed } from '../../utils/autoAnalyze'
import { executeReport, formatPrintedDate, getRunLabel, planReportRun, summarizeRun } from './run/reportRun'
import { captureQuestion } from './run/captureRun'
import { getPageGeometry } from './layout/pageGeometry'
import { DEFAULT_CHART_TIMEOUT, waitForCharts } from './print/waitForCharts'
import { printFrame } from './print/printFrame'

import { Toolbar } from './components/Toolbar'
import { Palette } from './components/Palette'
import { BlockDetails, defaultDraft } from './components/BlockDetails'
import { BrandingDialog } from './components/BrandingDialog'
import { ConfirmDialog } from './components/ConfirmDialog'
import { Icon } from './components/icons'
import { Sheet } from './components/Sheet'
import { CoverSheet } from './components/CoverSheet'
import { COVER_ID } from './components/Cover'
import { EditorPagination } from './components/EditorPagination'
import { getStartPages, isPrintable } from './layout/paginate'
import { PropertiesPanel, readPanelOpen, storePanelOpen } from './components/PropertiesPanel'
import { PanelResizer, readPanelWidth, storePanelWidth } from './components/PanelResizer'
import { readZoom, storeZoom, ZoomFrame } from './components/ZoomFrame'
import { PrintPreview } from './components/preview/PrintPreview'
import { BrandFonts, footerText, hasDataBlocks } from './components/PageFurniture'
import { RichTextContext } from './components/RichText'
import { mergeBranding } from './model/branding'
import { fetchBranding, saveBranding as saveOrgBranding } from './run/brandingApi'

import './ReportBuilder.scss'
import './ReportPaper.scss'

// The report builder: a controlled editor for a report (`report` + `onChange`), which lays it out on true
// Letter pages and prints it with the browser. Data blocks keep what they were given — an answer as it was
// shown when it was added — and nothing reruns by itself (running every block as one, enableRunReport, is
// opt-in). It stores none of the report itself: the host persists `report`. (It remembers only how wide its
// properties panel was left, in this browser.)

let panelIds = 0

// What a rerun hears of a block taken out, or that no longer asks that question or can't be rerun (blockView's
// canRerun), since Rerun all started or by the time its answer comes: done, with nothing to rerun.
const NOTHING_TO_RERUN = 'nothing to rerun'

// How long a deleted block can be put back for.
const UNDO_REMOVE_MS = 10000

// What takes the focus when the panel is opened at one of its settings: its first control.
const FOCUSABLE_SETTING = 'button:not([disabled]), input:not([disabled]), select:not([disabled])'

const memoize = (fn) => {
  let lastArgs = null
  let lastResult
  return (...args) => {
    if (lastArgs && args.length === lastArgs.length && args.every((arg, i) => arg === lastArgs[i])) {
      return lastResult
    }
    lastArgs = args
    lastResult = fn(...args)
    return lastResult
  }
}

const sameEntries = (a, b) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

export class ReportBuilderWithoutTheme extends React.Component {
  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    // Host-fetched dashboards whose tiles data blocks can show: [{ id, name, tiles, slicers? }]
    dashboards: PropTypes.arrayOf(
      PropTypes.shape({
        id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
        name: PropTypes.string,
        tiles: PropTypes.arrayOf(PropTypes.object),
        slicers: PropTypes.arrayOf(PropTypes.object),
      }),
    ),
    report: PropTypes.shape({
      schemaVersion: PropTypes.number,
      title: PropTypes.string,
      page: PropTypes.object,
      blocks: PropTypes.arrayOf(PropTypes.object),
    }),
    onChange: PropTypes.func,
    // The branding the pages are drawn with (model/branding.js). With enableBranding, what the organisation set in
    // AutoQL wins and this fills in the rest — the organisation's name, say.
    branding: PropTypes.shape({
      name: PropTypes.string,
      logoUrl: PropTypes.string,
      wordmarkUrl: PropTypes.string,
      position: PropTypes.oneOf(['left', 'center', 'right']),
      colors: PropTypes.arrayOf(PropTypes.string),
      headingFont: PropTypes.shape({ name: PropTypes.string, url: PropTypes.string }),
      bodyFont: PropTypes.shape({ name: PropTypes.string, url: PropTypes.string }),
    }),
    // The organisation's branding is kept by AutoQL (`/autoql/api/v1/reports/branding`): the builder loads it and
    // draws it over `branding`. Off by default: only `branding` is drawn.
    enableBranding: PropTypes.bool,
    // With enableBranding: adds "Branding…" to the report options menu (⋮), once AutoQL has answered, to change
    // the organisation's branding. Saving takes AutoQL's organisation-admin grant, so say who may: an app's
    // owners and admins, say.
    canEditBranding: PropTypes.bool,
    onRunComplete: PropTypes.func,
    onErrorCallback: PropTypes.func,
    getAuthenticationForProject: PropTypes.func,
    // A stylesheet that loads the named typefaces (Archivo, Newsreader, IBM Plex Mono). None by default.
    fontStylesheetUrl: PropTypes.string,
    // Run report: the builder fetches every data block itself. Off by default — blocks show what was
    // captured when they were added ("Add to Report…"), and running is kept for refreshing them later.
    enableRunReport: PropTypes.bool,
    // Data blocks can be made here, not only arrive with "Add to Report…": an empty one asks a question once
    // and keeps the answer (with a Rerun button), or takes tiles from pickDashboardTiles. Off by default. The
    // questions asked here can be rerun all at once, too (Rerun all).
    enableDataBlocks: PropTypes.bool,
    // With enableDataBlocks: an empty Data block offers "Pick dashboard tiles…", which calls this. The host
    // shows its own picker and resolves with the blocks to put in the empty block's place (in order), or
    // null to leave it as it is.
    pickDashboardTiles: PropTypes.func,
    // Analysis blocks can be made and written here: Auto Analyze's wording about one result, one credit per
    // run. Off by default; analyses already in a report always show and print.
    enableAnalysis: PropTypes.bool,
    // Adds "New report · Get started…" to the palette, which calls this; the host starts the new report.
    onGetStarted: PropTypes.func,
    // The host's own element for the toolbar, shown just before Preview (and in the preview): whether the
    // report is saved, say. None by default.
    toolbarStatus: PropTypes.node,
    // Shows the report and nothing that changes it: its pages as they print, with no way back to editing (or to
    // printing) until it's turned off — while AutoQL fills in a report's data, say, or to show a template.
    readOnly: PropTypes.bool,
    // Adds "Save as template…" to the report options menu (⋮), which calls this: the host makes a template from the
    // report. None by default.
    onSaveAsTemplate: PropTypes.func,
    // What a Data block with no answer says about it: in a template ('template'), while AutoQL fills in the
    // report's data ('filling'), or once it has ('filled'), with why it couldn't fill the blocks in `errors`
    // (blockId → { reason, message }).
    dataFill: PropTypes.shape({
      state: PropTypes.oneOf(['template', 'filling', 'filled']),
      errors: PropTypes.objectOf(PropTypes.shape({ reason: PropTypes.string, message: PropTypes.string })),
    }),
    // A report can be for one value, or several, of what the host's data locks on (its households, say): the
    // report's filter lock (model/filterLocks.js), set in the panel when nothing is selected, which every question in
    // it is asked with. Off by default; a report that has one is asked with it either way.
    enableFilterLocks: PropTypes.bool,
    // With enableFilterLocks: the host's values to lock on, as a function resolving with their names, called the
    // first time the picker opens. Without it, the picker searches AutoQL's values.
    loadFilterLockSuggestions: PropTypes.func,
    // With enableFilterLocks: what the host calls the lock, and having none ({ title: 'Households', none: 'All
    // households' }).
    filterLockLabels: PropTypes.shape({ title: PropTypes.string, none: PropTypes.string }),
    // When the host gave the report the filter lock it has (ms since the epoch): answers from before then were asked
    // without it, and Rerun all is offered for them. A change made here counts too, without this.
    lockChangedAt: PropTypes.number,
    // Reports are approved before they go out (RW-372): until it's approved, a report prints as a draft, with DRAFT
    // across every page. Report options › Approve… (and Approve… in the preview) asks "I have reviewed and approved
    // this report.", and an approved report prints "Prepared by {name}, {date}" at the foot of every page instead.
    // It opens as it prints, locked: Edit… asks first, and returns it to draft. The footer's room is kept on every page
    // while this is on, so approving doesn't move what's on the pages. The approval is kept in the report
    // (model/approval.js). Off by default.
    enableApproval: PropTypes.bool,
    // With enableApproval: the signed-in user's name, which an approval is made under. Without one, nothing can be
    // approved here.
    approverName: PropTypes.string,
    // With enableApproval: the report's id where the host keeps it. An approval holds for this report only, as it was
    // approved: a copy of it (a template made from it, a report started from that), or the report changed anywhere
    // (Add to Report, say), is a draft.
    reportId: PropTypes.string,
    // Images, and a cover that's edited on its page (RW-391). Image blocks hold a picture chosen, dropped or pasted, with
    // a caption under it; an image pasted or dropped anywhere else on the report becomes one. With Cover page on, the
    // cover is the editor's first page: a hero image, the title with a few lines under it, who the report is prepared
    // for (its filter lock, until that's typed over) and by (`userName`, until typed over), and a disclosure. The
    // images are kept in the report, made smaller first (model/images.js). A template keeps them only where AutoQL's
    // report service does (RW-392), so it's off by default; a report that has them shows and prints them either way.
    enableCoverAndImages: PropTypes.bool,
    // With enableCoverAndImages: the signed-in user's name, who a cover says prepared the report until it's typed over.
    userName: PropTypes.string,
    // The report is a template, edited in Manage templates (RW-400). Each report started from it says on its cover what
    // it's for and who prepared it, so the template's cover, in the editor and its preview, says what goes in those
    // lines rather than a household or a name, and they aren't typed in. AutoQL's report service keeps a line taken
    // off, and leaves out one typed over (RW-392).
    isTemplate: PropTypes.bool,
    className: PropTypes.string,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    dashboards: [],
    report: undefined,
    onChange: () => {},
    branding: undefined,
    enableBranding: false,
    canEditBranding: false,
    onRunComplete: () => {},
    onErrorCallback: () => {},
    getAuthenticationForProject: undefined,
    fontStylesheetUrl: null,
    enableRunReport: false,
    enableDataBlocks: false,
    pickDashboardTiles: undefined,
    enableAnalysis: false,
    onGetStarted: undefined,
    toolbarStatus: null,
    readOnly: false,
    onSaveAsTemplate: undefined,
    dataFill: null,
    enableFilterLocks: false,
    loadFilterLockSuggestions: undefined,
    filterLockLabels: undefined,
    lockChangedAt: undefined,
    enableApproval: false,
    approverName: undefined,
    reportId: undefined,
    enableCoverAndImages: false,
    userName: undefined,
    isTemplate: false,
    className: undefined,
  }

  constructor(props) {
    super(props)
    this.rootRef = React.createRef()
    this.bodyRef = React.createRef()
    this.previewRef = React.createRef()
    this.optionsRef = React.createRef()
    this.blockCache = new WeakMap()
    this.runId = 0
    panelIds += 1
    this.panelId = `${RB}-panel-${panelIds}`
    // How the text editors on the page (RichTextEditor) say which of them has the caret, and in which block,
    // for the formatting bar on top of that block.
    this.richText = {
      activate: (editor, blockId = null) =>
        this.setState((state) =>
          state.richEditor === editor && state.richBlockId === blockId
            ? null
            : { richEditor: editor, richBlockId: blockId },
        ),
      // Kept while the focus moves to the formatting bar (its link field, its style menu).
      deactivate: (editor, nextFocus) => {
        if (nextFocus?.closest?.('[data-formatting-bar]')) {
          return
        }
        this.setState((state) => (state.richEditor === editor ? { richEditor: null, richBlockId: null } : null))
      },
    }

    this.state = {
      selectedId: null,
      details: null, // { type, draft, position } while the details layer is open
      previewOpen: false,
      layoutInfo: null,
      run: null, // { id, status: running | done | cancelled, runAt, done, total, keys }
      results: {},
      printing: false,
      notice: null,
      // The block deleted last, and where it was, while it can still be put back: { block, index }.
      removed: null,
      // The text editor with the caret, and the block it's in, for the formatting bar (null: none).
      richEditor: null,
      richBlockId: null,
      // blockId → { kind: 'tiles' | 'question' | 'analysis', seq, query?, error? } while a block waits (or failed)
      pending: {},
      // The properties panel's width once it's been resized (PanelResizer), else null for its own.
      panelWidth: readPanelWidth(),
      // Whether the properties panel shows: the toolbar's button hides it, giving the page its room, and shows
      // it again. Selecting a block while it's hidden leaves it hidden.
      panelOpen: readPanelOpen(),
      // The zoom the pages are shown at, in the editor and the preview (ZoomFrame), and what fit comes to
      // where they're shown now.
      zoom: readZoom(),
      fitScale: 1,
      // Where the editor's pages break (EditorPagination): { startPages, count }, or null for one sheet.
      editorPages: null,
      // The organisation's branding as AutoQL has it (enableBranding), and whether AutoQL has answered; the
      // Branding dialog, from the report options menu.
      orgBranding: null,
      brandingReady: false,
      brandingOpen: false,
      // Rerun all, while it runs and after one that some questions didn't answer: { total, done, failed, running }.
      rerunAll: null,
      // When the report's filter lock last changed (ms): answers from before then were asked with the one it had, and
      // Rerun all is offered for them.
      lockChangedAt: null,
      // The approval question open (enableApproval): 'approve', or 'edit' for an approved report; null for none.
      approvalDialog: null,
      // An image's block id, or COVER_ID for the cover's → { reading } while it's read, { error } when it couldn't be
      // kept (enableCoverAndImages).
      imageWork: {},
    }
    this.pendingSeq = 0
    this.pendingSeqs = {} // blockId → the seq of the one wait that may still land
    this.pendingAborts = {} // blockId → the AbortController of a question on its way
    this.brandingSeq = 0
    this.imageSeq = 0
    this.imageSeqs = {} // an image's block id (or COVER_ID) → the seq of the one read that may still land
  }

  componentDidMount() {
    this.mounted = true
    this.loadBranding()
  }

  componentDidUpdate(prevProps) {
    const before = prevProps.authentication || {}
    const now = this.props.authentication || {}
    if (
      prevProps.enableBranding !== this.props.enableBranding ||
      before.token !== now.token ||
      before.domain !== now.domain ||
      before.apiKey !== now.apiKey
    ) {
      this.loadBranding()
    }
    // The report's filter lock changed (here, or by the host: a report filled in before it got its lock): its answers
    // were asked without it, and Rerun all is offered to ask them again.
    if (
      prevProps.report &&
      filterLocksKey(prevProps.report.sessionFilterLocks) !== filterLocksKey(this.props.report?.sessionFilterLocks)
    ) {
      this.setState({ lockChangedAt: Date.now() })
    }
  }

  componentWillUnmount() {
    this.mounted = false
    clearTimeout(this.removedTimer)
    this.cancelRequests()
    Object.values(this.pendingAborts).forEach((controller) => controller?.abort())
    this.printJob?.remove()
  }

  // ---------------------------------------------------------------- derived state

  // Normalized once per block object, so a block the host passes back unchanged keeps its identity and
  // doesn't redraw (a chart redraw is expensive).
  normalizeBlockCached = (block) => {
    if (!block || typeof block !== 'object') {
      return null
    }
    const hit = this.blockCache.get(block)
    if (hit) {
      return hit
    }
    const normalized = normalizeBlock(block)
    if (normalized) {
      this.blockCache.set(block, normalized)
      this.blockCache.set(normalized, normalized)
    }
    return normalized
  }

  getReport = () => {
    const raw = this.props.report
    if (raw === this.lastRawReport && this.lastReport) {
      return this.lastReport
    }
    const rawBlocks = Array.isArray(raw?.blocks) ? raw.blocks : []
    const base = normalizeReport(raw && typeof raw === 'object' ? { ...raw, blocks: [] } : raw)
    this.lastRawReport = raw
    this.lastReport = { ...base, blocks: rawBlocks.map(this.normalizeBlockCached).filter(Boolean) }
    return this.lastReport
  }

  getTileIndex = memoize((dashboards) => buildTileIndex(dashboards))

  // The approval that holds for the report as the host passed it (model/approval.js), with enableApproval: null for a
  // draft. Worked out again only when the report or its id changes.
  getHeldApproval = memoize((report, reportId) => heldApproval(report, reportId))

  approvalOf = () => (this.props.enableApproval ? this.getHeldApproval(this.props.report, this.props.reportId) : null)

  // An approved report is shown as it prints, and nothing changes it until Edit… returns it to draft.
  isLocked = () => !this.props.readOnly && !!this.approvalOf()

  getPlan = memoize((report, tileIndex, authentication, autoQLConfig, getAuthenticationForProject) =>
    planReportRun({ report, tileIndex, authentication, autoQLConfig, getAuthenticationForProject }),
  )

  // What each runnable block would fetch now. Kept the same object while nothing changes, so the views
  // derived from it do too (the token is re-minted hourly but isn't part of a key).
  getRequestKeys = (plan) => {
    const keys = {}
    plan.jobs.forEach((job) => {
      keys[job.blockId] = job.key
    })
    if (this.lastRequestKeys && sameEntries(this.lastRequestKeys, keys)) {
      return this.lastRequestKeys
    }
    this.lastRequestKeys = keys
    return keys
  }

  // A block's view is rebuilt only when something it depends on changed, so typing in a heading doesn't
  // redraw every table and chart in the report.
  getViews = memoize((report, tileIndex, results, requestKeys, runningKeys, dataFill) => {
    const previous = this.viewEntries || {}
    const entries = {}
    const views = {}
    report.blocks.forEach((block) => {
      if (block.type !== 'data') {
        return
      }
      const requestKey = requestKeys[block.id]
      const running = requestKey != null && runningKeys?.[block.id] === requestKey
      const found = block.source?.type === 'tile' ? resolveTile(tileIndex, block.source) : null
      const fillState = dataFill?.state
      const fillError = dataFill?.errors?.[block.id]
      const inputs = [
        block,
        found?.tile,
        found?.dashboard,
        results[block.id],
        requestKey,
        running,
        fillState,
        fillError,
      ]
      const old = previous[block.id]
      const fill = fillState ? { state: fillState, error: fillError } : undefined
      const entry =
        old && old.inputs.length === inputs.length && old.inputs.every((value, i) => value === inputs[i])
          ? old
          : {
              inputs,
              view: getDataBlockView({ block, tileIndex, result: results[block.id], requestKey, running, fill }),
            }
      entries[block.id] = entry
      views[block.id] = entry.view
    })
    // Then analyses, which read the view of the Data block they're about.
    report.blocks.forEach((block) => {
      if (block.type !== 'analysis') {
        return
      }
      const target = block.target
        ? report.blocks.find((other) => other.id === block.target && other.type === 'data')
        : undefined
      const inputs = [block, target, target ? views[target.id] : undefined]
      const old = previous[block.id]
      const entry =
        old && old.inputs.length === inputs.length && old.inputs.every((value, i) => value === inputs[i])
          ? old
          : { inputs, view: getAnalysisView({ block, target, targetView: inputs[2] }) }
      entries[block.id] = entry
      views[block.id] = entry.view
    })
    this.viewEntries = entries
    return views
  })

  derive = () => {
    const report = this.getReport()
    const tileIndex = this.getTileIndex(this.props.dashboards)
    const plan = this.getPlan(
      report,
      tileIndex,
      this.props.authentication,
      this.props.autoQLConfig,
      this.props.getAuthenticationForProject,
    )
    const requestKeys = this.getRequestKeys(plan)
    const { run, results } = this.state
    const runningKeys = run?.status === 'running' ? run.keys : null
    const views = this.getViews(report, tileIndex, results, requestKeys, runningKeys, this.props.dataFill)
    return { report, tileIndex, plan, requestKeys, views }
  }

  // Edited since the last run in a way that changes what some block would fetch.
  isStale = (requestKeys) => {
    const { run } = this.state
    if (!run || run.status === 'running') {
      return false
    }
    return Object.keys(requestKeys).some((id) => run.keys[id] !== requestKeys[id])
  }

  // ---------------------------------------------------------------- editing

  // Remembers what it emitted: something that finishes later builds on it until the host passes a report
  // back (a host may apply onChange a render or more later). A read-only report isn't changed: anything that
  // lands meanwhile (an answer on its way, say) is dropped, as it is for an approved one. Any change made here ends an
  // approval the report still carries (one that no longer holds), so changing it back doesn't approve it again.
  change = (next) => {
    if (this.props.readOnly || this.isLocked()) {
      return
    }
    this.emit(withoutApproval(next))
  }

  emit = (next) => {
    this.lastEmitted = { base: this.props.report, report: next }
    this.props.onChange(next)
  }

  // ---------------------------------------------------------------- approval (enableApproval, RW-372)

  // Approve… is offered on a draft, where the host says who's approving.
  canApprove = () =>
    !!this.props.enableApproval &&
    !this.props.readOnly &&
    !!(this.props.approverName || '').trim() &&
    !this.approvalOf()

  // Why the report can't be approved yet: an answer still on its way would change it once it is.
  approveBlocked = () => {
    const { pending, rerunAll, run } = this.state
    const waiting =
      Object.values(pending).some((wait) => wait && !wait.error) || !!rerunAll?.running || run?.status === 'running'
    return waiting ? STRINGS.approval.approveWait : null
  }

  openApprove = () => {
    if (this.canApprove() && !this.approveBlocked()) {
      this.setState({ approvalDialog: 'approve', details: null })
    }
  }

  openEdit = () => {
    if (this.isLocked()) {
      this.setState({ approvalDialog: 'edit' })
    }
  }

  closeApprovalDialog = () => this.setState({ approvalDialog: null })

  // "I have reviewed and approved this report.": the report as it is now, approved under the host's name. It's shown
  // as it prints from then on.
  approve = () => {
    if (!this.canApprove() || this.approveBlocked()) {
      this.closeApprovalDialog()
      return
    }
    this.emit(approveReport(this.getLatestReport(), { name: this.props.approverName, reportId: this.props.reportId }))
    this.setState({ approvalDialog: null, previewOpen: false, selectedId: null, details: null })
  }

  // Edit… on an approved report, once it's asked: the report is a draft again, and back in the editor.
  returnToDraft = () => {
    if (this.isLocked()) {
      this.emit(withoutApproval(this.getLatestReport()))
    }
    this.setState({ approvalDialog: null, previewOpen: false })
  }

  // Before the host's own status in the toolbar: a draft, or who approved it and when.
  renderApprovalStatus = (approval) => {
    if (!this.props.enableApproval || this.props.readOnly) {
      return null
    }
    const text = approval
      ? STRINGS.approval.approvedBy(approval.name, formatPrintedDate(approval.at))
      : STRINGS.approval.draft
    return (
      <span
        className={`${RB}-approval-status`}
        data-state={approval ? 'approved' : 'draft'}
        title={text}
        data-test='report-builder-approval-status'
      >
        {approval ? <Icon name='check' size={12} /> : null}
        <span className={`${RB}-approval-status-text`}>{text}</span>
      </span>
    )
  }

  renderApprovalDialog = () => {
    const { approvalDialog } = this.state
    if (approvalDialog === 'approve' && this.canApprove()) {
      return (
        <ConfirmDialog
          title={STRINGS.approval.approveTitle}
          message={STRINGS.approval.approveConfirm}
          confirmLabel={STRINGS.approval.approveAction}
          onConfirm={this.approve}
          onCancel={this.closeApprovalDialog}
          testId='report-builder-approve-dialog'
        />
      )
    }
    if (approvalDialog === 'edit' && this.isLocked()) {
      return (
        <ConfirmDialog
          title={STRINGS.approval.editTitle}
          message={STRINGS.approval.editConfirm}
          confirmLabel={STRINGS.approval.editAction}
          onConfirm={this.returnToDraft}
          onCancel={this.closeApprovalDialog}
          testId='report-builder-edit-dialog'
        />
      )
    }
    return null
  }

  // The report as it stands for a change made now: the last one emitted, until the host passes a new one. Every
  // edit builds on it, so two in a row (a keystroke while a style change is on its way) both count.
  getLatestReport = () => {
    const emitted = this.lastEmitted
    return emitted && emitted.base === this.props.report ? emitted.report : this.getReport()
  }

  onTitleChange = (title) => this.change(setTitle(this.getLatestReport(), title))

  onPageChange = (patch) => {
    // The cover put away: what was said about reading its image goes too (enableCoverAndImages).
    if (patch.coverPage === false) {
      this.forgetImage(COVER_ID)
    }
    this.change(updatePageSetup(this.getLatestReport(), patch))
  }

  onFilterLocksChange = (locks) => {
    this.change(setSessionFilterLocks(this.getLatestReport(), locks))
    this.setState({ lockChangedAt: Date.now() })
  }

  // Whether a question was answered before the report's filter lock last changed (here, or by the host), so with the
  // lock it had then.
  answeredBeforeLockChange = (report) => {
    const changedAt = Math.max(this.state.lockChangedAt ?? -Infinity, this.props.lockChangedAt ?? -Infinity)
    return (
      Number.isFinite(changedAt) &&
      report.blocks.some(
        (block) => canRerun(block) && isCapture(block.capture) && !(Date.parse(block.capture.capturedAt) >= changedAt),
      )
    )
  }

  // How many answers added from the Query view were asked with another filter lock than the report's, which Rerun
  // all would ask them with (RW-409).
  answersForOtherLock = (report) =>
    report.blocks.filter((block) => canRerun(block) && otherLockOf(block, report.sessionFilterLocks)).length

  onBlockChange = (id, patch) => this.change(updateBlock(this.getLatestReport(), id, patch))

  onStyleChange = (id, patch) => this.change(updateBlockStyle(this.getLatestReport(), id, patch))

  onStyleReset = (id) => this.change(resetBlockStyle(this.getLatestReport(), id))

  onSourceChange = (id, source) => this.change(setDataSource(this.getLatestReport(), id, source))

  onText = (id, text) => this.change(updateBlock(this.getLatestReport(), id, { text }))

  // A chart's axes or aggregation, changed with its own selectors in the editor (ReportChart).
  onChartChange = (id, patch) => this.change(updateBlock(this.getLatestReport(), id, patch))

  onAsk = (id, query) => this.onSourceChange(id, { type: 'query', query })

  onBlockAction = (id, action) => {
    const report = this.getLatestReport()
    if (action === 'up' || action === 'down') {
      this.change(moveBlock(report, id, action === 'up' ? -1 : 1))
    } else if (action === 'duplicate') {
      const { report: next, id: copyId } = duplicateBlock(report, id)
      this.change(next)
      if (copyId) {
        this.setState({ selectedId: copyId })
      }
    } else if (action === 'remove') {
      const index = report.blocks.findIndex((block) => block.id === id)
      if (index < 0) {
        return
      }
      this.change(removeBlock(report, id))
      this.offerUndoRemove(report.blocks[index], index)
      // An Image block's image being read, or what was said about one that wasn't kept, goes with it.
      this.forgetImage(id)
      if (this.state.selectedId === id) {
        this.setState({ selectedId: null })
      }
    }
  }

  // A deleted block can be put back for a while, from the bar under the toolbar; deleting another takes its place.
  offerUndoRemove = (block, index) => {
    clearTimeout(this.removedTimer)
    this.setState({ removed: { block, index } })
    this.removedTimer = setTimeout(() => {
      if (this.mounted) {
        this.setState({ removed: null })
      }
    }, UNDO_REMOVE_MS)
  }

  undoRemove = () => {
    const { removed } = this.state
    clearTimeout(this.removedTimer)
    if (!removed) {
      return
    }
    const report = this.getLatestReport()
    if (report.blocks.some((block) => block.id === removed.block.id)) {
      this.setState({ removed: null })
      return
    }
    this.change(insertBlockAt(report, removed.block, removed.index))
    this.setState({ removed: null, selectedId: removed.block.id }, () => this.scrollToBlock(removed.block.id))
  }

  onSelect = (id) => this.setState({ selectedId: id })

  // The focus left the formatting bar for somewhere other than a text editor: there's no text to format.
  onFormattingBarLeave = () => this.setState({ richEditor: null, richBlockId: null })

  onCanvasMouseDown = (e) => {
    if (!e.target.closest?.(`.${RB}-block, [data-cover-sheet]`)) {
      this.setState({ selectedId: null })
    }
  }

  onKeyDown = (e) => {
    if (e.key !== 'Escape') {
      return
    }
    if (this.state.details) {
      this.closeDetails()
    } else if (
      this.state.selectedId &&
      !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) &&
      !e.target.isContentEditable
    ) {
      this.setState({ selectedId: null })
    }
  }

  // The properties panel's width follows a drag (or the keys) on its edge, and is remembered once it's let go.
  onPanelResize = (panelWidth) => this.setState({ panelWidth })

  onPanelResizeEnd = (panelWidth) => storePanelWidth(panelWidth)

  onTogglePanel = () => {
    const panelOpen = !this.state.panelOpen
    this.setState({ panelOpen })
    storePanelOpen(panelOpen)
  }

  // The panel with nothing selected, as a click off the blocks gives, shown if it was hidden: scrolled to its top
  // (Report options › Page setup), or to one of its settings (`setting`: 'lock' or 'frontMatter', from the page's
  // header and the note over it), whose first control takes the focus. With `open`, it's clicked too: the household
  // in the page's header opens its picker, so the click does something to see.
  showPageSetting = (setting, { open = false } = {}) => {
    if (!this.state.panelOpen) {
      storePanelOpen(true)
    }
    this.setState({ selectedId: null, details: null, panelOpen: true }, () => {
      const panel = this.rootRef.current?.querySelector(`#${this.panelId}`)
      const label = setting ? panel?.querySelector(`[data-page-setting="${setting}"]`) : null
      if (!label) {
        if (panel) {
          panel.scrollTop = 0
        }
        return
      }
      label.scrollIntoView?.({ block: 'start' })
      for (let next = label.nextElementSibling; next; next = next.nextElementSibling) {
        const control = next.matches(FOCUSABLE_SETTING) ? next : next.querySelector(FOCUSABLE_SETTING)
        if (control) {
          control.focus()
          if (open) {
            control.click()
          }
          return
        }
      }
    })
  }

  onPageSetup = () => this.showPageSetting(null)

  onLockSetting = () => this.showPageSetting('lock', { open: true })

  onFrontMatterSettings = () => this.showPageSetting('frontMatter')

  // ---------------------------------------------------------------- the organisation's branding

  // From AutoQL, where enableBranding asks for it; until it answers (or where it can't), `branding` alone.
  loadBranding = () => {
    const seq = ++this.brandingSeq
    if (!this.props.enableBranding) {
      if (this.state.orgBranding || this.state.brandingReady) {
        this.setState({ orgBranding: null, brandingReady: false })
      }
      return
    }
    fetchBranding({ authentication: this.props.authentication }).then(
      (orgBranding) => {
        if (this.mounted && seq === this.brandingSeq) {
          this.setState({ orgBranding, brandingReady: true })
        }
      },
      () => {
        if (this.mounted && seq === this.brandingSeq) {
          this.setState({ orgBranding: null, brandingReady: false })
        }
      },
    )
  }

  getBranding = memoize((host, org) => mergeBranding(host, org))

  canEditBranding = () => !!(this.props.enableBranding && this.props.canEditBranding && this.state.brandingReady)

  openBranding = () => this.setState({ brandingOpen: true, details: null })

  // Focus goes back to the menu's button, where the dialog was opened from.
  closeBranding = () => this.setState({ brandingOpen: false }, () => this.optionsRef.current?.focusButton?.())

  // Saves it for the organisation; the dialog says so if this rejects.
  saveBranding = async (branding) => {
    const saved = await saveOrgBranding({ authentication: this.props.authentication, branding })
    if (this.mounted) {
      this.setState({ orgBranding: saved, brandingReady: true })
    }
  }

  // ---------------------------------------------------------------- the cover and images (enableCoverAndImages, RW-391)

  // Images are chosen, dropped and pasted, and the cover's edited on its page, where the host turns it on. A report that
  // has them shows and prints them either way.
  canEditImages = () => !!this.props.enableCoverAndImages && !this.props.readOnly && !this.isLocked()

  // The cover is the editor's first page while the report has one.
  showsCoverSheet = (report) => !!this.props.enableCoverAndImages && !!report.page.coverPage

  onCoverPart = (part, value) => {
    // Its image changed (taken off, say): an image still being read for it, or what was said about one, goes.
    if (part === 'image') {
      this.forgetImage(COVER_ID)
    }
    this.change(setCoverPart(this.getLatestReport(), part, value))
  }

  onCaptionChange = (id, caption) => this.change(updateBlock(this.getLatestReport(), id, { caption }))

  // An image being read for `key` is dropped when it comes, and what was said about one is cleared.
  forgetImage = (key) => {
    delete this.imageSeqs[key]
    this.setImageWork(key, null)
  }

  setImageWork = (key, work) =>
    this.setState((state) => {
      if (!work && !state.imageWork[key]) {
        return null
      }
      const imageWork = { ...state.imageWork }
      if (work) {
        imageWork[key] = work
      } else {
        delete imageWork[key]
      }
      return { imageWork }
    })

  // An image chosen, dropped or pasted, read (run/imageFile.js) for `key`: an Image block's id, or COVER_ID for the
  // cover's hero image. How that's going shows where it's going (state.imageWork). It's kept if its Image block is still
  // there, and only where the report can still be saved with it; a newer image for the same place takes over. With
  // `madeForIt`, the Image block was made for this image (takeImage): if the image isn't kept, the block goes again,
  // and why is said over the report.
  readImage = (key, file, { madeForIt = false } = {}) => {
    if (!this.canEditImages() || !file) {
      return
    }
    this.imageSeq += 1
    const seq = this.imageSeq
    this.imageSeqs[key] = seq
    this.setImageWork(key, { reading: true })
    const current = () => this.mounted && this.imageSeqs[key] === seq
    const notKept = (why) => {
      const report = this.getLatestReport()
      const made = madeForIt && report.blocks.find((block) => block.id === key && block.type === 'image')
      if (made && !made.image) {
        this.setImageWork(key, null)
        this.change(removeBlock(report, key))
        this.setState((state) => ({
          notice: STRINGS.image.notAdded(why),
          selectedId: state.selectedId === key ? null : state.selectedId,
        }))
        return
      }
      this.setImageWork(key, { error: why })
    }
    readImageFile(file).then(
      (image) => {
        if (!current()) {
          return
        }
        delete this.imageSeqs[key]
        const report = this.getLatestReport()
        let next = null
        if (key === COVER_ID) {
          next = setCoverPart(report, 'image', image)
        } else if (report.blocks.some((block) => block.id === key && block.type === 'image')) {
          next = updateBlock(report, key, { image })
        }
        if (next && !fitsInReport(next)) {
          notKept(STRINGS.image.errors['report-full'])
          return
        }
        this.setImageWork(key, null)
        if (next) {
          this.change(next)
        }
      },
      (error) => {
        if (!current()) {
          return
        }
        delete this.imageSeqs[key]
        notKept(STRINGS.image.errors[error?.reason] || STRINGS.image.errors.unreadable)
      },
    )
  }

  onImageFile = (id, file) => this.readImage(id, file)

  onCoverImageFile = (file) => this.readImage(COVER_ID, file)

  // An image pasted or dropped on the report, not onto a place for one: the selected Image block's, the cover's while
  // it's selected, or else a new Image block's, after the selected block (or at the end). A file that can't be an image
  // here makes no block: why is said over the report.
  takeImage = (file) => {
    const report = this.getLatestReport()
    const { selectedId } = this.state
    if (selectedId === COVER_ID && this.showsCoverSheet(report)) {
      this.readImage(COVER_ID, file)
      return
    }
    const selected = report.blocks.find((block) => block.id === selectedId)
    if (selected?.type === 'image') {
      this.readImage(selected.id, file)
      return
    }
    const problem = imageFileProblem(file)
    if (problem) {
      this.setState({ notice: STRINGS.image.notAdded(STRINGS.image.errors[problem]) })
      return
    }
    const block = createBlock('image')
    this.change(insertBlock(report, block, selected?.id))
    this.setState({ selectedId: block.id, details: null, notice: null }, () => this.scrollToBlock(block.id))
    this.readImage(block.id, file, { madeForIt: true })
  }

  // Whether the editor is what's shown, where an image can go.
  isEditing = () => this.canEditImages() && !this.state.previewOpen

  // An image pasted anywhere but into words goes into the report (takeImage).
  onPaste = (e) => {
    if (!this.isEditing()) {
      return
    }
    const target = e.target
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.isContentEditable) {
      return
    }
    const file = imageFileOf(e.clipboardData)
    if (file) {
      e.preventDefault()
      this.takeImage(file)
    }
  }

  // A file dragged over the builder is caught where an image can't go too, so dropping it doesn't open it in the
  // browser in the page's place.
  onDragOver = (e) => {
    if (this.canEditImages() && carriesFiles(e.dataTransfer)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = this.isEditing() ? 'copy' : 'none'
    }
  }

  // An image dropped anywhere but onto a place for one goes into the report (takeImage).
  onDrop = (e) => {
    if (!this.canEditImages() || !carriesFiles(e.dataTransfer)) {
      return
    }
    e.preventDefault()
    const file = imageFileOf(e.dataTransfer)
    if (file && this.isEditing()) {
      this.takeImage(file)
    }
  }

  onZoomChange = (zoom) => {
    this.setState({ zoom })
    storeZoom(zoom)
  }

  onFit = (fitScale) => {
    this.setState((state) => (state.fitScale === fitScale ? null : { fitScale }))
  }

  onEditorPages = (pages) => {
    const editorPages = { startPages: getStartPages(pages), count: pages.length }
    this.setState((state) => (deepEqual(state.editorPages, editorPages) ? null : { editorPages }))
  }

  onPanelResizeReset = () => {
    this.setState({ panelWidth: null })
    storePanelWidth(null)
  }

  scrollToBlock = (id) => {
    setTimeout(() => {
      const el = this.rootRef.current?.querySelector(`[data-block-id="${id}"]`)
      el?.scrollIntoView?.({ block: 'nearest' })
    }, 0)
  }

  // ---------------------------------------------------------------- filling data blocks

  setPending = (id, entry) =>
    this.setState((state) => {
      const pending = { ...state.pending }
      if (entry) {
        pending[id] = entry
      } else {
        delete pending[id]
      }
      return { pending }
    })

  // "Pick dashboard tiles…" on an empty Data block: the host shows its picker (pickDashboardTiles), and the
  // blocks it resolves with take the empty block's place, in order. Nothing changes if it resolves with none,
  // if the block is gone or has been filled by then, or if the builder has gone away.
  onPickTiles = (id) => {
    const pick = this.props.pickDashboardTiles
    if (typeof pick !== 'function' || this.pendingSeqs[id]) {
      return
    }
    this.pendingSeq += 1
    const seq = this.pendingSeq
    this.pendingSeqs[id] = seq
    this.setPending(id, { kind: 'tiles', seq })
    const settle = () => {
      if (!this.mounted || this.pendingSeqs[id] !== seq) {
        return false
      }
      delete this.pendingSeqs[id]
      this.setPending(id, null)
      return true
    }

    let picking
    try {
      picking = pick() // at once, so the host's picker opens on this click
    } catch (error) {
      picking = Promise.reject(error)
    }

    Promise.resolve(picking)
      .then((picked) => {
        if (!settle()) {
          return
        }
        const report = this.getLatestReport()
        const target = report.blocks.find((block) => block.id === id)
        if (!target || target.type !== 'data' || target.source || target.capture) {
          return
        }
        const taken = new Set(report.blocks.map((block) => block.id))
        const blocks = (Array.isArray(picked) ? picked : [])
          .map(normalizeBlock)
          .filter(Boolean)
          .map((block) => {
            const unique = taken.has(block.id) ? { ...block, id: uuid() } : block
            taken.add(unique.id)
            return unique
          })
        if (!blocks.length) {
          return
        }
        this.change(replaceBlock(report, id, blocks))
        this.setState({ selectedId: blocks[0].id }, () => this.scrollToBlock(blocks[0].id))
      })
      .catch((error) => {
        if (settle()) {
          this.props.onErrorCallback(error)
        }
      })
  }

  // A question asked on a Data block: asked once, and its answer kept as the block's capture, marked askedHere (asked
  // in the builder). Asked again (Rerun, where blockView's canRerun says it can be), the answer keeps the block's table
  // and chart settings, as the block has them when it comes, and the block is marked askedHere too: its answer was
  // asked here now. A failed question stays with the block, with why, to be fixed and asked again. The answer is
  // dropped if the block is gone or filled by then, and the request stopped if the builder goes away. Resolves with
  // true once the answer is kept, false when the question didn't answer, and null when it wasn't asked (one is on its
  // way already), was stopped, or its answer was dropped. A rerun resolves with NOTHING_TO_RERUN when, by the time its
  // answer comes, its block is gone, or no longer asks that question or can't be rerun.
  //
  // It's asked with the report's filter lock (model/filterLocks.js), and its answer dropped if the lock has changed
  // by the time it comes back: it would be for the old one.
  askQuestion = (id, query, { rerun = false, capturedAt } = {}) => {
    if (this.pendingSeqs[id]) {
      return Promise.resolve(null)
    }
    this.pendingSeq += 1
    const seq = this.pendingSeq
    this.pendingSeqs[id] = seq
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    this.pendingAborts[id] = controller
    this.setPending(id, { kind: 'question', seq, query, rerun })
    const askedOn = this.getLatestReport()
    const lock = filterLocksKey(askedOn.sessionFilterLocks)
    const settingsOf = () => {
      const block = this.getLatestReport().blocks.find((b) => b.id === id)
      return block ? { kept: block.capture, displayType: block.displayType } : null
    }

    return captureQuestion({
      query,
      authentication: this.props.authentication,
      autoQLConfig: this.props.autoQLConfig,
      filters: askedOn.sessionFilterLocks,
      signal: controller?.signal,
      ...(rerun ? { rerun: { ...settingsOf(), current: settingsOf } } : {}),
      ...(capturedAt ? { capturedAt } : {}),
    }).then((result) => {
      if (!this.mounted || this.pendingSeqs[id] !== seq) {
        return null
      }
      delete this.pendingSeqs[id]
      delete this.pendingAborts[id]
      if (!result.ok) {
        const why = STRINGS.data.askFailed[result.reason] || STRINGS.data.askFailed.error
        const error = result.error?.message ? `${why} ${result.error.message}` : why
        this.setPending(id, result.reason === 'cancelled' ? null : { kind: 'question', seq, query, rerun, error })
        return result.reason === 'cancelled' ? null : false
      }
      this.setPending(id, null)
      const report = this.getLatestReport()
      const target = report.blocks.find((block) => block.id === id)
      // A rerun only while the block still asks this question and can be rerun.
      if (rerun && !(canRerun(target) && target.source.query === query)) {
        return NOTHING_TO_RERUN
      }
      if (!target || target.type !== 'data' || filterLocksKey(report.sessionFilterLocks) !== lock) {
        return null
      }
      if (rerun) {
        this.change(updateBlock(report, id, { capture: result.capture, askedHere: true }))
        return true
      }
      if (target.source || target.capture) {
        return null
      }
      this.change(
        replaceDataSource(report, id, {
          source: { type: 'query', query },
          capture: result.capture,
          rows: result.rows,
          askedHere: true,
        }),
      )
      return true
    })
  }

  onAskCapture = (id, query) => this.askQuestion(id, query)

  onRerun = (id) => {
    const block = this.getLatestReport().blocks.find((b) => b.id === id)
    if (canRerun(block)) {
      this.askQuestion(id, block.source.query, { rerun: true })
    }
  }

  // Rerun all (Report options, and the line over the report while questions have no answer): every question asked in
  // the report, asked again a few at a time, each answer kept the way its block is set up, as Rerun on one does, and
  // all as of when it started. How it's going is `state.rerunAll`: { total, done, failed, running }, kept once it's
  // done only while some didn't answer. Stop leaves the questions not yet asked as they are, and stops those on their
  // way.
  canRerunAll = () => !this.props.enableRunReport && !!this.props.enableDataBlocks && !this.props.readOnly

  rerunAll = () => {
    if (!this.canRerunAll() || this.state.rerunAll?.running) {
      return
    }
    const ids = this.getLatestReport()
      .blocks.filter(canRerun)
      .map((block) => block.id)
    if (!ids.length) {
      return
    }
    // Every answer is as of when Rerun all started, so the report reads as of one time.
    const job = { next: 0, asking: new Set(), capturedAt: new Date().toISOString() }
    this.rerunAllJob = job
    this.setState({ rerunAll: { total: ids.length, done: 0, failed: 0, running: true } })

    const askNext = () => {
      if (!this.mounted || this.rerunAllJob !== job || job.next >= ids.length) {
        return
      }
      const id = ids[job.next]
      job.next += 1
      const block = this.getLatestReport().blocks.find((b) => b.id === id)
      let asking
      if (!canRerun(block)) {
        // Taken out, or asking something else, since: there's nothing of it to rerun.
        asking = Promise.resolve(NOTHING_TO_RERUN)
      } else if (this.pendingSeqs[id]) {
        // Being rerun on its own already: that Rerun is left to answer (and Stop leaves it be), so this one doesn't
        // count it as rerun.
        asking = Promise.resolve(null)
      } else {
        job.asking.add(id)
        asking = this.askQuestion(id, block.source.query, { rerun: true, capturedAt: job.capturedAt })
      }
      asking.then((answered) => {
        job.asking.delete(id)
        if (!this.mounted || this.rerunAllJob !== job) {
          return
        }
        this.setState(({ rerunAll }) => {
          const done = rerunAll.done + 1
          // Not answered, or its answer dropped (the lock changed meanwhile): it wasn't rerun.
          const failed = rerunAll.failed + (answered === false || answered === null ? 1 : 0)
          if (done < rerunAll.total) {
            return { rerunAll: { ...rerunAll, done, failed } }
          }
          return { rerunAll: failed ? { ...rerunAll, done, failed, running: false } : null }
        })
        askNext()
      })
    }
    for (let i = 0; i < Math.min(RERUN_ALL_CONCURRENCY, ids.length); i += 1) {
      askNext()
    }
  }

  stopRerunAll = () => {
    const job = this.rerunAllJob
    this.rerunAllJob = null
    job?.asking.forEach((id) => this.pendingAborts[id]?.abort())
    this.setState({ rerunAll: null })
  }

  dismissRerunAll = () => this.setState({ rerunAll: null })

  // Writes (or rewrites) an Analysis block's wording with Auto Analyze, from the result it's about as that
  // result shows now — one credit per call. The wording is dropped if the block is gone by then, and a failure
  // is kept on the block, with why.
  onAnalyze = (id) => {
    if (!this.props.enableAnalysis || this.pendingSeqs[id]) {
      return
    }
    const report = this.getLatestReport()
    const block = report.blocks.find((b) => b.id === id && b.type === 'analysis')
    const target = block?.target && report.blocks.find((b) => b.id === block.target && b.type === 'data')
    const input = target ? getAnalysisInput({ target, targetView: this.derive().views[target.id] }) : null
    if (!input) {
      return
    }

    this.pendingSeq += 1
    const seq = this.pendingSeq
    this.pendingSeqs[id] = seq
    this.setPending(id, { kind: 'analysis', seq })
    const focus = (block.focus || '').trim()

    runAnalysis({ input, focus, authentication: this.props.authentication }).then((result) => {
      if (!this.mounted || this.pendingSeqs[id] !== seq) {
        return
      }
      delete this.pendingSeqs[id]
      if (!result.ok) {
        this.setPending(id, { kind: 'analysis', seq, error: result.message })
        return
      }
      this.setPending(id, null)
      const latest = this.getLatestReport()
      if (!latest.blocks.some((b) => b.id === id && b.type === 'analysis')) {
        return
      }
      this.change(
        updateBlock(latest, id, {
          text: toAnalysisMarkdown(result.text),
          writtenAt: new Date().toISOString(),
          targetAsOf: input.asOf,
          targetTitle: input.title,
          focusUsed: getAnalysisObjectiveUsed(focus) || '',
          rowsAnalyzed: input.rows.length,
        }),
      )
    })
  }

  // The ✦ on a Data block's toolbar: an Analysis block about it, put right after it and written at once.
  onAnalyzeResult = (dataId) => {
    if (!this.props.enableAnalysis) {
      return
    }
    const report = this.getLatestReport()
    const target = report.blocks.find((b) => b.id === dataId && b.type === 'data')
    if (getAnalysisBlocker({ target, targetView: this.derive().views[dataId] })) {
      return
    }
    const block = createBlock('analysis', { target: dataId })
    this.change(insertBlock(report, block, dataId))
    this.setState({ selectedId: block.id }, () => this.scrollToBlock(block.id))
    this.onAnalyze(block.id)
  }

  // ---------------------------------------------------------------- details layer

  openDetails = (type, button) => {
    if (this.state.details?.type === type) {
      this.closeDetails()
      return
    }
    let position
    const body = this.bodyRef.current
    if (body && button) {
      const bodyRect = body.getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      let top = rect.top - bodyRect.top - 6
      const limit = bodyRect.height - 460
      if (limit > 8 && top > limit) {
        top = limit
      }
      if (!(top > 8)) {
        top = 8
      }
      position = { top, left: rect.right - bodyRect.left + 10 }
    }
    this.setState({ details: { type, draft: defaultDraft(type), position } })
  }

  closeDetails = () => this.setState({ details: null })

  onDraftChange = (draft) => this.setState((state) => (state.details ? { details: { ...state.details, draft } } : null))

  insertFromDetails = () => {
    const { details, selectedId } = this.state
    if (!details) {
      return
    }
    const report = this.getLatestReport()
    const anchor = report.blocks.some((b) => b.id === selectedId) ? selectedId : undefined
    const draft =
      details.type === 'analysis' && !details.draft?.target
        ? { ...details.draft, target: this.analysisTargetFor(report, anchor) }
        : details.draft
    const block = createBlock(details.type, draft)
    if (!block) {
      return
    }
    this.change(insertBlock(report, block, anchor))
    this.setState({ details: null, selectedId: block.id }, () => this.scrollToBlock(block.id))
  }

  // What a new Analysis is about: the nearest result above where it goes that Auto Analyze can write about, or
  // the report's only one. Otherwise none, for the panel to choose.
  analysisTargetFor = (report, anchorId) => {
    const ids = new Set(
      getAnalysisTargets(report.blocks, this.derive().views)
        .filter((target) => !target.blocker)
        .map((target) => target.id),
    )
    const end = anchorId ? report.blocks.findIndex((b) => b.id === anchorId) : report.blocks.length - 1
    for (let i = end; i >= 0; i -= 1) {
      if (ids.has(report.blocks[i].id)) {
        return report.blocks[i].id
      }
    }
    return ids.size === 1 ? [...ids][0] : undefined
  }

  // ---------------------------------------------------------------- running

  cancelRequests = () => {
    if (this.cancelSource) {
      this.cancelSource.cancel(REQUEST_CANCELLED_ERROR)
      this.cancelSource = null
    }
  }

  // Runs every data block as one run with one timestamp. Resolves with the run's summary, or null if
  // it was superseded or the builder went away.
  runReport = () => {
    if (!this.props.enableRunReport) {
      return Promise.resolve(null)
    }
    this.cancelRequests()
    const { plan, requestKeys } = this.derive()
    this.runId += 1
    const runId = this.runId
    const source = axios.CancelToken.source()
    this.cancelSource = source
    const runAt = new Date().toISOString()
    const current = () => this.mounted && this.runId === runId

    this.setState({
      results: {},
      run: { id: runId, status: 'running', runAt, done: 0, total: plan.jobs.length, keys: requestKeys },
    })

    return executeReport({
      jobs: plan.jobs,
      cancelToken: source.token,
      onSettled: (blockId, result) => {
        if (!current()) {
          return
        }
        this.setState((state) => ({
          results: { ...state.results, [blockId]: result },
          run: state.run ? { ...state.run, done: state.run.done + 1 } : state.run,
        }))
      },
    })
      .then((results) => {
        if (!current()) {
          return null
        }
        if (this.cancelSource === source) {
          this.cancelSource = null
        }
        const summary = { ...summarizeRun(results, plan.skipped), runAt }
        this.setState((state) => ({
          run: { ...state.run, status: summary.status === 'cancelled' ? 'cancelled' : 'done' },
        }))
        this.props.onRunComplete(summary)
        return summary
      })
      .catch((error) => {
        if (!current()) {
          return null
        }
        this.setState((state) => ({ run: { ...state.run, status: 'done' } }))
        this.props.onErrorCallback(error)
        return null
      })
  }

  cancelRun = () => {
    if (this.state.run?.status !== 'running') {
      return
    }
    this.cancelRequests()
    this.runId += 1 // anything still in flight is ignored
    this.setState((state) => ({ run: { ...state.run, status: 'cancelled' } }))
  }

  // ---------------------------------------------------------------- preview and print

  openPrintPreview = () =>
    new Promise((resolve) => {
      if (this.state.previewOpen) {
        resolve()
        return
      }
      this.setState({ previewOpen: true, details: null, layoutInfo: null, notice: null }, resolve)
    })

  closePrintPreview = () =>
    new Promise((resolve) => {
      this.printJob?.remove()
      this.setState({ previewOpen: false, layoutInfo: null, notice: null }, resolve)
    })

  onLayout = (layoutInfo) => this.setState({ layoutInfo })

  // Opens the preview if it isn't open, waits for its pages and charts, then prints them. Resolves true
  // once the browser's print dialog has been asked for.
  print = async () => {
    if (this.printInFlight) {
      return false
    }
    this.printInFlight = true
    this.setState({ printing: true, notice: null })
    try {
      await this.openPrintPreview()
      const preview = this.previewRef.current
      if (!preview) {
        return false
      }
      await preview.whenReady()
      const charts = await waitForCharts(preview.getPagesElement(), { timeout: DEFAULT_CHART_TIMEOUT })
      if (!this.mounted || !this.state.previewOpen || this.previewRef.current !== preview) {
        return false
      }
      if (charts.timedOut) {
        this.setState({ notice: STRINGS.preview.chartsTimedOut(charts.pending) })
      }
      const report = this.getReport()
      this.printJob?.remove()
      this.printJob = printFrame({
        pages: preview.getPageElements(),
        title: report.title || STRINGS.untitled,
        orientation: report.page.orientation,
      })
      return await this.printJob.printed
    } catch (error) {
      this.props.onErrorCallback(error)
      return false
    } finally {
      this.printInFlight = false
      if (this.mounted) {
        this.setState({ printing: false })
      }
    }
  }

  // ---------------------------------------------------------------- render

  runLabelFor = ({ report, isStale }) =>
    getRunLabel({
      run: this.state.run,
      dataBlockCount: report.blocks.filter((block) => block.type === 'data' && block.source).length,
      isStale,
    })

  getPreviewMeta = (report) => {
    const { layoutInfo } = this.state
    const orientation = ORIENTATION_OPTIONS.find(([value]) => value === report.page.orientation)
    const parts = [STRINGS.preview.letter, (orientation || ORIENTATION_OPTIONS[0])[1]]
    if (layoutInfo) {
      parts.push(STRINGS.preview.pages(layoutInfo.pageCount))
    }
    return parts.join(' · ')
  }

  renderEditor = ({ report, views, geometry, branding }) => {
    const { selectedId, details, run, pending, panelWidth } = this.state
    const canRun = this.props.enableRunReport
    // Data blocks made here keep what they're given. Running keeps its own Data block, which fetches.
    const canCapture = !canRun && !!this.props.enableDataBlocks
    const onPickTiles = canCapture && typeof this.props.pickDashboardTiles === 'function' ? this.onPickTiles : undefined
    // How the palette and details layer describe a Data block made here: with the host's tile picker or not.
    const fill = onPickTiles ? 'tiles' : 'ask'
    const canAnalyze = !!this.props.enableAnalysis
    const images = !!this.props.enableCoverAndImages
    const selected = report.blocks.find((block) => block.id === selectedId) || null
    const runAt = run && run.status !== 'running' ? run.runAt : null
    const { editorPages, imageWork } = this.state
    // The cover, as the editor's first page (enableCoverAndImages): selected, its settings are in the panel.
    const coverShown = this.showsCoverSheet(report)
    const coverSelected = coverShown && selectedId === COVER_ID
    const defaults = coverDefaults(report, this.props.userName)
    // What prints before the content pages, for the editor's page numbers (as the preview counts them).
    const frontPages =
      (report.page.coverPage ? 1 : 0) +
      (report.page.tableOfContents && report.blocks.some((block) => block.type === 'heading' && isPrintable(block))
        ? 1
        : 0)
    // A Data block made here is filled by running, or by a question asked (or tiles picked) here; otherwise data comes
    // with "Add to Report…". An analysis needs Auto Analyze (enableAnalysis), and an image enableCoverAndImages.
    const offered = { data: canRun || canCapture, analysis: canAnalyze, image: images }
    return (
      <>
        <Palette
          openType={details?.type}
          onOpen={this.openDetails}
          onGetStarted={this.props.onGetStarted}
          types={BLOCK_TYPES.filter((type) => offered[type] ?? true)}
          note={
            canRun
              ? STRINGS.paletteNote
              : canCapture
              ? STRINGS.paletteNoteDataBlocks[fill]
              : STRINGS.paletteNoteCaptures
          }
        />
        <main className={`${RB}-canvas`} onMouseDown={this.onCanvasMouseDown}>
          {/* Outside the zoom, so it measures true sizes. */}
          <EditorPagination
            report={report}
            views={views}
            branding={branding}
            dataFormatting={this.props.dataFormatting}
            authentication={this.props.authentication}
            autoQLConfig={this.props.autoQLConfig}
            canRun={canRun}
            canCapture={canCapture}
            onPages={this.onEditorPages}
            enableApproval={!!this.props.enableApproval}
          />
          <ZoomFrame zoom={this.state.zoom} onFit={this.onFit}>
            {coverShown ? (
              <CoverSheet
                report={report}
                geometry={geometry}
                branding={branding}
                selected={coverSelected}
                onSelect={this.onSelect}
                enableApproval={!!this.props.enableApproval}
                generated={formatPrintedDate(new Date().toISOString())}
                dataAsOf={runAt ? formatPrintedDate(runAt, { time: true }) : ''}
                hasData={canRun && hasDataBlocks(report)}
                defaults={defaults}
                template={!!this.props.isTemplate}
                edit={{
                  onTitleChange: this.onTitleChange,
                  onPartChange: this.onCoverPart,
                  onImageFile: this.onCoverImageFile,
                  imageWork: imageWork[COVER_ID],
                  richEditor: this.state.richEditor,
                  richBlockId: this.state.richBlockId,
                  onFormattingLeave: this.onFormattingBarLeave,
                }}
              />
            ) : null}
            <Sheet
              report={report}
              views={views}
              selectedId={selected?.id}
              geometry={geometry}
              branding={branding}
              footerLeft={footerText({
                dataAsOf: runAt ? formatPrintedDate(runAt, { time: true }) : null,
                hasData: canRun && hasDataBlocks(report),
              })}
              onSelect={this.onSelect}
              onAction={this.onBlockAction}
              onText={this.onText}
              onAsk={canCapture ? this.onAskCapture : this.onAsk}
              dataFormatting={this.props.dataFormatting}
              authentication={this.props.authentication}
              autoQLConfig={this.props.autoQLConfig}
              canRun={canRun}
              canCapture={canCapture}
              onPickTiles={onPickTiles}
              onAnalyzeResult={canAnalyze ? this.onAnalyzeResult : undefined}
              onChartChange={this.onChartChange}
              pending={pending}
              richEditor={this.state.richEditor}
              richBlockId={this.state.richBlockId}
              onFormattingLeave={this.onFormattingBarLeave}
              startPages={editorPages?.startPages}
              pageCount={editorPages?.count}
              frontPages={frontPages}
              onTitleChange={this.onTitleChange}
              onLockClick={this.props.enableFilterLocks ? this.onLockSetting : undefined}
              lockLabel={this.props.filterLockLabels?.title}
              onPreview={this.openPrintPreview}
              onFrontMatterSettings={this.onFrontMatterSettings}
              onCaptionChange={images ? this.onCaptionChange : undefined}
              onImageFile={images ? this.onImageFile : undefined}
              imageWork={imageWork}
              coverShown={coverShown}
            />
          </ZoomFrame>
        </main>
        {this.state.panelOpen ? (
          <>
            <PanelResizer
              width={panelWidth}
              controls={this.panelId}
              onResize={this.onPanelResize}
              onResizeEnd={this.onPanelResizeEnd}
              onReset={this.onPanelResizeReset}
            />
            <PropertiesPanel
              id={this.panelId}
              width={panelWidth}
              report={report}
              branding={branding}
              block={selected}
              view={selected ? views[selected.id] : null}
              dashboards={this.props.dashboards}
              onPageChange={this.onPageChange}
              enableFilterLocks={this.props.enableFilterLocks}
              onFilterLocksChange={this.onFilterLocksChange}
              loadFilterLockSuggestions={this.props.loadFilterLockSuggestions}
              filterLockLabels={this.props.filterLockLabels}
              authentication={this.props.authentication}
              onBlockChange={this.onBlockChange}
              onStyleChange={this.onStyleChange}
              onStyleReset={this.onStyleReset}
              onSourceChange={this.onSourceChange}
              canRun={canRun}
              canCapture={canCapture}
              onPickTiles={onPickTiles}
              onAskCapture={canCapture ? this.onAskCapture : undefined}
              onRerun={canCapture ? this.onRerun : undefined}
              targets={selected?.type === 'analysis' ? getAnalysisTargets(report.blocks, views) : undefined}
              onAnalyze={canAnalyze ? this.onAnalyze : undefined}
              pending={selected ? pending[selected.id] : undefined}
              onImageFile={images ? this.onImageFile : undefined}
              imageWork={selected ? imageWork[selected.id] : undefined}
              coverSelected={coverSelected}
              coverDefaults={defaults}
              isTemplate={!!this.props.isTemplate}
              coverImageWork={imageWork[COVER_ID]}
              onCoverImageFile={this.onCoverImageFile}
              onCoverPart={this.onCoverPart}
            />
          </>
        ) : null}
        {details ? (
          <BlockDetails
            type={details.type}
            draft={details.draft}
            position={details.position}
            copy={details.type === 'data' && canCapture ? STRINGS.dataDetails[fill] : undefined}
            onDraftChange={this.onDraftChange}
            onInsert={this.insertFromDetails}
            onClose={this.closeDetails}
          />
        ) : null}
      </>
    )
  }

  // Why the line over the report offers Rerun all, if it does: questions answered before the report's filter lock
  // changed, answers added from the Query view with another lock than the report's, or questions with no answer yet.
  // Rerun all asks every question with the lock the report has now.
  rerunAllPrompt = (report) => {
    const R = STRINGS.rerunAll
    const lock = summarizeFilterLocks(report.sessionFilterLocks)
    if (this.answeredBeforeLockChange(report)) {
      return lock ? R.lockChanged(lock) : R.lockRemoved
    }
    const otherLock = this.answersForOtherLock(report)
    if (otherLock) {
      return lock ? R.otherLock(otherLock, lock) : R.lockOnAnswers(otherLock)
    }
    const unanswered = report.blocks.filter((block) => canRerun(block) && !isCapture(block.capture)).length
    return unanswered ? R.unanswered(unanswered) : null
  }

  // The line over the report for Rerun all: how it's going, how many didn't answer, or why to rerun them.
  renderRerunAll = (report) => {
    if (!this.canRerunAll()) {
      return null
    }
    const R = STRINGS.rerunAll
    const { rerunAll } = this.state
    let text
    let action
    if (rerunAll?.running) {
      text = R.running(rerunAll.done, rerunAll.total)
      action = { label: R.stop, onClick: this.stopRerunAll, test: 'report-builder-rerun-all-stop' }
    } else if (rerunAll?.failed) {
      text = R.failed(rerunAll.failed, rerunAll.total)
      action = { label: R.dismiss, onClick: this.dismissRerunAll, test: 'report-builder-rerun-all-dismiss' }
    } else {
      text = this.rerunAllPrompt(report)
      if (!text) {
        return null
      }
      action = { label: R.action, onClick: this.rerunAll, test: 'report-builder-rerun-all-start' }
    }
    return (
      <div className={`${RB}-notice`} data-tone='info' role='status' data-test='report-builder-rerun-all'>
        <span>{text}</span>
        <button type='button' className={`${RB}-notice-action`} data-test={action.test} onClick={action.onClick}>
          {action.label}
        </button>
      </div>
    )
  }

  render() {
    const { report, plan, requestKeys, views } = this.derive()
    const branding = this.getBranding(this.props.branding, this.state.orgBranding)
    const geometry = getPageGeometry(report.page, { approval: !!this.props.enableApproval })
    const { readOnly } = this.props
    const { run, printing, notice, layoutInfo } = this.state
    const approval = this.approvalOf()
    const locked = this.isLocked()
    // Read-only or approved, the report shows as it prints: the preview, already free of anything that edits.
    const previewOpen = this.state.previewOpen || readOnly || locked
    const isStale = this.isStale(requestKeys)
    const running = run?.status === 'running'
    const hasRunnable = plan.jobs.length > 0

    return (
      <ErrorBoundary>
        <RichTextContext.Provider value={this.richText}>
          <div
            ref={this.rootRef}
            className={`${RB}${this.props.className ? ` ${this.props.className}` : ''}`}
            data-mode={previewOpen ? 'preview' : 'edit'}
            onKeyDown={this.onKeyDown}
            onPaste={this.onPaste}
            onDragOver={this.onDragOver}
            onDrop={this.onDrop}
            data-test='report-builder'
          >
            {this.props.fontStylesheetUrl ? <link rel='stylesheet' href={this.props.fontStylesheetUrl} /> : null}
            <BrandFonts branding={branding} />
            <Toolbar
              title={report.title}
              onTitleChange={this.onTitleChange}
              runLabel={this.runLabelFor({ report, isStale })}
              running={running}
              highlightRun={hasRunnable && !running && (!run || isStale || run.status === 'cancelled')}
              hasRun={!!run && !running}
              canRun={hasRunnable}
              onRun={this.runReport}
              onCancelRun={this.cancelRun}
              showRun={this.props.enableRunReport && !readOnly}
              previewOpen={previewOpen}
              readOnly={readOnly}
              previewMeta={previewOpen ? this.getPreviewMeta(report) : null}
              onOpenPreview={this.openPrintPreview}
              onClosePreview={this.closePrintPreview}
              printing={printing}
              onPrint={this.print}
              status={this.props.toolbarStatus}
              zoom={this.state.zoom}
              fitScale={this.state.fitScale}
              onZoomChange={this.onZoomChange}
              panelOpen={this.state.panelOpen}
              panelId={this.panelId}
              onTogglePanel={this.onTogglePanel}
              optionsRef={this.optionsRef}
              onPageSetup={this.onPageSetup}
              onBranding={this.canEditBranding() ? this.openBranding : undefined}
              onSaveAsTemplate={this.props.onSaveAsTemplate}
              onRerunAll={
                this.canRerunAll() && !this.state.rerunAll?.running && report.blocks.some(canRerun)
                  ? this.rerunAll
                  : undefined
              }
              approvalStatus={this.renderApprovalStatus(approval)}
              onApprove={this.canApprove() ? this.openApprove : undefined}
              approveBlocked={this.canApprove() ? this.approveBlocked() : null}
              locked={locked}
              onEdit={this.openEdit}
            />
            {notice || (previewOpen && layoutInfo?.overflowCount) ? (
              <div className={`${RB}-notice`} role='status'>
                {notice || STRINGS.preview.overflowNotice(layoutInfo.overflowCount)}
              </div>
            ) : null}
            {previewOpen ? null : this.renderRerunAll(report)}
            {this.state.removed && !previewOpen ? (
              <div className={`${RB}-notice`} data-tone='info' role='status' data-test='report-builder-removed'>
                <span>{STRINGS.blockRemoved}</span>
                <button
                  type='button'
                  className={`${RB}-notice-action`}
                  data-test='report-builder-undo-remove'
                  onClick={this.undoRemove}
                >
                  {STRINGS.undoRemove}
                </button>
              </div>
            ) : null}
            <div className={`${RB}-body`} ref={this.bodyRef}>
              {previewOpen ? (
                <PrintPreview
                  ref={this.previewRef}
                  report={report}
                  views={views}
                  branding={branding}
                  runAt={run && run.status !== 'running' ? run.runAt : null}
                  generatedAt={new Date().toISOString()}
                  dataFormatting={this.props.dataFormatting}
                  authentication={this.props.authentication}
                  autoQLConfig={this.props.autoQLConfig}
                  onLayout={this.onLayout}
                  canRun={this.props.enableRunReport}
                  zoom={this.state.zoom}
                  onFit={this.onFit}
                  enableApproval={!!this.props.enableApproval}
                  approval={approval}
                  coverDetails={!!this.props.enableCoverAndImages}
                  userName={this.props.userName}
                  isTemplate={!!this.props.isTemplate}
                />
              ) : (
                this.renderEditor({ report, views, geometry, branding })
              )}
            </div>
            {this.state.brandingOpen && this.canEditBranding() && !readOnly && !locked ? (
              <BrandingDialog
                branding={branding}
                reportTitle={report.title}
                onSave={this.saveBranding}
                onClose={this.closeBranding}
              />
            ) : null}
            {this.renderApprovalDialog()}
          </div>
        </RichTextContext.Provider>
      </ErrorBoundary>
    )
  }
}

export const ReportBuilder = withTheme(ReportBuilderWithoutTheme)
ReportBuilder.displayName = 'ReportBuilder'
