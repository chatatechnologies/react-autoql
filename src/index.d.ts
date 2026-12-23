import * as React from 'react'
import type { Authentication, PushMessageData } from 'autoql-fe-utils'

export * from 'autoql-fe-utils'

export type BillingQuotaStatus = 'no_quota' | 'under_quota' | 'at_or_over_quota'

export type BillingCustomerKeyState = 'idle' | 'loading' | 'success' | 'missing_customer' | 'error'

export type BillingUsageState = 'idle' | 'loading' | 'success' | 'missing_customer' | 'unavailable' | 'error'

export type BillingHistoryState = 'idle' | 'loading' | 'success' | 'unavailable' | 'error'

export interface BillingCustomerScope {
  scope_type?: string
  scope_id?: string
}

export type BillingExecutionType = 'STRIPE' | 'EXPORT'

export interface BillingCustomerKeyResponse {
  billing_customer_key: string
  scope?: BillingCustomerScope | null
  billing_execution_type?: BillingExecutionType
}

export interface BillingCurrentUsage {
  integrator_id: number
  billing_customer_key: string
  billing_period: string
  usage_to_date_micros: number
  free_allowance_micros: number
  allowance_applied_to_date_micros: number
  allowance_remaining_micros: number
  estimated_billable_usage_micros: number
  active_monthly_quota_micros: number | null
  pending_monthly_quota_micros: number | null
  pending_effective_billing_period: string | null
  remaining_quota_micros: number | null
  quota_status: BillingQuotaStatus
}

export interface BillingHistoryItem {
  billing_period: string
  usage_to_date_micros: number
  quota_projection_label: 'current_quota_projection'
  current_quota_projection_monthly_micros?: number | null
  current_quota_projection_status: BillingQuotaStatus
}

export interface BillingQuotaUpdateResponse {
  integrator_id: number
  billing_customer_key: string
  currency: string
  active_monthly_quota_micros: number | null
  active_effective_billing_period: string | null
  pending_monthly_quota_micros: number | null
  pending_effective_billing_period: string | null
  current_billing_period: string
  current_period_usage_micros: number
  upsert_result: 'created' | 'updated' | 'noop'
  effective_update_mode: 'immediate' | 'scheduled' | 'none'
  updated_by?: string | null
  updated_by_type?: string | null
}

export interface UseBillingCustomerKeyArgs {
  authentication: Authentication
}

export interface UseBillingCustomerKeyResult {
  billingCustomerKey: string | null
  data: BillingCustomerKeyResponse | null
  scope: BillingCustomerScope | null
  state: BillingCustomerKeyState
}

export interface UseBillingUsageArgs {
  authentication: Authentication
  billingCustomerKey?: string | null
  refreshKey?: number
}

export interface UseBillingUsageResult {
  data: BillingCurrentUsage | null
  state: BillingUsageState
}

export interface UseBillingHistoryArgs {
  authentication: Authentication
  billingCustomerKey?: string | null
  from?: string
  to?: string
}

export interface UseBillingHistoryResult {
  items: BillingHistoryItem[]
  state: BillingHistoryState
}

export interface UseBillingQuotaUpdateArgs {
  authentication: Authentication
  billingCustomerKey?: string | null
}

export interface UseBillingQuotaUpdateResult {
  isSaving: boolean
  updateQuota: (monthlyQuotaMicros: number) => Promise<BillingQuotaUpdateResponse>
}

export declare function useBillingCustomerKey(args: UseBillingCustomerKeyArgs): UseBillingCustomerKeyResult
export declare function useBillingUsage(args: UseBillingUsageArgs): UseBillingUsageResult
export declare function useBillingHistory(args: UseBillingHistoryArgs): UseBillingHistoryResult
export declare function useBillingQuotaUpdate(args: UseBillingQuotaUpdateArgs): UseBillingQuotaUpdateResult

export type MagicWandBillingGateState = 'over_quota' | 'unavailable' | null

export interface UseMagicWandBillingGateArgs {
  authentication?: Authentication
  enabled?: boolean
}

export interface UseMagicWandBillingGateResult {
  quotaStatus?: BillingQuotaStatus
  billingExecutionType?: BillingExecutionType
}

export declare function useMagicWandBillingGate(args?: UseMagicWandBillingGateArgs): UseMagicWandBillingGateResult

export declare function getMagicWandBillingErrorState(error: any): MagicWandBillingGateState

export declare const MAGIC_WAND_BILLING_GATE_MESSAGES: {
  over_quota: string
  over_quota_summary: string
  unavailable: string
}

// Broadcasts to every mounted useMagicWandBillingGate instance that billing usage may have
// changed (e.g. call this after a quota-increase flow completes) so proactive blocking clears
// without waiting for a remount.
export declare function refreshBillingUsage(): void

export declare function formatMicrosAsCurrency(
  micros?: number | null,
  emptyLabel?: string,
  currency?: string,
  locale?: string,
): string
export declare function microsFromCurrencyInput(value: string): number | null
export declare function currencyInputFromMicros(micros?: number | null, currency?: string): string
export declare function formatBillingPeriod(period?: string | null): string
export declare function getDefaultBillingHistoryRange(): { from: string; to: string }

export declare function getStoredBillingCustomerKey(apiKey?: string): string | null
export declare function setStoredBillingCustomerKey(billingCustomerKey: string, apiKey?: string): void
export declare function clearStoredBillingCustomerKey(apiKey?: string): void

// ─── Shared config interfaces ────────────────────────────────────────────────

export interface AutoQLConfig {
  translation?: string
  test?: boolean
  enableAutocomplete?: boolean
  enableQueryValidation?: boolean
  enableDrilldowns?: boolean
  enableQuerySuggestions?: boolean
  enableColumnVisibilityManager?: boolean
  enableNotifications?: boolean
  projectId?: string
  enableProjectSelect?: boolean
  enableEditReverseTranslation?: boolean
  // Turns on saving and sharing queries (also needs DataMessenger's enableSavedQueries for the saved queries menu)
  enableQuerySharing?: boolean
}

export interface DataFormatting {
  currencyCode?: string
  languageCode?: string
  currencyDecimals?: number
  quantityDecimals?: number
  ratioDecimals?: number
  comparisonDisplay?: string
  monthYearFormat?: string
  dayMonthYearFormat?: string
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

/** The view a combined tile shows: the total, by source, or a table with a column per source and a Total column. */
export type CombineView = 'total' | 'source' | 'table'

/** One data source (project) a combined tile asks. */
export interface CombineSource {
  projectId: string | number
  /** Its name in the tile: the Source column's value and its table column. Defaults to its projectSelectList name. */
  label?: string
}

/** How one combined column comes from each source's answer. */
export interface CombineColumn {
  /** The combined column's name. */
  as: string
  /** A group-by, a number, or a list column. Worked out from the first source's column when left out. */
  role?: 'group' | 'measure' | 'detail'
  /** 'sum' or 'count': the number adds up across sources. Any other value (an average, say): it doesn't. */
  total?: string
  /** Each source's column, by name or display name, keyed by project id. A source left out uses the column named `as`. */
  from?: Record<string, string>
}

/**
 * A combined tile's spec (DashboardTile.combine), used while the Dashboard's enableCombinedTiles is on. The tile asks
 * its question on each source at once: its own project through the tile query, every other one with that project's
 * token from getAuthenticationForProject. The answers are lined up by `columns`, or by role and type without them,
 * value renames are applied, and the rows are stacked with a Source column last.
 */
export interface CombineSpec {
  version?: number
  /** Two or more data sources. The tile's own project is usually one. */
  sources: CombineSource[]
  columns?: CombineColumn[]
  /** Value renames, by combined column: { [column]: { [value]: newValue } }. */
  rename?: Record<string, Record<string, string>>
  /** The column naming each row's source. 'Source' by default. */
  sourceColumn?: string
  /** Left out, each answer opens on the view that suits it: one number that adds up on its total, the rest by source. */
  view?: CombineView
}

export interface DashboardTile {
  key?: string
  i?: string | number
  query?: string
  secondQuery?: string
  title?: string
  displayType?: string
  w?: number
  h?: number
  x?: number
  y?: number
  queryResponse?: any
  dataConfig?: any
  aggConfig?: any
  projectId?: string | number
  /** Asks the tile's question on several data sources and combines the answers, with enableCombinedTiles. */
  combine?: CombineSpec
  [key: string]: any
}

export interface ValueActionContext {
  column: {
    name: string
    display_name?: string
    type?: string
    precision?: string
    dow_style?: string
  }
  formattedValue: string
  queryId?: string
  queryText?: string
  event: MouseEvent
}

export type ValueActionCallback = (value: any, row: Record<string, any>, context: ValueActionContext) => void

// A plain function, or an object that also sets the link's tooltip (default "Open")
export type ValueActionCallbackEntry = ValueActionCallback | { onClick: ValueActionCallback; tooltip?: string }

// An action the host adds to every answer's toolbar (`customToolbarOptions` on DataMessenger and Dashboard)
export interface CustomToolbarOption {
  name: string
  // An Icon type, such as 'star' or 'layers-plus'. A toolbar button shows nothing else, so it needs one.
  icon?: string
  // A method, so a callback typed with a narrower payload than this one still fits
  callback?(data: ReportToolbarOptionData, extra: ReportToolbarOptionExtra): void
  // 'toolbar': a button of its own, before Delete and More options. 'menu', the default: an item under More options.
  placement?: 'toolbar' | 'menu'
  // The toolbar button's tooltip, when it should differ from `name`. `name` stays the button's accessible name.
  tooltip?: string
}

export interface DashboardProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  tiles?: DashboardTile[]
  isEditing?: boolean
  isEditable?: boolean
  executeOnMount?: boolean
  executeOnStopEditing?: boolean
  dataPageSize?: number
  notExecutedText?: string | React.ReactElement
  onChange?: (tiles: DashboardTile[], slicers?: any[]) => void
  onErrorCallback?: (error: any) => void
  // Called when the value is clicked in a cell of a column whose value_action is
  // { type: 'callback', callback_name }. Keyed by callback_name; the row is keyed by column name.
  valueActionCallbacks?: Record<string, ValueActionCallbackEntry>
  customToolbarOptions?: CustomToolbarOption[]
  onSuccessCallback?: (response: any) => void
  autoChartAggregations?: boolean
  enableDynamicCharting?: boolean
  disableAggregationMenu?: boolean
  allowCustomColumnsOnDrilldown?: boolean
  onCSVDownloadStart?: () => void
  onCSVDownloadProgress?: (progress: number) => void
  onCSVDownloadFinish?: () => void
  onPNGDownloadFinish?: () => void
  cancelQueriesOnUnmount?: boolean
  startEditingCallback?: () => void
  stopEditingCallback?: () => void
  onSaveCallback?: () => void
  onDeleteCallback?: () => void
  showToolbar?: boolean
  refreshInterval?: number
  dashboardId?: string
  enableAutoRefresh?: boolean
  enableSlicers?: boolean
  initialSlicers?: Array<{ type: string; data: any }>
  slicerSuggestion?: string
  enableCyclicalDates?: boolean
  enableMagicWand?: boolean
  showMagicWandQuoteButton?: boolean
  enableBillingGate?: boolean
  onQuotaExceeded?: () => void
  enableCustomColumns?: boolean
  preferRegularTableInitialDisplayType?: boolean
  source?: string | string[]
  scope?: string
  offline?: boolean
  projectSelectList?: Array<{ projectId: string | number; displayName: string }>
  getAuthenticationForProject?: (projectId: string | number) => Authentication | undefined
  /**
   * Called when a project needs a fresh token: a tile's was turned away, or (with enableCombinedTiles) a data source
   * ticked for a tile has none yet, whether or not a tile is on it. getAuthenticationForProject then gives the new one.
   */
  onTileAuthExpired?: (projectId: string | number) => void
  showProjectIndicator?: boolean
  isProjectDashboard?: boolean
  /**
   * Whether a tile with a `combine` spec asks each data source the spec lists and combines their answers, and whether
   * a tile's project button (edit mode) lets the user tick several sources to make one. Off by default: such a tile
   * asks only its own project, as a tile without a spec does, and keeps its spec.
   */
  enableCombinedTiles?: boolean
  /** Text for the Options menu's delete item and its confirmation. Fields left out keep the default text. */
  deleteDashboardText?: {
    menuItem?: string
    title?: string
    body?: string
    confirmButton?: string
  }
  [key: string]: any
}

export declare class Dashboard extends React.Component<DashboardProps> {
  // What the chosen tiles show now, for a report: each tile captured as "Add to Report…" captures it
  // (QueryOutput.captureForReport). Without tileKeys, every tile in reading order.
  captureTilesForReport(options?: {
    tileKeys?: Array<string | number>
    maxTableRows?: number
    maxChartRows?: number
  }): DashboardTileCapture[]
}

// One tile's capture from Dashboard.captureTilesForReport. `result` is { ok: false, reason: 'loading' }
// while the tile has no finished answer on screen, and 'not-found' for a key the dashboard has no tile for.
export interface DashboardTileCapture {
  tileKey: string | number
  dashboardId?: string
  title: string
  query: string
  displayType?: string
  result: ReportCaptureResult | { ok: false; reason: 'loading' | 'not-found' }
}

// ─── DataMessenger ───────────────────────────────────────────────────────────

export interface DataMessengerProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  placement?: 'left' | 'right' | 'top' | 'bottom'
  maskClosable?: boolean
  width?: string | number
  height?: string | number
  showHandle?: boolean
  handleImage?: string
  handleStyles?: React.CSSProperties
  shiftScreen?: boolean
  userDisplayName?: string
  clearOnClose?: boolean
  enableVoiceRecord?: boolean
  title?: string
  maxMessages?: number
  emptyStateTitle?: React.ReactNode
  emptyStateSubtitle?: React.ReactNode
  enableExploreQueriesTab?: boolean
  enableNotificationsTab?: boolean
  resizable?: boolean
  inputPlaceholder?: string
  enableDPRTab?: boolean
  dataPageSize?: number
  notificationCount?: number
  defaultOpen?: boolean
  popoverParentElement?: React.ReactElement
  enableDynamicCharting?: boolean
  defaultTab?: string
  autoChartAggregations?: boolean
  enableFilterLocking?: boolean
  enableQueryQuickStartTopics?: boolean
  enableQueryInputTopics?: boolean
  enableQuerySuggestions?: boolean
  enableQuerySuggestionsOnError?: boolean
  disableColumnSelectionForDataExplorer?: boolean
  enableMagicWand?: boolean
  showMagicWandQuoteButton?: boolean
  enableBillingGate?: boolean
  onQuotaExceeded?: () => void
  enableCyclicalDates?: boolean
  projectSelectList?: Array<{ projectId: string; displayName: string }>
  selectedProjectId?: string
  onNotificationExpandCallback?: (notification: any) => void
  onNewNotification?: (notification: any) => void
  onNotificationCount?: (count: number) => void
  onVisibleChange?: (visible: boolean) => void
  onErrorCallback?: (error: any) => void
  // Called when the value is clicked in a cell of a column whose value_action is
  // { type: 'callback', callback_name }. Keyed by callback_name; the row is keyed by column name.
  valueActionCallbacks?: Record<string, ValueActionCallbackEntry>
  customToolbarOptions?: CustomToolbarOption[]
  onSuccessAlert?: (message: string) => void
  onProjectSelectChange?: (projectId: string) => void
  source?: string | string[]
  // Shows the saved queries menu in the chat's input. Only takes effect when autoQLConfig.enableQuerySharing is on.
  enableSavedQueries?: boolean
  [key: string]: any
}

export declare class DataMessenger extends React.Component<DataMessengerProps> {
  // Opens Data Messenger and asks a saved query (e.g. one from a share link), with its saved columns,
  // filters, sorting and display type
  continueSavedQuery(share: any): void
}

// ─── QueryOutput ─────────────────────────────────────────────────────────────

export interface QueryOutputProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  queryResponse?: any
  initialDisplayType?: string
  initialTableConfigs?: {
    tableConfig?: any
    pivotTableConfig?: any
    columnOverrides?: Record<string, any>
  }
  initialAggConfig?: Record<string, any>
  isResizing?: boolean
  shouldRender?: boolean
  enableDynamicCharting?: boolean
  autoChartAggregations?: boolean
  autoSelectQueryValidationSuggestion?: boolean
  queryValidationSelections?: any[]
  renderSuggestionsAsDropdown?: boolean
  defaultSelectedSuggestion?: string
  reverseTranslationPlacement?: string
  reverseTranslationCompact?: boolean
  allowDisplayTypeChange?: boolean
  allowColumnAddition?: boolean
  enableTableSorting?: boolean
  useInfiniteScroll?: boolean
  showQueryInterpretation?: boolean
  mutable?: boolean
  height?: string | number
  width?: string | number
  autoHeight?: boolean
  source?: string | string[]
  scope?: string
  tooltipID?: string
  chartTooltipID?: string
  onTableConfigChange?: (config: any) => void
  onAggConfigChange?: (config: any) => void
  onColumnChange?: (...args: any[]) => void
  onDisplayTypeChange?: (displayType: string) => void
  onSuggestionClick?: (params: any) => void
  onNoneOfTheseClick?: () => void
  onDrilldownStart?: (params: any) => void
  onDrilldownEnd?: () => void
  /**
   * Runs a drilldown on the clicked group-bys and resolves with its answer, in place of drilling into this answer's
   * query: for an answer made in the browser, such as a combined dashboard tile's. The filters it hands on to
   * onDrilldownEnd only describe the drilldown, and never go with the drilldown's own requests.
   */
  drilldownFn?: (params: { groupBys: any[]; pageSize?: number; tableFilters?: any[] }) => Promise<any>
  onErrorCallback?: (error: any) => void
  // Called when the value is clicked in a cell of a column whose value_action is
  // { type: 'callback', callback_name }. Keyed by callback_name; the row is keyed by column name.
  valueActionCallbacks?: Record<string, ValueActionCallbackEntry>
  [key: string]: any
}

export declare class QueryOutput extends React.Component<QueryOutputProps> {
  // What the answer shows now, as plain JSON, for a report to keep (a report's Data block `capture`).
  captureForReport(options?: { maxTableRows?: number; maxChartRows?: number }): ReportCaptureResult
  changeDisplayType(displayType: string): void
  getCurrentSupportedDisplayTypes(): string[]
  readonly state: { displayType: string; [key: string]: any }
  readonly _isMounted: boolean
}

// ─── QueryInput ──────────────────────────────────────────────────────────────

export interface QueryInputProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  onSubmit?: (query: string) => void
  onResponseCallback?: (response: any) => void
  placeholder?: string
  inputValue?: string
  clearQueryOnSubmit?: boolean
  enableVoiceRecord?: boolean
  isDisabled?: boolean
  enableQuerySuggestions?: boolean
  enableQueryInputTopics?: boolean
  dataPageSize?: number
  shouldRender?: boolean
  source?: string | string[]
  [key: string]: any
}

export declare class QueryInput extends React.Component<QueryInputProps> {}

// ─── DataExplorer ────────────────────────────────────────────────────────────

export interface DataExplorerProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  inputPlaceholder?: string
  introMessage?: string | React.ReactElement
  enableQuerySuggestions?: boolean
  disableColumnSelection?: boolean
  source?: string | string[]
  [key: string]: any
}

export declare class DataExplorer extends React.Component<DataExplorerProps> {}

// ─── ReportBuilder ───────────────────────────────────────────────────────────

// A report is a template: plain, versioned JSON that says what to show, never the data itself. The
// builder keeps blocks and fields it doesn't know (from a newer version) through a save.
//
// ReportBuilder and Reports fetch their code (a file of its own beside the package's main one) the first time one
// is shown, saying they're loading meanwhile; a ref to either is null until then.

export type ReportBlockWidth = 'full' | 'half'
export type ReportHeadingLevel = 1 | 2 | 3
export type ReportTableRows = 10 | 25 | 50 | 100
export type ReportTypeface = 'theme' | 'archivo' | 'newsreader' | 'plex-mono'

export interface ReportTextStyle {
  font?: Exclude<ReportTypeface, 'theme'>
  size?: 'small' | 'normal' | 'large' | 'xlarge' | 'huge'
  weight?: 'regular' | 'medium' | 'semibold' | 'bold'
  color?: string
  background?: string
  align?: 'center' | 'right'
}

export interface ReportHeadingBlock {
  id: string
  type: 'heading'
  text: string
  level: ReportHeadingLevel
  width?: ReportBlockWidth
  style?: ReportTextStyle
}

export interface ReportTextBlock {
  id: string
  type: 'text'
  // Markdown: **bold**, *italic*, ++underline++, ~~strikethrough~~, [links](https://…), lists and ### headings.
  // A single line break is a line break, so plain text reads as typed.
  text: string
  width?: ReportBlockWidth
  style?: ReportTextStyle
}

export interface ReportTileSource {
  type: 'tile'
  dashboardId: string
  tileKey: string
  // Labels for when the tile can't be found; never executed.
  snapshot?: { dashboardName?: string; tileTitle?: string; query?: string; displayType?: string }
}

export interface ReportQuestionSource {
  type: 'query'
  query: string
}

// What an answer showed when it was added to a report ("Add to Report…"): its data and the settings that
// shaped it, shaped like a dashboard tile's saved view. Made by QueryOutput.captureForReport.
export interface ReportCapture {
  version: number
  capturedAt: string
  displayType: string
  data: {
    columns: Array<Record<string, any>>
    rows: any[][]
    count_rows: number
    text?: string
    query_id?: string
    interpretation?: string
    parsed_interpretation?: any
  }
  // Tables only: the columns shown, in display order (indices into `columns`), the sort shown, and the
  // header filters as typed (optional: older captures have none).
  table?: {
    columnIndices?: number[]
    sort: Array<{ name: string; sort: string }>
    filters?: Array<{ name: string; value: string }>
    filtered: boolean
  }
  config: Record<string, any>
  // How an answer added from the Query view was asked, kept by captureReportBlock (optional: answers added before
  // it was kept have none, and answers asked in the builder don't need it). Rerun asks only the question, with the
  // report's filter lock: an answer filtered there (by the table's filters or a drilldown), or whose columns were
  // added or renamed there, can't be rerun, and one asked with another lock than the report's says so.
  askedWith?: {
    sessionFilterLocks: ReportFilterLock[]
    filtered: boolean
    columnsChanged: boolean
  }
}

export type ReportCaptureResult =
  | { ok: true; capture: ReportCapture }
  | { ok: false; reason: 'no-data' | 'unsupported' | 'too-large'; rowCount?: number }

export interface ReportDataBlock {
  id: string
  type: 'data'
  source: ReportTileSource | ReportQuestionSource | null
  // Table rows to print; a chart shows its tile as the dashboard does.
  rows: ReportTableRows
  width?: ReportBlockWidth
  // What the block shows until a run replaces it (always, while enableRunReport is off). A block of a report made
  // from a template keeps only how it's shown (no `data`, no `capturedAt`) until its question is answered.
  capture?: ReportCapture | Omit<ReportCapture, 'data' | 'capturedAt'>
  // How it's shown, when not as captured: 'table' or a chart type its data supports ('bar', 'line', …).
  // Chosen in the properties panel; a choice the data can't be drawn as is ignored.
  displayType?: string
  // Its answer was asked in the builder (enableDataBlocks): its question asked there, or asked again there (Rerun),
  // or one a template's report asks. Rerun can always ask such a question again, and one with no answer yet. An
  // answer added with "Add to Report…" from the Query view can be rerun when its capture says how it was asked
  // (`askedWith`) and nothing there shaped it beyond its question. A dashboard tile's block keeps what it showed.
  // Rerun keeps the block's table and chart settings.
  askedHere?: boolean
  // Its chart's axes and aggregation, when chosen in the builder with the chart's own axis selectors: what
  // QueryOutput reports (onTableConfigChange, onAggConfigChange). Kept across Rerun; set right when drawn if the
  // data no longer fits.
  dataConfig?: {
    tableConfig?: Record<string, unknown>
    pivotTableConfig?: Record<string, unknown>
    columnOverrides?: Record<string, unknown>
  }
  aggConfig?: Record<string, string>
}

export interface ReportPageBreakBlock {
  id: string
  type: 'pagebreak'
}

// An image a report keeps (RW-391): a data: URL (PNG, JPEG, WebP or SVG), made smaller before it's kept, and its size
// in pixels, which a page is laid out with before the image has loaded.
export interface ReportImage {
  url: string
  width: number
  height: number
}

// A picture (enableCoverAndImages): its image, or null until one is chosen, and a caption under it.
export interface ReportImageBlock {
  id: string
  type: 'image'
  image: ReportImage | null
  caption: string
  width?: ReportBlockWidth
}

// A report's cover (enableCoverAndImages, RW-391), printed when its page setup has a cover page. Only what's been set
// is kept.
export interface ReportCover {
  image?: ReportImage
  // A few lines under the title: Markdown, as a Text block's words are.
  text?: string
  // Who it's prepared for, as typed. Left out, it's the report's filter lock (its household); null takes the line off.
  preparedFor?: string | null
  // Who prepared it, as typed. Left out, it's the signed-in user (userName); null takes the line off.
  preparedBy?: string | null
  // Small print at its foot (a safe-harbour statement, say): Markdown.
  disclosure?: string
}

// Auto Analyze's wording about one Data block (`target`), as written — Markdown — and edited since.
export interface ReportAnalysisBlock {
  id: string
  type: 'analysis'
  target: string | null
  // Asked for next time it's written (Analyze again).
  focus?: string
  text: string
  width?: ReportBlockWidth
  style?: ReportTextStyle
  // What it was written from: when, the target's capturedAt then, its title, the focus used, the rows read.
  writtenAt?: string
  targetAsOf?: string
  targetTitle?: string
  focusUsed?: string
  rowsAnalyzed?: number
}

export type ReportBlock =
  | ReportHeadingBlock
  | ReportTextBlock
  | ReportDataBlock
  | ReportAnalysisBlock
  | ReportImageBlock
  | ReportPageBreakBlock

// Paper is always US Letter.
export interface ReportPageSetup {
  orientation: 'portrait' | 'landscape'
  margins: 'narrow' | 'normal' | 'wide'
  typeface: ReportTypeface
  header: boolean
  footer: boolean
  pageNumbers: boolean
  repeatTableHeaders: boolean
  showInterpretation: boolean
  coverPage: boolean
  tableOfContents: boolean
}

// A report's filter lock: one AutoQL session filter lock, as the query API takes it in session_filter_locks and
// FilterLockPopover makes it. Every question in a report that has one is asked with them.
export interface ReportFilterLock {
  key: string
  value: string | number
  filter_type?: string
  canonical_key?: string
  format_txt?: string
  show_message?: string
}

// Who approved a report and when (enableApproval, RW-372), and what they approved: `fingerprint` is the report's
// content as it was then, and its id. The approval holds only while both are the same.
export interface ReportApproval {
  name: string
  // ISO 8601.
  at: string
  fingerprint: string
}

export interface Report {
  schemaVersion: number
  title: string
  page: ReportPageSetup
  // What the report is for: a household, say, or several. None asks every question for everything.
  sessionFilterLocks?: ReportFilterLock[]
  // With enableApproval: the report's approval, kept in the report itself.
  approval?: ReportApproval
  // Its cover's image and words (enableCoverAndImages).
  cover?: ReportCover
  blocks: ReportBlock[]
}

// What the host calls a report's filter lock, and having none: { title: 'Households', none: 'All households' }.
export interface ReportFilterLockLabels {
  title?: string
  none?: string
}

export interface ReportDashboard {
  id: string | number
  name?: string
  // 'PROJECT' for a dashboard the whole project shares, as AutoQL lists it.
  type?: string
  tiles?: DashboardTile[]
  slicers?: Array<{ type?: string; data: any }>
}

// A font the organisation uploaded: its name as shown, and the file as a data: URL.
export interface ReportBrandFont {
  name?: string
  url: string
}

export interface ReportBranding {
  name?: string
  // The organisation's mark (shown before the name, which stands alone without one) and its name set as an image
  // (it takes the place of the name); URLs, or data: URLs as uploaded.
  logoUrl?: string
  wordmarkUrl?: string
  // Where the logo and wordmark sit, in each page's header and on the cover. Left by default.
  position?: 'left' | 'center' | 'right'
  // Brand colours, '#rrggbb', up to 6: offered in the colour pickers.
  colors?: string[]
  // Set in by reports on the theme's typeface, on screen and in print.
  headingFont?: ReportBrandFont
  bodyFont?: ReportBrandFont
}

export interface ReportRunSummary {
  status: 'success' | 'partial' | 'error' | 'cancelled'
  // One timestamp for the whole run (ISO 8601).
  runAt: string
  blocks: Array<{
    blockId: string
    status: 'success' | 'error' | 'cancelled' | 'skipped'
    rowCount?: number
    countRows?: number | null
    error?: { message: string; referenceId?: string }
  }>
}

export interface ReportBuilderProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  // Fetched by the host; data blocks read their tiles from these.
  dashboards?: ReportDashboard[]
  // Controlled: the builder stores nothing itself.
  report?: Report
  onChange?: (report: Report) => void
  // The branding the pages are drawn with. With enableBranding, what the organisation set in AutoQL wins and this
  // fills in the rest (the organisation's name, say).
  branding?: ReportBranding
  // The organisation's branding is kept by AutoQL (/autoql/api/v1/reports/branding): the builder loads it and
  // draws it over `branding`. Off by default.
  enableBranding?: boolean
  // With enableBranding: adds "Branding…" to the report options menu (⋮) once AutoQL has answered, to change the
  // organisation's branding. Saving takes AutoQL's organisation-admin grant, so say who may.
  canEditBranding?: boolean
  onRunComplete?: (summary: ReportRunSummary) => void
  onErrorCallback?: (error: any) => void
  getAuthenticationForProject?: (projectId: string | number) => Authentication | undefined
  // A stylesheet that loads the typefaces the report can use. None is loaded by default.
  fontStylesheetUrl?: string | null
  // Run report: the builder fetches every data block itself. Off by default: blocks show what was
  // captured when they were added, and runReport() resolves null.
  enableRunReport?: boolean
  // Data blocks can be made in the builder, not only arrive with "Add to Report…": a question asked once, kept with a
  // Rerun button, and every such question asked again at once with Rerun all (Report options). Off by default.
  enableDataBlocks?: boolean
  // With enableDataBlocks: an empty Data block offers "Pick dashboard tiles…", which calls this. Show your own
  // picker and resolve with the blocks to put in the empty block's place, in order, or null to leave it.
  pickDashboardTiles?: () => Promise<ReportBlock[] | null | undefined> | ReportBlock[] | null | undefined
  // Analysis blocks can be made and written: Auto Analyze's wording about one result, one Auto Analyze credit
  // per run. Off by default; analyses already in a report always show and print.
  enableAnalysis?: boolean
  // Adds "New report · Get started…" to the palette, which calls this. The host starts the report.
  onGetStarted?: () => void
  // Your own element for the toolbar, shown just before Preview (and in the preview): whether the report is
  // saved, say. None by default.
  toolbarStatus?: React.ReactNode
  // Adds "Save as template…" to the report options menu (⋮), which calls this: the host makes a template from the
  // report. None by default.
  onSaveAsTemplate?: () => void
  // Shows the report as it prints and nothing that changes it (or prints it, or goes back to editing) until it's
  // turned off: while AutoQL fills in its data, say, or to show a template.
  readOnly?: boolean
  // What a Data block with no answer says: in a template ('template'), while AutoQL fills in the report's data
  // ('filling'), or once it has ('filled'), with why it couldn't fill the blocks in `errors`.
  dataFill?: {
    state: 'template' | 'filling' | 'filled'
    errors?: Record<string, { reason: ReportDataError['reason']; message?: string }>
  } | null
  // The report's filter lock (sessionFilterLocks) can be set in the panel when nothing is selected. Off by default; a
  // report that has one is asked with it either way.
  enableFilterLocks?: boolean
  // With enableFilterLocks: the host's values to lock on (its households, say), loaded the first time the picker
  // opens. Without it, the picker searches AutoQL's values.
  loadFilterLockSuggestions?: () => Promise<string[]>
  filterLockLabels?: ReportFilterLockLabels
  // Reports are approved before they go out (RW-372): until it's approved, a report prints with DRAFT across every
  // page. Report options › Approve… (and Approve… in the preview) asks "I have reviewed and approved this report.", and
  // an approved report prints "Prepared by {name}, {date}" at the foot of every page instead. It opens as it prints,
  // locked: Edit… asks first, and returns it to draft. Off by default.
  enableApproval?: boolean
  // With enableApproval: the signed-in user's name, which approvals are made under. Without one, nothing can be
  // approved.
  approverName?: string
  // With enableApproval: the report's id where you keep it. An approval holds for this report only, as it was
  // approved: a copy of it, or the report changed anywhere, is a draft.
  reportId?: string
  // Images, and a cover that's edited on its page (RW-391). Image blocks hold a picture chosen, dropped or pasted, with a
  // caption; an image pasted or dropped anywhere else on the report becomes one. With Cover page on, the cover is the
  // editor's first page: a hero image, the title with a few lines under it, who the report is prepared for (its filter
  // lock, until typed over) and by (userName, until typed over), and a disclosure. Images are kept in the report, made
  // smaller first. A template keeps them only where AutoQL's report service does, so it's off by default; a report
  // that has them shows and prints them either way.
  enableCoverAndImages?: boolean
  // With enableCoverAndImages: the signed-in user's name, who a cover says prepared the report until it's typed over.
  userName?: string
  // The report is a template, edited in Manage templates (RW-400): each report started from it says on its cover what
  // it's for and who prepared it, so the template's cover says what goes in those lines, and they aren't typed in. Off
  // by default.
  isTemplate?: boolean
  className?: string
}

export declare class ReportBuilder extends React.Component<ReportBuilderProps> {
  // Runs every data block as one run with one timestamp; null if superseded, or if enableRunReport is off.
  runReport(): Promise<ReportRunSummary | null>
  openPrintPreview(): Promise<void>
  closePrintPreview(): Promise<void>
  // Waits for the preview's pages and charts, then opens the browser's print dialog; true once it has.
  print(): Promise<boolean>
}

export declare const REPORT_SCHEMA_VERSION: number
export declare function createEmptyReport(
  overrides?: Partial<Omit<Report, 'page'>> & { page?: Partial<ReportPageSetup> },
): Report

// A question asked once, its answer kept as a Data block's capture (shown the way AutoQL shows it by default),
// with the table rows the block should print. Never rejects.
export type CaptureQuestionResult =
  | { ok: true; capture: ReportCapture; rows: ReportTableRows }
  | {
      ok: false
      reason: 'cancelled' | 'error' | 'no-data' | 'unsupported'
      // For 'error': why the question didn't run or didn't answer with data.
      error?: { message: string; referenceId?: string }
    }

export declare function captureQuestion(options: {
  query: string
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  // Stops the request; the result is then { ok: false, reason: 'cancelled' }.
  signal?: AbortSignal
  cancelToken?: any
  // Asked again (Rerun): the block's capture and how the block shows it. The answer keeps those settings, and is
  // asked for in the order the block's table is sorted by (once more without it, if it can't be asked that way).
  rerun?: { kept?: Partial<ReportCapture>; displayType?: string }
}): Promise<CaptureQuestionResult>

// How many table rows a new block for this capture prints: all of a table that 10, 25, 50 or 100 holds,
// else 25.
export declare function rowsForCapture(capture: ReportCapture | null | undefined): ReportTableRows

// ─── Reports, kept by AutoQL ─────────────────────────────────────────────────
// A user's own reports on the token's data source, through AutoQL's report service
// (/autoql/api/v1/reports), with their folders and tags.

// The service's message ids (the number its reference_id ends with) by name.
export declare const REPORT_ERROR_CODES: Record<number, string>

export declare class ReportsApiError extends Error {
  // 0 when the service couldn't be reached.
  status: number
  // The message id's name, e.g. 'REPORT_VERSION_CONFLICT', when the service sent one.
  code?: string
  messageId?: number
  referenceId?: string
  // The answer's data in camelCase: { version, updatedAt } on a version conflict, { reason } on an invalid
  // report or block, { id } of the folder or tag that holds a name.
  details?: Record<string, any>
}

// Where a report made from a template is with its data: AutoQL fills its data blocks in the background (PENDING,
// then RUNNING; read-only meanwhile) and ends DONE, PARTIAL (some blocks couldn't be filled) or FAILED (none could).
// NONE: nothing has filled it.
export type ReportDataStatus = 'NONE' | 'PENDING' | 'RUNNING' | 'DONE' | 'PARTIAL' | 'FAILED'
export declare const REPORT_DATA_STATUSES: ReportDataStatus[]
// Whether AutoQL is filling a report's data now (PENDING or RUNNING).
export declare function isFillingData(dataStatus: ReportDataStatus | string | null | undefined): boolean

// Why a fill left a data block unfilled. `message` is the query's own words, when it sent any.
export interface ReportDataError {
  blockId: string
  reason:
    | 'not_confident'
    | 'access_denied'
    | 'no_data'
    | 'query_failed'
    | 'timeout'
    | 'too_large'
    | 'tile_unavailable'
    | 'no_question'
    | 'unsupported'
    | 'stale_block'
    | 'busy'
    | 'interrupted'
    | string
  message?: string
}

export interface StoredReportSummary {
  id: string
  title: string
  sizeBytes: number
  version: number
  folderId: string | null
  tagIds: string[]
  // The template it was made from, if it was.
  templateId: string | null
  dataStatus: ReportDataStatus
  createdAt: string
  updatedAt: string
}

export interface StoredReport extends StoredReportSummary {
  projectId: string
  // Why the last fill left some data blocks unfilled.
  dataErrors: ReportDataError[]
  report: Report
}

export interface ReportDataProgress {
  dataStatus: ReportDataStatus
  // Moves on with every block filled.
  version: number
  dataUpdatedAt: string | null
  // Moves on after every question the fill asks, failed ones too. Null from a service that doesn't send it.
  dataHeartbeatAt: string | null
  dataErrors: ReportDataError[]
}

// A template to start a report from. INTEGRATOR templates are everyone's, ORGANIZATION ones the organization's.
export interface ReportTemplate {
  id: string
  scope: 'INTEGRATOR' | 'ORGANIZATION' | string
  organizationId: string | null
  title: string
  description: string
  categoryId: string | null
  tags: string[]
  status: 'DRAFT' | 'PUBLISHED' | string
  databaseModel: string
  sizeBytes: number
  publishedAt: string
  createdAt: string
  updatedAt: string
  // Asked for by id: what a report started from it begins as.
  report?: Report
  // Where the service keeps a published template's changes apart until they're published (RW-361): whether there are
  // any, and, asked for by id from the management API, what they are.
  hasDraft?: boolean
  draftUpdatedAt?: string | null
  draft?: ReportTemplateDraft | null
}

// A published template's changes, kept apart until they're published (RW-361).
export interface ReportTemplateDraft {
  title: string
  description: string
  categoryId: string | null
  tags: string[]
  report: Report | null
  updatedAt: string
}

export interface ReportTemplateCategory {
  id: string
  scope: 'INTEGRATOR' | 'ORGANIZATION' | string
  organizationId: string | null
  name: string
}

export interface StoredReportStamp {
  id: string
  version: number
  updatedAt: string
}

export interface ReportFolder {
  id: string
  name: string
  reportCount: number
  createdAt: string
  updatedAt: string
}

export interface ReportTag extends ReportFolder {
  color: string
}

export interface ReportPlacement {
  id: string
  folderId: string | null
  tagIds: string[]
}

interface ReportsCall {
  authentication: Authentication
}

export declare function fetchReports(
  options: ReportsCall & {
    page?: number
    pageSize?: number
    q?: string
    folderId?: string
    tagIds?: string[]
    orderBy?: 'updated_at' | 'created_at' | 'title'
    order?: 'asc' | 'desc'
    signal?: AbortSignal
  },
): Promise<{ reports: StoredReportSummary[]; page: number; pageSize: number; totalPages: number; totalItems: number }>
export declare function fetchReport(options: ReportsCall & { id: string; signal?: AbortSignal }): Promise<StoredReport>
export declare function createReport(
  options: ReportsCall & { id: string; report: Report; folderId?: string; tagIds?: string[]; keepalive?: boolean },
): Promise<StoredReport & { created: boolean }>
// A report of the user's own from a published template; AutoQL fills its data blocks in the background, asking in
// `timeZone` (an IANA name, the browser's say). `sessionFilterLocks` is what it's for (an empty list: everything);
// left out, it's for what the template is for.
export declare function createReportFromTemplate(
  options: ReportsCall & {
    id: string
    templateId: string
    folderId?: string
    tagIds?: string[]
    timeZone?: string
    sessionFilterLocks?: ReportFilterLock[]
  },
): Promise<StoredReport & { created: boolean }>
export declare function fetchReportDataStatus(
  options: ReportsCall & { id: string; signal?: AbortSignal },
): Promise<ReportDataProgress>
// The templates published for the token's data source (its organization's and the integrator's, for its data model),
// without their documents.
export declare function fetchReportTemplates(
  options: ReportsCall & {
    q?: string
    tags?: string[]
    categoryId?: string
    scope?: 'INTEGRATOR' | 'ORGANIZATION'
    orderBy?: 'updated_at' | 'created_at' | 'title'
    order?: 'asc' | 'desc'
    page?: number
    pageSize?: number
    signal?: AbortSignal
  },
): Promise<{ templates: ReportTemplate[]; page: number; pageSize: number; totalPages: number; totalItems: number }>
export declare function fetchReportTemplate(
  options: ReportsCall & { id: string; signal?: AbortSignal },
): Promise<ReportTemplate & { report: Report }>
export declare function fetchReportCategories(
  options: ReportsCall & { scope?: 'INTEGRATOR' | 'ORGANIZATION'; signal?: AbortSignal },
): Promise<ReportTemplateCategory[]>

// ─── Report templates, as an organization's admins manage them ───────────────
// Through AutoQL's management API (/autoql/management/api/v1/reports), which takes the token's management grant for
// reports. The organization is the one the token's project belongs to.

export declare function fetchManagedTemplates(
  options: ReportsCall & {
    q?: string
    tags?: string[]
    categoryId?: string
    status?: 'DRAFT' | 'PUBLISHED'
    orderBy?: 'updated_at' | 'created_at' | 'title'
    order?: 'asc' | 'desc'
    page?: number
    pageSize?: number
    signal?: AbortSignal
  },
): Promise<{ templates: ReportTemplate[]; page: number; pageSize: number; totalPages: number; totalItems: number }>
// A draft for the organization, made from one of the user's own reports as AutoQL has it (save it first), without the
// report's data. Titles, headings, text, questions and an analysis's focus are kept as they are.
export declare function createTemplateFromReport(
  options: ReportsCall & {
    reportId: string
    title: string
    description?: string
    categoryId?: string
    tags?: string[]
  },
): Promise<ReportTemplate>
// One managed template, draft or published, with its document as `report` (and its pending changes as `draft`, where
// the service keeps those).
export declare function fetchManagedTemplate(
  options: ReportsCall & { id: string; signal?: AbortSignal },
): Promise<ReportTemplate & { report: Report }>
// What's left out stays as it is; null takes away a description, a category or the tags. `document` replaces the
// template's document, which AutoQL rebuilds as it does one made from a report.
export interface ReportTemplateChanges {
  title?: string
  description?: string | null
  categoryId?: string | null
  tags?: string[] | null
  document?: Report
}
export declare function updateTemplate(
  options: ReportsCall & { id: string } & ReportTemplateChanges,
): Promise<ReportTemplate>
// Whether the service keeps a published template's changes apart until they're published (RW-361).
export declare function keepsTemplateDrafts(template: ReportTemplate | null | undefined): boolean
// Keeps changes to a published template apart until it's published again (RW-361).
export declare function saveTemplateDraft(
  options: ReportsCall & { id: string } & ReportTemplateChanges,
): Promise<ReportTemplate | null>
export declare function discardTemplateDraft(options: ReportsCall & { id: string }): Promise<void>
export declare function publishTemplate(options: ReportsCall & { id: string }): Promise<ReportTemplate | null>
export declare function unpublishTemplate(options: ReportsCall & { id: string }): Promise<ReportTemplate | null>
// Reports already made from it keep their copy.
export declare function deleteTemplate(options: ReportsCall & { id: string }): Promise<void>
// The organization's own categories (templates can also take the integrator's: fetchReportCategories lists both).
export declare function fetchManagedCategories(
  options: ReportsCall & { signal?: AbortSignal },
): Promise<ReportTemplateCategory[]>
export declare function createTemplateCategory(options: ReportsCall & { name: string }): Promise<ReportTemplateCategory>
export declare function renameTemplateCategory(
  options: ReportsCall & { id: string; name: string },
): Promise<ReportTemplateCategory>
// Its templates stay, without a category.
export declare function deleteTemplateCategory(options: ReportsCall & { id: string }): Promise<void>
export declare function saveReport(
  options: ReportsCall & { id: string; report: Report; version: number; keepalive?: boolean },
): Promise<StoredReportStamp>
export declare function deleteReport(options: ReportsCall & { id: string }): Promise<void>
export declare function deleteReports(
  options: ReportsCall & { ids: string[] },
): Promise<{ deleted: string[]; notFound: string[] }>
export declare function appendReportBlock(
  options: ReportsCall & { id: string; block: ReportBlock },
): Promise<StoredReportStamp & { appended: boolean }>
export declare function organizeReports(
  options: ReportsCall & {
    reportIds: string[]
    // null unfiles; leaving it out leaves the reports' folders as they are.
    folderId?: string | null
    addTagIds?: string[]
    removeTagIds?: string[]
  },
): Promise<ReportPlacement[]>

export declare function fetchReportFolders(options: ReportsCall & { signal?: AbortSignal }): Promise<ReportFolder[]>
export declare function createReportFolder(
  options: ReportsCall & { id: string; name: string },
): Promise<ReportFolder & { created: boolean }>
export declare function renameReportFolder(options: ReportsCall & { id: string; name: string }): Promise<ReportFolder>
export declare function deleteReportFolder(options: ReportsCall & { id: string }): Promise<void>

export declare function fetchReportTags(options: ReportsCall & { signal?: AbortSignal }): Promise<ReportTag[]>
export declare function createReportTag(
  options: ReportsCall & { id: string; name: string; color: string },
): Promise<ReportTag & { created: boolean }>
export declare function updateReportTag(
  options: ReportsCall & { id: string; name?: string; color?: string },
): Promise<ReportTag>
export declare function deleteReportTag(options: ReportsCall & { id: string }): Promise<void>

// ─── Reports workspace ───────────────────────────────────────────────────────
// A user's reports on the token's data source, each open in a tab with its own ReportBuilder and saved to AutoQL
// as it's edited: the tab strip, New report (from a question, a dashboard or a blank page), autosave with its
// save control, and the dashboard-tiles picker. The host draws the home page.

export interface ReportsNotice {
  tone: 'error' | 'info'
  text: string
  // A batch being made from a template (RW-371) says how it's going with Stop.
  action?: { label: string; onClick: () => void }
}

// What renderHome draws the home page from.
export interface ReportsHomeProps {
  // The user's reports on the data source, most recently saved first; null while they load.
  reports: StoredReportSummary[] | null
  // Why they couldn't be listed.
  listError: string | null
  retryList: () => void
  // Shows the report in its tab (opening one if it isn't open).
  openReport: (id: string) => void
  // Deletes the report for good (ask first); its tab closes. Resolves with whether it was deleted — why not is in
  // notices.
  deleteReport: (id: string) => Promise<boolean>
  // Deletes several, one after another as deleteReport does each. Resolves with whether every one was deleted.
  deleteReports: (ids: string[]) => Promise<boolean>
  deletingId: string | null
  // What happened meanwhile: a report deleted in another tab, a delete that failed.
  notices: ReportsNotice[]
  // Opens New report.
  newReport: () => void
  // Opens Manage templates: there with enableTemplates and canManageTemplates, for a button of the host's own.
  manageTemplates?: () => void

  // The user's folders and tags on the data source, A to Z; null while they load. Each report in `reports` says its
  // folder (folderId, null for none) and its tags (tagIds).
  folders: ReportFolder[] | null
  tags: ReportTag[] | null
  // Why they couldn't be loaded.
  organizersError: string | null
  retryOrganizers: () => void
  // The changes below resolve once AutoQL has them, the lists following, and reject with an Error whose message is
  // the line to show (`code` and `status` are the service's).
  // A new folder or tag, or the one with that name already, whatever its case. Names are 1 to 80 characters.
  createFolder: (name: string) => Promise<ReportFolder>
  renameFolder: (id: string, name: string) => Promise<ReportFolder>
  // Its reports become unfiled; none is deleted.
  deleteFolder: (id: string) => Promise<void>
  // `color` is a short key the host picks (`blue`, `amber`…), kept as it's sent.
  createTag: (name: string, color: string) => Promise<ReportTag>
  updateTag: (id: string, change: { name?: string; color?: string }) => Promise<ReportTag>
  // Taken off every report that had it; none is deleted.
  deleteTag: (id: string) => Promise<void>
  // Files reports in a folder (null: none; left out: as they are) and adds or takes off tags, all at once or not at
  // all. Resolves with where each report now is.
  organizeReports: (change: {
    reportIds: string[]
    folderId?: string | null
    addTagIds?: string[]
    removeTagIds?: string[]
  }) => Promise<ReportPlacement[]>
}

export interface ReportsProps {
  authentication?: Authentication
  autoQLConfig?: AutoQLConfig
  dataFormatting?: DataFormatting
  // Which data source the reports are on. The token's project by default.
  dataSourceId?: string | number
  // The dashboards a report can take tiles from (New report from a dashboard, an empty Data block's "Pick
  // dashboard tiles…"). Null while they load; leave it out where there are none. Tiles may carry their answers.
  dashboards?: ReportDashboard[] | null
  // Why the dashboards couldn't be loaded, said over the open report.
  dashboardsError?: string | null
  // A dashboard's tiles as the tiles picker answered them, for a host that keeps answers between views.
  onDashboardTilesChange?: (dashboardId: string, tiles: DashboardTile[]) => void
  // The report shown (null: the home page), for a host that keeps it in its address: when it changes, that report
  // shows (once the list is in, and if it's there). onShowReport hears every change made in the workspace.
  shownReportId?: string | null
  onShowReport?: (id: string | null) => void
  // Draws the home page. A plain list of the reports by default.
  renderHome?: (home: ReportsHomeProps) => React.ReactNode
  // Where the open tabs are remembered in this browser (localStorage keys start with it); null remembers nothing.
  // 'react-autoql.' by default.
  storageKeyPrefix?: string | null
  // AutoQL turned the token away (401): pass in a new authentication, and what failed is tried again with it.
  onUnauthorized?: () => void
  // How long a pause in editing is before a report saves (ms). 2000 by default.
  saveDelay?: number
  // The folder New report makes reports in, while it's one of the user's: the one the host's home page shows, say.
  newReportFolderId?: string | null
  // New report can start from a template published for the data source; AutoQL fills in its data blocks with the
  // user's data while the report shows read-only — or, where AutoQL doesn't fill reports in itself, the workspace
  // asks their questions, all as of when the report was started. Off by default.
  enableTemplates?: boolean
  // With enableTemplates: a report can be saved as a template for the organization (Report options › Save as
  // template…), and its templates and categories managed (Manage templates). That takes AutoQL's management grant
  // for reports, so say who may: an app's owners and admins, say. Off by default.
  canManageTemplates?: boolean
  // A report can be for one value, or several, of what the host's data locks on (its households, say): set in each
  // report's builder and, with enableTemplates, chosen when a report is started from a template. Off by default.
  enableFilterLocks?: boolean
  loadFilterLockSuggestions?: () => Promise<string[]>
  filterLockLabels?: ReportFilterLockLabels
  // Reports are approved before they go out (RW-372; see ReportBuilder's enableApproval), under approverName, the
  // signed-in user's name. Templates, and reports started from them, start as drafts. Off by default.
  enableApproval?: boolean
  approverName?: string
  // Images, and a cover edited on its page, in every report and template (RW-391; see ReportBuilder's
  // enableCoverAndImages), with userName the signed-in user's name. Off by default.
  enableCoverAndImages?: boolean
  userName?: string
  // With enableFilterLocks: the most reports one batch from a template may make (a report for each household), so it
  // can differ by role; null for no limit. 50 by default (RW-371).
  batchLimit?: number | null
  // Told when a batch of reports starts (true) and once it's over (false): ask before leaving while one runs.
  onBatchRunningChange?: (running: boolean) => void
  // A tile's own project's authentication (multi-project dashboards), for each report's ReportBuilder (a template's
  // preview and editor too) and for the dashboard tiles pickers: a tile on another project is asked with that project's
  // token, as on its dashboard. onTileAuthExpired(projectId) is called when a tile in a tiles picker has that token
  // turned away (401), for the host to get a new one; the tile then tries again with it.
  getAuthenticationForProject?: (projectId: string | number) => Authentication | undefined
  onTileAuthExpired?: (projectId: string | number) => void
  // Passed on to each report's ReportBuilder.
  branding?: ReportBranding
  enableBranding?: boolean
  canEditBranding?: boolean
  enableDataBlocks?: boolean
  enableAnalysis?: boolean
  enableRunReport?: boolean
  fontStylesheetUrl?: string | null
  onRunComplete?: (summary: ReportRunSummary) => void
  onErrorCallback?: (error: any) => void
  className?: string
}

export declare class Reports extends React.Component<ReportsProps> {
  // Saves everything waiting, now (before signing out, say); keepalive when the page is going away. Resolves with
  // whether each report reached the server.
  flushAll(options?: { keepalive?: boolean }): Promise<boolean[]>
  // Whether any report has edits AutoQL doesn't have yet.
  hasUnsavedChanges(): boolean
  // Saves the report shown, now.
  saveNow(): void
  // Whether a batch of reports is being made from a template here (RW-371).
  isBatchRunning(): boolean
  // Stops it: the reports under way are finished, and no more are started.
  stopBatch(): void
  // Lists the reports again.
  reload(): void
}

// What a toolbar's custom option hands its callback: the answer's payload, and from react-autoql's toolbars a
// capture of what it shows now.
export interface ReportToolbarOptionData {
  query?: string
  tileKey?: string | number
  dashboardId?: string | number
  [key: string]: unknown
}

export interface ReportToolbarOptionExtra {
  captureForReport?: (options?: { maxTableRows?: number; maxChartRows?: number }) => ReportCaptureResult
}

// The Data block "Add to Report…" adds: the answer or tile as it's shown now, and where it came from (the tile,
// when there is one, else the question). A message to show when it can't be kept. An answer asked with a filter lock
// brings it (sessionFilterLocks), for AddToReportDialog.
export declare function captureReportBlock(options: {
  data: ReportToolbarOptionData | null | undefined
  extra: ReportToolbarOptionExtra | null | undefined
  dashboard?: { id: string; name?: string; tiles?: DashboardTile[] } | null
}): { ok: true; block: ReportDataBlock; sessionFilterLocks?: ReportFilterLock[] } | { ok: false; message: string }

export interface AddToReportDialogProps {
  authentication?: Authentication
  // The block to add at the end of the chosen report (captureReportBlock).
  block: ReportBlock
  // The lock the answer was asked with (captureReportBlock): a new report made for the block is for it too. A report
  // the block is added to keeps its own.
  sessionFilterLocks?: ReportFilterLock[]
  onClose: () => void
  // After it's added (before onClose): which report, and whether it was made for this.
  onAdded?: (added: { id: string; title: string; created: boolean }) => void
  // With Reports' enableApproval: a report chosen that's approved says adding to it returns it to draft.
  enableApproval?: boolean
}

// "Add to Report…": adds a block to the end of one of the user's reports, or to a new one.
export declare class AddToReportDialog extends React.Component<AddToReportDialogProps> {}

// ─── Push notifications ───────────────────────────────────────────────────────

export type PushNotificationStatus = 'unsupported' | 'checking' | 'on' | 'off' | 'blocked'

export declare const PUSH_NOTIFICATION_STATUS: {
  UNSUPPORTED: 'unsupported'
  CHECKING: 'checking'
  ON: 'on'
  OFF: 'off'
  BLOCKED: 'blocked'
}

export interface PushNotificationsProviderProps {
  authentication?: Authentication
  /** Where the app serves push-sw.js. Defaults to '/push-sw.js'. Pass null when the app's own service worker imports it. */
  serviceWorkerUrl?: string | null
  /** Service worker scope. Defaults to the scope of the current page. */
  scope?: string
  /** Called with the notification's URL when the user clicks a notification. Defaults to a full page load. */
  onNotificationClick?: (url: string, data: PushMessageData) => void
  /** Called when an alert arrives while the app is open. */
  onPushReceived?: (data: PushMessageData) => void
  children?: React.ReactNode
}

export interface UsePushNotificationsResult {
  isSupported: boolean
  status: PushNotificationStatus
  isEnabled: boolean
  isBusy: boolean
  error: unknown
  /** Asks for permission if needed and subscribes. Call it from a click. Resolves true when push is on. */
  enable: () => Promise<boolean>
  /** Unsubscribes this browser. Call it on logout too. */
  disable: () => Promise<void>
  /** Saves this browser's subscription to the server again. */
  sync: () => Promise<void>
}

export interface PushNotificationsToggleProps {
  label?: string
  description?: string
  blockedMessage?: string
  errorMessage?: string
  className?: string
}

export declare const PushNotificationsProvider: React.FC<PushNotificationsProviderProps>
export declare function usePushNotifications(): UsePushNotificationsResult
export declare const PushNotificationsToggle: React.FC<PushNotificationsToggleProps>

// ─── Miscellaneous components ─────────────────────────────────────────────────

export declare const Icon: React.FC<{ type: string; className?: string; [key: string]: any }>
export declare const LoadingDots: React.FC<{ [key: string]: any }>

export declare const DataAlerts: React.ComponentType<any>
export declare const DataAlertsTabbed: React.ComponentType<any>
export declare const DataAlertsList: React.ComponentType<any>
export declare const DataAlertRow: React.ComponentType<any>
export declare const DataAlertModal: React.ComponentType<any>
export declare const DataAlertDeleteDialog: React.ComponentType<any>
export declare const DataAlertListItem: React.ComponentType<any>
export declare const CustomFilteredAlertModal: React.ComponentType<any>

/**
 * Combines two saved data alerts into one composite alert that notifies when the same value
 * (a household, an account...) shows up in both. Saved through the end-user data alerts API.
 */
export interface CombinedAlertModalProps {
  authentication?: Authentication
  dataFormatting?: DataFormatting
  isVisible?: boolean
  /** A saved combined alert to edit. */
  currentDataAlert?: any
  /** Fills in the first alert, e.g. from an alert's "Combine with…" action. */
  initialDataAlert?: any
  /** Alerts the user can choose from. When left out, the user's own alerts are fetched. */
  dataAlerts?: any[]
  onSave?: (response?: any) => void
  onClose?: () => void
  onOpened?: () => void
  onClosed?: () => void
  onErrorCallback?: (message?: string) => void
  onSuccessAlert?: (message?: string) => void
}
export declare const CombinedAlertModal: React.ComponentType<CombinedAlertModalProps>

export interface CombinedAlertJoinColumnPair {
  key: string
  columnA: any
  columnB: any
  label: string
  /** undefined when either result has no rows to judge by */
  isUnique?: boolean
  hasOverlap: boolean
  score: number
}
/** A composite alert: a custom filtered alert or a combined alert. */
export declare function isCompositeAlert(dataAlert: any): boolean
/** A composite whose terms are all saved alerts, as opposed to a custom filtered alert. */
export declare function isChainedCompositeAlert(dataAlert: any): boolean
export declare function getSuggestedJoinColumnPairs(
  queryResponseA: any,
  queryResponseB: any,
  options?: { keepKey?: string },
): CombinedAlertJoinColumnPair[]
export declare function getIntersectionPreview(
  queryResponseA: any,
  queryResponseB: any,
  pair?: CombinedAlertJoinColumnPair,
): { columns: any[]; rows: any[][]; matchCount: number; rowCountA: number; rowCountB: number }
export declare function buildCombinedAlert(args: {
  firstAlert: any
  secondAlert: any
  pair: CombinedAlertJoinColumnPair
  title: string
  message?: string
  currentDataAlert?: any
}): any
export declare function parseCombinedAlert(dataAlert: any): {
  firstAlertId: string
  secondAlertId: string
  firstProjectId?: string
  secondProjectId?: string
  firstJoinColumn?: string
  secondJoinColumn?: string
} | null
export declare const ScheduleBuilder: React.ComponentType<any>
export declare const ConditionBuilder: React.ComponentType<any>
export declare const NotificationIcon: React.ComponentType<any>
export declare const NotificationFeed: React.ComponentType<any>
export declare const NotificationItem: React.ComponentType<any>
export declare const JoinColumnSelectionTable: React.ComponentType<any>
export declare const SelectableTable: React.ComponentType<any>
export declare const ExpressionBuilder: React.ComponentType<any>
export declare const ChatContent: React.ComponentType<any>
export declare const AppearanceSection: React.ComponentType<any>
export declare const SlicerChip: React.ComponentType<any>
export declare const FilterLockPopover: React.ComponentType<any>
export declare const ReverseTranslation: React.ComponentType<any>
export declare const SpeechToTextButton: React.ComponentType<any>
export declare const ExploreQueries: React.ComponentType<any>
export declare const VizToolbar: React.ComponentType<any>
export declare const OptionsToolbar: React.ComponentType<any>
export declare const ShareQueryModal: React.ComponentType<any>
export declare const EmailChipInput: React.ComponentType<any>
