import React from 'react'
import axios from 'axios'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import _isEqual from 'lodash.isequal'
import _isEmpty from 'lodash.isempty'
import _cloneDeep from 'lodash.clonedeep'
import dayjs from '../../js/dayjsWithPlugins'

import { TOOLTIP_COPY_TEXTS } from '../../js/Constants'
import { uniqueValues } from '../../js/arrayUtils'
import { cloneResponseSharingRows, getPinnedQueryId } from '../../js/responseUtils'
import { arePropsEqualByIdentity } from '../../js/propsEqual'
import {
  FOLLOW_ON_FILTERS_DEBOUNCE_MS,
  formatFiltersForFollowOn,
  getFollowOnFilterKey,
} from '../../js/followOnFilters'

import {
  AggTypes,
  sendSuggestion,
  runDrilldown,
  runQueryOnly,
  getSupportedDisplayTypes,
  getNumberColumnIndices,
  isDisplayTypeValid,
  getDefaultDisplayType,
  formatElement,
  getGroupBysFromPivotTable,
  getGroupBysFromTable,
  isTableType,
  isChartType,
  areAllColumnsHidden,
  sortDataByDate,
  sortDataByColumn,
  filterDataByColumn,
  dateSortFn,
  getDayJSObj,
  getNumberOfGroupables,
  deepEqual,
  isSingleValueResponse,
  removeElementAtIndex,
  isListQuery,
  GENERAL_QUERY_ERROR,
  REQUEST_CANCELLED_ERROR,
  isColumnNumberType,
  getDateColumnIndex,
  getStringColumnIndices,
  isAggregation,
  isColumnDateType,
  isColumnStringType,
  getColumnTypeAmounts,
  MONTH_NAMES,
  DEFAULT_DATA_PAGE_SIZE,
  MAX_DATA_PAGE_SIZE,
  CHART_TYPES,
  DATE_ONLY_CHART_TYPES,
  MAX_LEGEND_LABELS,
  getColumnDateRanges,
  getFilterPrecision,
  getPrecisionForDayJS,
  dataFormattingDefault,
  autoQLConfigDefault,
  authenticationDefault,
  getAuthentication,
  getDataFormatting,
  getAutoQLConfig,
  isDataLimited,
  MAX_CHART_ELEMENTS,
  formatAdditionalSelectColumn,
  ColumnTypes,
  isColumnIndexConfigValid,
  isDrilldown,
  CustomColumnTypes,
  formatFiltersForTabulator,
  formatSortersForTabulator,
  DisplayTypes,
  createFilterFunction,
  extractOperatorFromValue,
  setQueryMetadata,
} from 'autoql-fe-utils'

import { Icon } from '../Icon'
import { Tooltip } from '../Tooltip'
import { ChataTable } from '../ChataTable'
import { AddColumnBtn } from '../AddColumnBtn'
import CustomColumnModal from '../AddColumnBtn/CustomColumnModal'
import { ChataChart } from '../Charts/ChataChart'
import { isRowInPeriod } from '../Charts/TimeAnimation/timeAnimationHelpers'
import { ReverseTranslation } from '../ReverseTranslation'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'
import { QueryValidationMessage } from '../QueryValidationMessage'
import { DataTruncatedNotice } from '../DataTruncatedNotice'
import {
  PIVOT_OTHER_COLUMN_NAME,
  naturalCompare,
  isOrdinalPivotHeader,
  getPivotColumnMagnitudes,
  selectPivotColumnHeaders,
  canAggregateIntoOther,
} from './pivotUtils'
import {
  SPLIT_SERIES_COUNT,
  buildSplitSeriesData,
  getSplitSeriesColumnIndices,
  getSplitSeriesValueTitle,
  supportsSplitSeriesDisplayType,
} from './splitSeriesUtils'
import { featureToggles, isDisplayTypeEnabled } from '../../js/featureToggles'
import {
  VALUE_ACTION_LINK_CLASS,
  buildValueActionUrl,
  getValueAction,
  getValueActionTooltip,
  hasValueActionCallback,
  hasValueActionValue,
  runValueActionCallback,
} from '../../js/valueActions'

import { withTheme } from '../../theme'
import { dataFormattingType, autoQLConfigType, authenticationType, valueActionCallbacksType } from '../../props/types'

import './QueryOutput.scss'

// Props whose weight makes deep-comparing them the expensive part of an update, and
// whose identity is the honest signal anyway: the response is held in ChatContent's
// state and replaced wholesale rather than edited, and the rest are arrays built once
// alongside it. See arePropsEqualByIdentity for why this matters on a tab switch.
const OUTPUT_IDENTITY_PROPS = new Set([
  'queryResponse',
  'originalQueryResponse',
  'appliedFilters',
  'drilldownFilters',
  'queryFilters',
  'subjects',
])

export class QueryOutput extends React.Component {
  constructor(props) {
    super(props)
    this.minWidth = props.minWidth || 400
    const isChart = typeof isChartType === 'function' && isChartType(this.getDisplayTypeFromInitial(props))
    this.minHeight = 300
    this.resizeMultiplier = props.resizeMultiplier || 1.5
    this.COMPONENT_KEY = uuid()
    this.QUERY_VALIDATION_KEY = uuid()
    this.TOOLTIP_ID = `react-autoql-query-output-tooltip-${this.COMPONENT_KEY}`
    this.CHART_TOOLTIP_ID = `react-autoql-query-output-chart-tooltip-${this.COMPONENT_KEY}`
    this.ALLOW_NUMERIC_STRING_COLUMNS = true
    this.MAX_PIVOT_TABLE_COLUMNS = 100

    this.originalLegendState = {
      hiddenLegendLabels: [],
      isEditing: false,
    }

    // Ref to store latest column overrides for synchronous access in applyColumnOverrides
    this.latestColumnOverrides = props.initialTableConfigs?.columnOverrides || {}
    // Client-side column visibility map: { [columnName]: boolean }, set once at construction.
    // Copied (not referenced) since this map is mutated in place in updateColumns, and the
    // source object may be a frozen/shared dashboard tile config.
    this.initialColumnVisibility = { ...(props.initialTableConfigs?.columnVisibility || {}) }
    // WeakMap to track contextmenu handlers per cell element — prevents duplicate listeners on re-render
    this.cellContextMenuHandlers = new WeakMap()
    // Circuit breaker: counts consecutive config-correction attempts since last new query response.
    // Resets to 0 whenever a fresh query result arrives. Capped at 3 to break loops caused by
    // corrupted saved dataConfig that setTableConfig cannot repair.
    this._consecutiveConfigResets = 0
    // User-dragged column order (names), reapplied on every column rebuild; seeded from the tile config.
    this.columnOrder = props.initialColumnOrder || undefined
    // Frozen column names, matched by name (not index) so they can't collide with an unrelated column.
    this.initialFrozenColumns = props.initialFrozenColumns || []

    let response = props.queryResponse
    this.queryResponse = cloneResponseSharingRows(response)
    this.columnDateRanges = getColumnDateRanges(response)
    this.queryID = this.queryResponse?.data?.data?.query_id
    this.interpretation = this.queryResponse?.data?.data?.parsed_interpretation
    this.tableParams = {
      sort: props?.initialTableParams?.sort || [],
      filter: props?.initialTableParams?.filter || [],
      page: 1,
    }
    this.tableID = uuid()
    this.wasFiltering = props.initialIsFiltering
    this.pivotTableID = uuid()
    this.initialSupportedDisplayTypes = this.getCurrentSupportedDisplayTypes()
    this.isOriginalData = true
    this.renderComplete = false
    this.hasCalledInitialTableConfigChange = false
    this.hasUserSelectedStringAxis = false

    const additionalSelects = this.getAdditionalSelectsFromResponse(this.queryResponse)
    const columns = this.formatColumnsForTable(
      this.queryResponse?.data?.data?.columns,
      additionalSelects,
      props.initialAggConfig,
    )
    const customColumnSelects = this.getUpdatedCustomColumnSelects(additionalSelects, columns)

    // Supported display types may have changed after initial data generation
    this.initialSupportedDisplayTypes = this.getCurrentSupportedDisplayTypes()

    const displayType = this.getDisplayTypeFromInitial(props)

    // Set initial config if needed
    // If this config causes errors, it will be reset when the error occurs
    if (props.initialTableConfigs?.tableConfig) {
      const isValid = this.isTableConfigValid(props.initialTableConfigs?.tableConfig, columns, displayType)

      if (isValid) {
        const { tableConfig } = props.initialTableConfigs
        this.tableConfig = _cloneDeep(tableConfig)
      }
    }

    this.generateAllData()

    try {
      const initial = props?.initialFormattedTableParams ?? {}
      const feReq = this.queryResponse?.data?.data?.fe_req ?? {}

      const filters =
        Array.isArray(initial.filters) && initial.filters.length
          ? initial.filters
          : Array.isArray(feReq.filters)
          ? feReq.filters
          : []

      const sorters =
        Array.isArray(initial.sorters) && initial.sorters.length
          ? initial.sorters
          : Array.isArray(feReq.orders)
          ? feReq.orders.map((o) => ({ field: o.name, dir: o.sort?.toLowerCase() || 'asc' }))
          : []

      if (filters.length) this.tableParams.filter = formatFiltersForTabulator(filters, columns)
      if (sorters.length) this.tableParams.sort = formatSortersForTabulator(sorters, columns)

      this.formattedTableParams = { filters, sorters }
    } catch (err) {
      this.formattedTableParams = { filters: [], sorters: [] }
    }

    // The filter state the backend last recorded for this answer's follow-on context.
    // Whatever the answer arrived with is already known to it.
    this.lastFollowOnFilterKey = getFollowOnFilterKey(this.formattedTableParams.filters)

    // Filters that arrived with the query itself — fe_req, a drilldown, or a saved tile config —
    // captured once the seeding above has finished. These are not the user narrowing a table down,
    // so anything matching this baseline must not count as "the user applied a filter".
    this.captureQueryFilterBaseline(columns)

    this.formattedLockedFilters = this.formatLockedFilters(props.lockedFilters, columns)

    this.DEFAULT_TABLE_PAGE_SIZE = 100
    this.shouldEnableResize = props.enableResizing && isChart
    this.state = {
      displayType,
      aggConfig: props.initialAggConfig,
      supportedDisplayTypes: this.initialSupportedDisplayTypes,
      columns,
      selectedSuggestion: props.defaultSelectedSuggestion,
      columnChangeCount: 0,
      chartID: uuid(),
      customColumnSelects: customColumnSelects || [],
      height: props.height || `${this.minHeight}px`,
      isResizing: false,
      resizeStartY: 0,
      resizeStartHeight: 0,
      isResizable: this.shouldEnableResize,
      hiddenLegendLabels: [],
      hiddenSplitSeriesKeys: [],
      legendStateByChart: {},
      originalLegendState: this.originalLegendState,
      networkColumnConfig: props.initialNetworkColumnConfig || null,
      legendFilterConfig: props.legendFilterConfig || null,
      axisSorts: props.initialAxisSorts || {}, // Track sort state for each axis by column index
      columnOverrides: props.initialTableConfigs?.columnOverrides || {}, // Store date precision overrides
      chartControls: props.initialChartControls || {},
      showCustomColumnModal: false,
      activeCustomColumn: undefined,
      isAddingColumn: false,
      // Restoring truncated rows. `isDataRestored` is local to this mount; the caller
      // records it on the message too, which is what makes it outlast a remount.
      isRestoringData: false,
      isDataRestored: false,
      restoreError: null,
    }
    this.updateMaxConstraints()
  }

  handleChartControlsChange = (chartControls) => {
    const prevSource = this.state?.chartControls?.dataSource
    const nextSource = chartControls?.dataSource
    const shouldRegeneratePivot = !!(prevSource && nextSource && prevSource !== nextSource && nextSource === 'pivoted')
    const regeneratePivotIfNeeded = () => {
      if (shouldRegeneratePivot && this.potentiallySupportsPivot()) {
        try {
          this.generatePivotData({ isFirstGeneration: true, dataChanged: true })
        } catch (error) {
          console.error('Failed to regenerate pivot data after data source switch:', error)
        }
      }
    }

    // When toggling pivoted/raw, reset series visibility and legend hidden state.
    // Raw/pivoted should start from a clean visibility slate.
    if (prevSource && nextSource && prevSource !== nextSource) {
      const unhideAllSeries = (columns = []) => {
        if (!Array.isArray(columns) || !columns.length) return columns
        return columns.map((col) => {
          if (!col?.isSeriesHidden) return col
          return { ...col, isSeriesHidden: false }
        })
      }

      if (this.pivotTableColumns?.length) {
        this.pivotTableColumns = unhideAllSeries(this.pivotTableColumns)
      }

      if (this.state?.columns?.length) {
        const nextColumns = unhideAllSeries(this.state.columns)
        if (this._isMounted) {
          this.setState(
            {
              chartControls: chartControls || {},
              columns: nextColumns,
              hiddenLegendLabels: [],
            },
            regeneratePivotIfNeeded,
          )
        }
      } else if (this._isMounted) {
        this.setState({ chartControls: chartControls || {}, hiddenLegendLabels: [] }, regeneratePivotIfNeeded)
      } else {
        regeneratePivotIfNeeded()
      }
    } else if (this._isMounted) {
      // Always update immediately so standalone QueryOutput reacts without needing a parent to persist chartControls.
      this.setState({ chartControls: chartControls || {} })
    }

    // Also forward to consumer if provided (e.g. DashboardTile persists this in the tile config)
    this.props.onChartControlsChange?.(chartControls)
  }

  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    initialTableConfigs: PropTypes.shape({
      tableConfig: PropTypes.shape({}),
      pivotTableConfig: PropTypes.shape({}),
      columnOverrides: PropTypes.object,
    }),
    initialAggConfig: PropTypes.shape({}),

    queryResponse: PropTypes.shape({
      data: PropTypes.shape({
        data: PropTypes.object,
      }),
    }),
    // Pins drilldowns to this id, since a cached-refresh response can carry a different query_id for the same query
    queryId: PropTypes.string,
    // The chat session (AutoQL-Session-ID) this answer was asked in. When set, table filters
    // are recorded on the query so the session's next follow-on query knows about them.
    querySessionId: PropTypes.string,
    onSuggestionClick: PropTypes.func,
    initialDisplayType: PropTypes.string,
    // Set once this answer's rows have been dropped to a preview to save memory. Holds
    // the true row count, which is all that is needed to describe what is missing and
    // to keep deciding display types against the real size of the result.
    dataTruncated: PropTypes.shape({
      droppedRowCount: PropTypes.number,
      wasDataLimited: PropTypes.bool,
    }),
    // Called with the full response after a restore, so the caller can keep the rows.
    onRestoreData: PropTypes.func,
    // Called with the current response whenever the columns change under it - a custom
    // column added, columns shown or hidden - so the caller's copy does not go stale.
    onResponseUpdate: PropTypes.func,
    onQueryValidationSelectOption: PropTypes.func,
    autoSelectQueryValidationSuggestion: PropTypes.bool,
    queryValidationSelections: PropTypes.arrayOf(PropTypes.shape({})),
    renderSuggestionsAsDropdown: PropTypes.bool,
    defaultSelectedSuggestion: PropTypes.string,
    reverseTranslationPlacement: PropTypes.string,
    reverseTranslationCompact: PropTypes.bool,
    activeChartElementKey: PropTypes.string,
    preferredDisplayType: PropTypes.string,
    isResizing: PropTypes.bool,
    enableDynamicCharting: PropTypes.bool,
    // Whether a failed re-run of this query may fall back to related queries
    // instead of an error. See ChatContent for the full description.
    enableQuerySuggestions: PropTypes.bool,
    onTableConfigChange: PropTypes.func,
    onAggConfigChange: PropTypes.func,
    initialNetworkColumnConfig: PropTypes.shape({
      sourceColumnIndex: PropTypes.number,
      targetColumnIndex: PropTypes.number,
      weightColumnIndex: PropTypes.number,
    }),
    onNetworkColumnChange: PropTypes.func,
    legendFilterConfig: PropTypes.shape({
      filteredOutLabels: PropTypes.arrayOf(PropTypes.string),
    }),
    onLegendFilterChange: PropTypes.func,
    initialAxisSorts: PropTypes.object,
    onAxisSortChange: PropTypes.func,
    initialColumnOrder: PropTypes.arrayOf(PropTypes.string),
    onColumnOrderChange: PropTypes.func,
    initialFrozenColumns: PropTypes.arrayOf(PropTypes.string),
    onFrozenColumnsChange: PropTypes.func,
    onNoneOfTheseClick: PropTypes.func,
    autoChartAggregations: PropTypes.bool,
    onRTValueLabelClick: PropTypes.func,
    isTaskModule: PropTypes.bool,
    onDrilldownStart: PropTypes.func,
    onDrilldownEnd: PropTypes.func,
    // Runs a drilldown on the clicked group-bys ({ groupBys, pageSize, tableFilters, columnName }, columnName being the
    // clicked value column) and resolves with its answer, in place of drilling into this answer's query. For answers
    // made in the browser, such as a combined dashboard tile's, which drills into each source the clicked row comes
    // from. A drilldown by filter is then made from this answer's own rows (drillIntoRowsInBrowser).
    drilldownFn: PropTypes.func,
    enableTableSorting: PropTypes.bool,
    showSingleValueResponseTitle: PropTypes.bool,
    allowColumnAddition: PropTypes.bool,
    onErrorCallback: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    showQueryInterpretation: PropTypes.bool,
    useInfiniteScroll: PropTypes.bool,
    subjects: PropTypes.arrayOf(PropTypes.shape({})),

    mutable: PropTypes.bool,
    showSuggestionPrefix: PropTypes.bool,
    onDisplayTypeChange: PropTypes.func,
    onColumnChange: PropTypes.func,
    shouldRender: PropTypes.bool,
    dataPageSize: PropTypes.number,
    onPageSizeChange: PropTypes.func,
    allowDisplayTypeChange: PropTypes.bool,
    onMount: PropTypes.func,
    onBucketSizeChange: PropTypes.func,
    bucketSize: PropTypes.number,
    enableCyclicalDates: PropTypes.bool,
    onNewData: PropTypes.func,
    onCustomColumnUpdate: PropTypes.func,
    enableTableContextMenu: PropTypes.bool,
    initialFormattedTableParams: PropTypes.shape({}),
    onUpdateFilterResponse: PropTypes.func,
    enableResizing: PropTypes.bool,
    isEditing: PropTypes.bool,
    isDashboardEditing: PropTypes.bool,
    onNewQueryId: PropTypes.func,
    lockedFilters: PropTypes.arrayOf(PropTypes.shape({})),
    skipInitialFilters: PropTypes.bool,
    initialIsFiltering: PropTypes.bool,
    minHeight: PropTypes.number,
    maxHeight: PropTypes.number,
    resizeMultiplier: PropTypes.number,
    onResize: PropTypes.func,
    localRTFilterResponse: PropTypes.shape({}),
    enableCustomColumns: PropTypes.bool,
    disableAggregationMenu: PropTypes.bool,
    allowCustomColumnsOnDrilldown: PropTypes.bool,
    preferRegularTableInitialDisplayType: PropTypes.bool,
    drilldownFilters: PropTypes.arrayOf(PropTypes.shape({})),
    enableChartControls: PropTypes.bool,
    initialChartControls: PropTypes.shape({
      showAverageLine: PropTypes.bool,
      showRegressionLine: PropTypes.bool,
      treemapGroupColumnIndices: PropTypes.arrayOf(PropTypes.number),
      treemapValueColumnIndex: PropTypes.number,
      roseCategoryColumnIndex: PropTypes.number,
      roseValueColumnIndices: PropTypes.arrayOf(PropTypes.number),
      roseMode: PropTypes.oneOf(['values', 'measures']),
      roseMeasureColumnIndices: PropTypes.arrayOf(PropTypes.number),
      roseScale: PropTypes.oneOf(['normalized', 'minmax', 'linear', 'log']),
      timeAnimation: PropTypes.shape({
        columnIndex: PropTypes.number,
        grouping: PropTypes.string,
        speed: PropTypes.number,
        loop: PropTypes.bool,
        cumulative: PropTypes.bool,
      }),
      sankeyPathColumnIndices: PropTypes.arrayOf(PropTypes.number),
      sankeyValueColumnIndex: PropTypes.number,
      // Cutting a large network graph down: its largest nodes (null for all), and minimums
      // 0 (or null, saved before): every node
      networkMaxNodes: PropTypes.number,
      networkMinAmount: PropTypes.number,
      networkMinConnections: PropTypes.number,
      // Grouping each side of a network graph by a column (a side not grouped keeps its node column); false (or
      // null, saved before): not grouped
      networkGroupBy: PropTypes.oneOfType([
        PropTypes.oneOf([false]),
        PropTypes.shape({
          sourceColumnIndex: PropTypes.number,
          targetColumnIndex: PropTypes.number,
        }),
      ]),
      splitBy: PropTypes.shape({
        columnIndex: PropTypes.number,
        valueColumnIndex: PropTypes.number, // SPLIT_SERIES_COUNT for Count
      }),
    }),
    onChartControlsChange: PropTypes.func,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    initialTableConfigs: undefined,
    initialAggConfig: undefined,

    queryResponse: undefined,
    queryId: undefined,
    querySessionId: undefined,
    initialDisplayType: null,
    dataTruncated: undefined,
    onRestoreData: undefined,
    onSuggestionClick: undefined,
    autoSelectQueryValidationSuggestion: true,
    queryValidationSelections: undefined,
    renderSuggestionsAsDropdown: false,
    defaultSelectedSuggestion: undefined,
    reverseTranslationPlacement: 'bottom',
    reverseTranslationCompact: false,
    activeChartElementKey: undefined,
    useInfiniteScroll: undefined,
    isResizing: false,
    enableDynamicCharting: true,
    enableQuerySuggestions: false,
    onNoneOfTheseClick: undefined,
    initialAxisSorts: undefined,
    onAxisSortChange: undefined,
    initialColumnOrder: undefined,
    onColumnOrderChange: undefined,
    initialFrozenColumns: undefined,
    onFrozenColumnsChange: undefined,
    autoChartAggregations: true,
    showQueryInterpretation: false,
    isTaskModule: false,
    enableTableSorting: true,
    preferredDisplayType: undefined,
    onRTValueLabelClick: undefined,
    mutable: true,
    showSuggestionPrefix: true,
    shouldRender: true,
    dataPageSize: undefined,
    allowDisplayTypeChange: true,
    showSingleValueResponseTitle: false,
    bucketSize: undefined,
    allowColumnAddition: false,
    enableTableContextMenu: true,
    subjects: [],
    initialFormattedTableParams: undefined,
    isEditing: false,
    isDashboardEditing: false,
    skipInitialFilters: false,
    onTableConfigChange: () => {},
    onAggConfigChange: () => {},
    initialNetworkColumnConfig: undefined,
    onNetworkColumnChange: () => {},
    legendFilterConfig: undefined,
    onLegendFilterChange: () => {},
    onQueryValidationSelectOption: () => {},
    onErrorCallback: () => {},
    valueActionCallbacks: undefined,
    onDrilldownStart: () => {},
    onDrilldownEnd: () => {},
    onColumnChange: () => {},
    onPageSizeChange: () => {},
    onMount: () => {},
    onBucketSizeChange: () => {},
    onNewData: () => {},
    onCustomColumnUpdate: () => {},
    onUpdateFilterResponse: () => {},
    onTableParamsChange: () => {},
    enableResizing: false,
    minHeight: 300,
    maxHeight: undefined,
    resizeMultiplier: 1.5,
    onResize: () => {},
    localRTFilterResponse: undefined,
    enableCustomColumns: true,
    disableAggregationMenu: false,
    allowCustomColumnsOnDrilldown: false,
    preferRegularTableInitialDisplayType: true,
    drilldownFilters: undefined,
    enableChartControls: true,
    initialChartControls: {
      showAverageLine: false,
      showRegressionLine: false,
    },
    onChartControlsChange: () => {},
  }

  makeEmptyArrayShared(w, h, value) {
    const hasValue = arguments.length >= 3
    const cellValue = hasValue ? value : ''
    const arr = []
    for (let i = 0; i < h; i++) {
      arr[i] = []
      for (let j = 0; j < w; j++) {
        arr[i][j] = cellValue
      }
    }
    return arr
  }

  componentDidMount = () => {
    try {
      this._isMounted = true
      this.updateToolbars()
      this.props.onMount()

      // Not in the constructor: the parent records this in its own state, and setting state
      // on another component while this one is rendering is a React error.
      this.props.onDisplayTypeChange?.(this.state.displayType)

      if (this.shouldEnableResize) {
        // Only the window resize listener belongs here. The drag listeners are registered by
        // handleResizeStart and torn down by handleMouseUp, so registering them up front would
        // leave a document-level mousemove handler live for the life of every resizable chart.
        window.addEventListener('resize', this.handleWindowResize)
        this.updateMaxConstraints()
      }
      this.forceUpdate()
    } catch (error) {
      console.error(error)
    }
  }

  handleLegendVisibilityChange = (hiddenLabels) => {
    const currentType = this.state.displayType
    this.setState({
      hiddenLegendLabels: hiddenLabels,
      legendStateByChart: {
        ...this.state.legendStateByChart,
        [currentType]: hiddenLabels,
      },
    })
  }

  handleLegendClick = (label) => {
    const { hiddenLegendLabels, legendStateByChart, displayType } = this.state
    const isHidden = hiddenLegendLabels.includes(label)
    const newHiddenLabels = isHidden ? hiddenLegendLabels.filter((l) => l !== label) : [...hiddenLegendLabels, label]

    this.setState({
      hiddenLegendLabels: newHiddenLabels,
      legendStateByChart: {
        ...legendStateByChart,
        [displayType]: newHiddenLabels,
      },
    })
  }

  shouldComponentUpdate = (nextProps, nextState) => {
    if (!this.props.shouldRender && !nextProps.shouldRender) {
      return false
    }

    if (this.props.isResizing && nextProps.isResizing) {
      return false
    }

    if (!this.props.queryResponse && !this.queryResponse) {
      return false
    }

    return !arePropsEqualByIdentity(this.props, nextProps, OUTPUT_IDENTITY_PROPS) || !deepEqual(this.state, nextState)
  }

  componentDidUpdate = (prevProps, prevState) => {
    try {
      const newState = {}
      let shouldForceUpdate = false

      // Legend filters automatically start fresh for each query since the filter key includes queryID

      // When DM (or any parent) hides this component via shouldRender=false while a query is
      // in flight, shouldComponentUpdate blocks all re-renders so this.queryResponse (instance var)
      // never gets synced from props. When shouldRender flips back to true, catch up by re-initializing
      // from the current props.queryResponse if the instance var is stale.
      // Require prev === false so first mount (prev undefined) does not run DM-open-only logic.
      if (this.props.shouldRender && prevProps.shouldRender === false) {
        const propsHaveData = !!this.props.queryResponse?.data?.data
        const instanceVarIsStale = !this.queryResponse?.data?.data

        if (propsHaveData && instanceVarIsStale) {
          // Full re-init: sync instance var and rebuild columns + data as if freshly mounted
          const prevQueryID = this.queryID
          this.queryResponse = cloneResponseSharingRows(this.props.queryResponse)
          this.columnDateRanges = getColumnDateRanges(this.props.queryResponse)
          this.queryID = this.queryResponse?.data?.data?.query_id
          if (this.queryID && this.queryID !== prevQueryID) {
            this.hasUserSelectedStringAxis = false
            this.captureQueryFilterBaseline()
            this.setState({ hiddenSplitSeriesKeys: [] })
          }
          const additionalSelects = this.getAdditionalSelectsFromResponse(this.queryResponse)
          const newColumns = this.formatColumnsForTable(this.queryResponse?.data?.data?.columns, additionalSelects)
          this.resetTableConfig(newColumns)
          this.generateAllData()
          this.setState({ columns: newColumns })
        } else if (!this.tableData && this.shouldGenerateTableData()) {
          // generateAllData only mutates instance vars, so a render has to be forced to pick it up
          this.generateAllData()
          shouldForceUpdate = true
        }

        // Deliberately no remount of the table/chart here. The DM keeps its active page laid out while
        // closed, so Tabulator and the charts measured a real container on mount and their dimensions
        // are still valid. Remounting would reset table height and scroll position - the reason
        // reopening the DM used to jump.

        // A table whose answer arrived while this was off screen deferred its build
        // rather than size itself against a container with no height, and any window
        // resize in the meantime skipped its cell alignment rather than measure a
        // hidden table. Neither is visible to ChataTable, whose own `hidden` prop
        // never moved - so this is where it gets told.
        this.tableRef?.onBecameVisible()
        this.pivotTableRef?.onBecameVisible()
      }

      // Keep local chartControls in sync if consumer updates initialChartControls prop
      if (!deepEqual(this.props.initialChartControls, prevProps.initialChartControls)) {
        const nextControls = this.props.initialChartControls || {}
        // this.state can be temporarily undefined during certain error/unmount edge cases
        const currentControls = this.state?.chartControls || {}
        if (!deepEqual(nextControls, currentControls)) {
          newState.chartControls = nextControls
        }
      }

      if (this.state.displayType !== prevState.displayType) {
        const isChart = isChartType(this.state.displayType)
        const shouldEnableResize = this.props.enableResizing && isChart

        if (shouldEnableResize !== this.shouldEnableResize) {
          this.shouldEnableResize = shouldEnableResize

          if (shouldEnableResize) {
            window.addEventListener('resize', this.handleWindowResize)
            this.updateMaxConstraints()
          } else {
            window.removeEventListener('resize', this.handleWindowResize)
            // A resize in progress cannot continue once resizing is disabled.
            this.handleMouseUp()
          }

          this.setState({ isResizable: shouldEnableResize })
        }
      }

      if (this.state.isResizing !== prevState.isResizing) {
        if (!this.state.isResizing && prevState.isResizing) {
          setTimeout(() => {
            if (!this._isMounted) return
            this.refreshLayout()
          }, 50)
        }
      }

      if (this.props.lockedFilters !== prevProps.lockedFilters || this.state.columns !== prevState.columns) {
        this.formattedLockedFilters = this.formatLockedFilters(this.props.lockedFilters, this.state.columns)
      }

      // Resync from a parent-driven config change (e.g. tile reset) - otherwise these only get read once, in the constructor.
      if (this.props.initialColumnOrder !== prevProps.initialColumnOrder) {
        this.columnOrder = this.props.initialColumnOrder || undefined
      }
      if (this.props.initialFrozenColumns !== prevProps.initialFrozenColumns) {
        this.initialFrozenColumns = this.props.initialFrozenColumns || []
        this.setState((prevState) => ({
          columns: prevState.columns?.map((col) => ({ ...col, frozen: this.initialFrozenColumns.includes(col.name) })),
        }))
      }

      // Dashboard tiles signal edit mode via isDashboardEditing rather than isEditing, so check both.
      const wasEditing = prevProps.isEditing || prevProps.isDashboardEditing
      const isEditingNow = this.props.isEditing || this.props.isDashboardEditing
      if (wasEditing !== isEditingNow) {
        if (isEditingNow) {
          // Reset filters/sorters (otherwise only set on mount) so stale view-mode header filters don't leak into edit mode.
          this.formattedTableParams = {
            filters: this.props.initialFormattedTableParams?.filters || [],
            sorters: this.props.initialFormattedTableParams?.sorters || [],
          }
          // Reset this.tableParams too, otherwise stale view-mode sort/filter leaks into the edit-mode table.
          this.tableParams = {
            ...this.tableParams,
            sort: formatSortersForTabulator(this.formattedTableParams.sorters, this.state.columns),
            filter: formatFiltersForTabulator(this.formattedTableParams.filters, this.state.columns),
          }
          this.originalLegendState = {
            hiddenLegendLabels: [...this.state.hiddenLegendLabels],
            isEditing: true,
          }
        } else {
          this.setState({
            hiddenLegendLabels: this.originalLegendState.hiddenLegendLabels,
          })
        }
      }

      if (this.state.displayType !== prevState.displayType) {
        const { legendStateByChart } = this.state
        const updatedLegendStateByChart = {
          ...legendStateByChart,
          [prevState.displayType]: this.state.hiddenLegendLabels,
        }

        const newChartLegendState = updatedLegendStateByChart[this.state.displayType] || []

        this.setState(
          {
            hiddenLegendLabels: newChartLegendState,
            legendStateByChart: updatedLegendStateByChart,
          },
          () => {
            this.props.onDisplayTypeChange?.(this.state.displayType)
          },
        )

        // Preserve saved config while resolving number-column conflicts
        if (
          !this.hasError(this.queryResponse) &&
          this.state.columns?.length &&
          this._consecutiveConfigResets < 3 &&
          !this.isTableConfigValid(this.tableConfig, this.state.columns, this.state.displayType)
        ) {
          this._consecutiveConfigResets++
          this.setTableConfig()
        }
      }
      // If initial data config was changed here, tell the parent
      if (
        this.props.initialTableConfigs &&
        !_isEqual(this.props.initialTableConfigs, {
          tableConfig: this.tableConfig,
          pivotTableConfig: this.pivotTableConfig,
          columnOverrides: this.state.columnOverrides,
        }) &&
        this.props.onTableConfigChange &&
        !this.hasCalledInitialTableConfigChange
      ) {
        this.hasCalledInitialTableConfigChange = true
        this.onTableConfigChange()
      }

      if (!_isEqual(this.state.aggConfig, prevState.aggConfig)) {
        this.props.onAggConfigChange(this.state.aggConfig)
      }

      // If columns changed, regenerate data if necessary
      // If table filtered or columns changed, regenerate pivot data and supported display types
      // Using a count variable so it doesn't have to deep compare on every udpate
      const columnsChanged = this.state.columnChangeCount !== prevState.columnChangeCount
      if (columnsChanged) {
        this.wasFiltering = !!this.tableRef?.state.isFiltering
        this.tableID = uuid()
        const dataConfig = {
          tableConfig: this.tableConfig,
          pivotTableConfig: this.pivotTableConfig,
          // Must carry columnOverrides too — persisted wholesale, so omitting it drops existing overrides on save.
          columnOverrides: this.state.columnOverrides,
        }

        this.props.onColumnChange(
          this.queryResponse?.data?.data?.fe_req?.display_overrides,
          this.state.columns,
          this.queryResponse?.data?.data?.fe_req?.additional_selects,
          this.queryResponse,
          dataConfig,
          this.queryResponse?.data?.data?.fe_req?.session_filter_locks,
        )

        if (this.shouldGeneratePivotData()) {
          this.generatePivotData({
            isFirstGeneration: true,
            dataChanged: true,
          })
          shouldForceUpdate = true
        }

        const newSupportedDisplayTypes = this.getCurrentSupportedDisplayTypes()
        if (!_isEqual(newSupportedDisplayTypes, this.state.supportedDisplayTypes)) {
          newState.supportedDisplayTypes = newSupportedDisplayTypes
        } else {
          shouldForceUpdate = true
        }
      }

      if (
        !_isEqual(this.state.supportedDisplayTypes, prevState.supportedDisplayTypes) &&
        !this.isCurrentDisplayTypeValid()
      ) {
        newState.displayType = this.getUpdatedDefaultDisplayType('table')
      }

      setTimeout(() => {
        this.updateToolbars()
      }, 0)

      if (!_isEmpty(newState)) {
        this.setState(newState)
      } else if (shouldForceUpdate) {
        this.forceUpdate()
      }
    } catch (error) {
      console.error(error)
    }
  }

  formatLockedFilters = (lockedFilters, columns) =>
    lockedFilters?.length ? formatFiltersForTabulator(lockedFilters, columns) : lockedFilters

  componentWillUnmount = () => {
    this._isMounted = false
    this.sendFollowOnFilters()
    this.removeResizeListeners()
    this.clearResizeCursorStyles()
    window.removeEventListener('resize', this.handleWindowResize)
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout)
    }
  }

  updateMaxConstraints = () => {
    if (!this.props.enableResizing) return

    const windowWidth = window.innerWidth
    const windowHeight = window.innerHeight

    this.maxWidth = this.props.maxWidth || Math.floor(windowWidth * 0.9)
    this.maxHeight = this.props.maxHeight || Math.floor(windowHeight * 0.9)

    this.maxWidth = Math.max(this.maxWidth, this.minWidth)
    this.maxHeight = Math.max(this.maxHeight, this.minHeight)
  }

  handleWindowResize = () => {
    this.updateMaxConstraints()
  }
  // Listener add/remove are paired here so the two sets can't drift apart.
  //
  // A drag that ends outside the viewport never delivers `mouseup`, which leaves `isResizing`
  // stuck true — that keeps ChataChart's throttled refresh loop running and makes
  // ChataTable/ChatMessage short-circuit their renders. Two listeners cover that:
  //   - `mousemove` checks `e.buttons`, so a release that happened offscreen ends the resize the
  //     moment the pointer comes back.
  //   - `blur` ends it when the user releases offscreen and never returns (clicks another window).
  // Deliberately not `mouseleave`: it fires whenever the pointer crosses the viewport edge, so it
  // would cancel a resize the moment the user overshoots the window — which they routinely do when
  // dragging a handle to the bottom of the screen.
  addResizeListeners = () => {
    document.addEventListener('mousemove', this.handleMouseMove)
    document.addEventListener('mouseup', this.handleMouseUp)
    window.addEventListener('blur', this.handleMouseUp)
  }

  removeResizeListeners = () => {
    document.removeEventListener('mousemove', this.handleMouseMove)
    document.removeEventListener('mouseup', this.handleMouseUp)
    window.removeEventListener('blur', this.handleMouseUp)
  }

  clearResizeCursorStyles = () => {
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    document.body.style.webkitUserSelect = ''
    document.body.style.mozUserSelect = ''
    document.body.style.msUserSelect = ''
  }

  handleResizeStart = (e) => {
    if (!this.props.enableResizing) return

    e.preventDefault()
    this.updateMaxConstraints()

    const rect = this.responseContainerRef?.getBoundingClientRect()

    this.setState({
      isResizing: true,
      resizeStartY: e.clientY,
      resizeStartHeight: rect?.height || this.minHeight,
    })

    this.addResizeListeners()

    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'
    document.body.style.webkitUserSelect = 'none'
    document.body.style.mozUserSelect = 'none'
    document.body.style.msUserSelect = 'none'
  }

  handleMouseMove = (e) => {
    if (!this.state.isResizing || !this.props.enableResizing) return

    // The button was released while the pointer was outside the viewport, so the `mouseup` never
    // arrived. This is the first move since it came back — end the resize instead of jumping the
    // handle to a pointer that is no longer dragging.
    if (e.buttons === 0) {
      this.handleMouseUp()
      return
    }

    const deltaY = (e.clientY - this.state.resizeStartY) * this.resizeMultiplier
    const isChart = isChartType(this.state.displayType)
    const effectiveMinHeight = isChart ? this.minHeight : 80
    const newHeight = Math.min(this.maxHeight, Math.max(effectiveMinHeight, this.state.resizeStartHeight + deltaY))

    this.setState({
      height: `${newHeight}px`,
    })

    if (!this.resizeTimeout) {
      this.resizeTimeout = setTimeout(() => {
        this.refreshLayout()
        this.resizeTimeout = null
      }, 16)
    }

    this.props.onResize({ height: newHeight })
  }
  handleMouseUp = () => {
    // Only a resize we started has anything to clean up. Without this guard every unrelated mouseup
    // (or window blur) would reset the body cursor and userSelect, which in a host app may belong to
    // someone else entirely — another drag library, a global busy cursor, DataMessenger's own drawer
    // resize. componentWillUnmount clears them directly, so nothing is lost.
    if (!this.state.isResizing) {
      return
    }

    this.setState({ isResizing: false }, () => {
      this.refreshLayout()
    })

    this.removeResizeListeners()

    // Also resets `cursor`, which the previous inline cleanup left set to 'ns-resize' after every
    // resize — only componentWillUnmount ever cleared it.
    this.clearResizeCursorStyles()
  }

  refreshLayout = () => {
    if (this.chartRef) {
      this.chartRef?.adjustChartPosition()
    }

    // Only the table on screen. forceUpdate bypasses ChataTable's own skip for hidden tables,
    // and its render deep-clones the rows - this runs on every mouse move of a resize drag,
    // so each move was also cloning the data for the two tables hidden behind a chart.
    // A hidden table lays itself out when it is shown (ChataTable's hidden -> visible path).
    const { displayType } = this.state

    if (this.tableRef?._isMounted && displayType === 'table') {
      this.tableRef.forceUpdate()
    }

    if (this.pivotTableRef?._isMounted && displayType === 'pivot_table') {
      this.pivotTableRef.forceUpdate()
    }
  }

  onNetworkColumnChange = (networkColumnConfig) => {
    this.setState({ networkColumnConfig })
    // Call parent callback if provided
    if (this.props.onNetworkColumnChange) {
      this.props.onNetworkColumnChange(networkColumnConfig)
    }
  }

  onLegendFilterChange = (legendFilterConfigUpdate) => {
    // Merge the per-column filter update into existing state
    // legendFilterConfigUpdate is { [legendColumnIdentifier]: { filteredOutLabels: [...] } }
    const currentConfig = this.state.legendFilterConfig || {}
    const newConfig = { ...currentConfig, ...legendFilterConfigUpdate }
    this.setState({ legendFilterConfig: newConfig })
    // Call parent callback if provided
    if (this.props.onLegendFilterChange) {
      this.props.onLegendFilterChange(newConfig)
    }
  }

  onTableConfigChange = (initialized = true, columnOverridesOverride) => {
    const tableConfig = _cloneDeep(this.tableConfig)
    const pivotTableConfig = _cloneDeep(this.pivotTableConfig)
    const columnOverrides = columnOverridesOverride || this.state?.columnOverrides || {}

    this.props.onTableConfigChange({
      tableConfig: tableConfig,
      pivotTableConfig: pivotTableConfig,
      columnOverrides: _cloneDeep(columnOverrides),
    })
  }

  // Apply column overrides (type/precision) to columns for charts; uses ref to avoid stale state
  applyColumnOverrides = (columns, overridesOverride) => {
    const overrides = overridesOverride || this.latestColumnOverrides || this.state?.columnOverrides || {}

    if (!columns || !overrides || Object.keys(overrides).length === 0) {
      return columns
    }

    return columns.map((col) => {
      if (col?.index !== undefined) {
        const override = overrides[col.index]
        if (override) {
          return {
            ...col,
            type: override.type,
            precision: override.precision,
            isCyclical: override.isCyclical,
          }
        }
      }
      return col
    })
  }

  // Memoized so charts get the same columns array across re-renders. A new array on every render
  // would make charts rebuild everything derived from columns (eg. the treemap zoom resetting).
  getChartColumnsWithOverrides = (columns) => {
    const overrides = this.latestColumnOverrides
    const cached = this.chartColumnsCache
    if (cached?.columns === columns && cached?.overrides === overrides) {
      return cached.result
    }
    const result = this.applyColumnOverrides(columns)
    this.chartColumnsCache = { columns, overrides, result }
    return result
  }

  findDefaultNumberColumnIndex = (defaultAmountColumn) => {
    return this.tableConfig.allNumberColumnIndices?.find((index) => {
      return (
        isColumnNumberType(this.queryResponse.data.data.columns[index]) &&
        defaultAmountColumn?.length > 0 &&
        this.queryResponse.data.data.columns[index]?.name === defaultAmountColumn
      )
    })
  }

  getNumberColumnIndex = (foundIndex) => {
    return foundIndex
      ? foundIndex
      : this.tableConfig.numberColumnIndices.length > 0
      ? this.tableConfig.numberColumnIndices[0]
      : 0
  }

  checkAndUpdateTableConfigs = (displayType) => {
    // Check if table configs are still valid for new display type
    // Don't reset if there's an error response (timeout, service unavailable, etc.) to preserve saved config
    const columns = this.getColumns()
    const isTableConfigValid = this.isTableConfigValid(this.tableConfig, columns, displayType)

    if (!this.hasError(this.queryResponse) && !isTableConfigValid) {
      // Skip correction when there are no columns — setTableConfig cannot produce a valid result
      // without column data and would trigger onTableConfigChange with a broken config.
      if (!columns?.length) {
        return
      }

      // Circuit breaker: a corrupted tile config can cause repeated correction attempts if the
      // rebuilt config is still rejected. Cap at 3 attempts per query response to break the loop.
      if (this._consecutiveConfigResets >= 3) {
        console.warn(
          '[react-autoql] Tile config correction loop detected — skipping reset to prevent infinite loop. Check the saved dataConfig for this tile.',
        )
        return
      }

      const isDateOnlyChart = DATE_ONLY_CHART_TYPES.includes(displayType)
      const hasUserStringAxisSelection =
        this.hasUserSelectedStringAxis && this.isColumnIndexValid(this.tableConfig?.stringColumnIndex, columns)

      // When users switch to date-only charts after manually picking an axis, don't force-reset
      // tableConfig just to coerce the string axis back to a date column.
      if (!(isDateOnlyChart && hasUserStringAxisSelection)) {
        this._consecutiveConfigResets++
        this.setTableConfig()
      }
    }

    if (this.currentlySupportsPivot()) {
      const isPivotTableConfigValid = this.isTableConfigValid(
        this.pivotTableConfig,
        this.pivotTableColumns,
        displayType,
      )
      if (!isPivotTableConfigValid) {
        this.resetPivotTableConfig()
      }
    }
  }

  changeDisplayType = (displayType, callback) => {
    this.checkAndUpdateTableConfigs(displayType)
    this.setState({ displayType }, () => {
      if (typeof callback === CustomColumnTypes.FUNCTION) {
        callback()
      }
    })
  }

  displayTypeInvalidWarning = (displayType) => {
    console.warn(
      `Initial display type "${this.props.initialDisplayType}" provided is not valid for this dataset. Using ${
        displayType || this.state.displayType
      } instead.`,
    )
  }

  getAdditionalSelectsFromResponse = (response) => {
    return response?.data?.data?.fe_req?.additional_selects
  }

  getDisplayOverridesFromResponse = (response) => {
    return response?.data?.data?.fe_req?.display_overrides
  }

  normalizeSqlForOverrideMatch = (sql = '') => {
    try {
      let normalized = `${sql}`.toLowerCase().replace(/\s+/g, '')

      // Ignore explicit CAST wrappers when matching SQL expressions.
      let prev
      do {
        prev = normalized
        normalized = normalized.replace(/cast\(([^()]+?)as[a-z0-9_]+\)/g, '$1')
      } while (normalized !== prev)

      return normalized
    } catch (e) {
      return `${sql}`
    }
  }

  applyDisplayOverridesToResponse = (response, displayOverrides = []) => {
    if (!response?.data?.data || !Array.isArray(displayOverrides) || !displayOverrides.length) {
      return response
    }

    const nextResponse = _cloneDeep(response)
    const feReq = nextResponse?.data?.data?.fe_req || {}
    feReq.display_overrides = displayOverrides
    nextResponse.data.data.fe_req = feReq

    if (!Array.isArray(nextResponse?.data?.data?.columns)) {
      return nextResponse
    }

    const overridesBySql = {}
    displayOverrides.forEach((override) => {
      const key = this.normalizeSqlForOverrideMatch(override?.table_column)
      if (key) {
        overridesBySql[key] = override
      }
    })

    nextResponse.data.data.columns = nextResponse.data.data.columns.map((col) => {
      const normalizedName = this.normalizeSqlForOverrideMatch(col?.name)
      const match = overridesBySql[normalizedName]
      if (match?.english) {
        return {
          ...col,
          display_name: match.english,
        }
      }
      return col
    })

    return nextResponse
  }

  getDataLength = () => {
    // While the rows are a preview, answer with the size of the real result. Every
    // caller of this is deciding which display types the answer supports, and judging
    // that on ten rows would quietly move a message off the chart the user left it on -
    // then leave it there once the data came back. What the answer *is* hasn't changed;
    // only how much of it we are currently holding.
    if (this.isDataTruncated()) {
      return this.props.dataTruncated?.droppedRowCount ?? this.tableData?.length
    }

    return this.tableData?.length
  }

  getPivotDataLength = () => {
    return this.state?.visiblePivotRows ? this.state?.visiblePivotRows?.length : this.pivotTableData?.length
  }

  hasFiltersApplied = () => {
    return this.tableParams?.filter?.length > 0 || this.formattedTableParams?.filters?.length > 0
  }

  // Compares filters by column *name*, not by tabulator `field`. `field` is the stringified column
  // index (see formatColumnsForTable) and updateFilters() rewrites it on every column rebuild, so
  // adding a custom column or changing additional_selects shifts the indices under an unchanged set
  // of filters. Comparing the raw objects would then report a user filter where there is none.
  // Order is normalized away too — the same filters in a different order are the same filters.
  getFilterSignature = (filters, columns = this.state?.columns) => {
    return (filters ?? [])
      .map((filter) => {
        const column = columns?.find((col) => col?.field === filter?.field || col?.id === filter?.field)
        // Fall back to the raw field when the column can't be resolved, so an unresolvable filter
        // still registers as a filter rather than silently collapsing to a shared empty key.
        const key = column?.name ?? filter?.field
        return `${key}|${filter?.type ?? ''}|${JSON.stringify(filter?.value ?? null)}`
      })
      .sort()
  }

  captureQueryFilterBaseline = (columns = this.state?.columns) => {
    this.queryFilterBaseline = this.getFilterSignature(this.tableParams?.filter, columns)
  }

  // Distinct from hasFiltersApplied(), which is true for any filter at all — including the ones a
  // query carries in its own fe_req (drilldowns, locked filters, filters baked into the question).
  // Only a deviation from that baseline means the *user* narrowed the data down, and only that
  // should stop a table from collapsing into a single value, since only then is there filter UI to
  // strand them without.
  hasUserAppliedFilters = () => {
    return !_isEqual(this.getFilterSignature(this.tableParams?.filter), this.queryFilterBaseline ?? [])
  }

  // A single value query with no data can come back as rows: [], [[]] or [[null]]
  hasNoSingleValueData = (response) => {
    const rows = response?.data?.data?.rows
    if (!rows) {
      return false
    }

    if (!rows.length) {
      return true
    }

    return rows.length === 1 && (!rows[0]?.length || rows[0].every((value) => value === null || value === undefined))
  }

  // A single value query is an aggregation that resolves to one number, so the response carries
  // exactly one numerical column. Deliberately strict:
  //   - `columns.length === 1`, not "one visible column". A multi-column response the user has
  //     narrowed to a single visible column is still a table, and collapsing it to a single value
  //     would strip the column headers and filter UI they were using.
  //   - number type only. A one-column list query ("show me customer names") is not a single value
  //     query and must keep rendering as a table when it comes back empty.
  isSingleValueQuery = (columns) => {
    return columns?.length === 1 && isColumnNumberType(columns[0])
  }

  // isSingleValueResponse already handles rows: [[]] and rows: [[null]] — those come back as one
  // row and one column, so they are single value responses by its own definition. The only gap is
  // rows: [], which it accepts solely for reference ID 1.1.211 and otherwise leaves as an empty
  // one column table. Close that gap for any reference ID so an empty single value query renders
  // "No data found" rather than a one column table with no rows.
  isSingleValueOrEmptyResponse = (response = this.queryResponse ?? this.props.queryResponse) => {
    if (isSingleValueResponse(response)) {
      return true
    }

    // Never collapse a result the user filtered down themselves — replacing the table with
    // "No data found" would strip the filter UI they need to undo it.
    if (this.hasUserAppliedFilters()) {
      return false
    }

    return this.isSingleValueQuery(response?.data?.data?.columns) && this.hasNoSingleValueData(response)
  }

  getUpdatedDefaultDisplayType = (preferredDisplayType) => {
    if (this.isSingleValueOrEmptyResponse()) {
      return 'single-value'
    }

    const defaultDisplayType = getDefaultDisplayType(
      this.props.queryResponse,
      this.props.autoChartAggregations,
      this.getColumns(),
      this.getDataLength(),
      this.getPivotDataLength(),
      isDisplayTypeEnabled(preferredDisplayType) ? preferredDisplayType : undefined,
      this.getIsDataLimited(),
      this.props.preferRegularTableInitialDisplayType,
    )

    return isDisplayTypeEnabled(defaultDisplayType) ? defaultDisplayType : 'table'
  }

  getDisplayTypeFromInitial = (props) => {
    // Set the initial display type based on prop value, response, and supported display types
    // Start by setting the displayType to the provided initialDisplayType prop value
    let displayType = props.initialDisplayType
    const defaultDisplayType = this.getUpdatedDefaultDisplayType(this.props.preferredDisplayType)

    // If there's an error response, preserve the initialDisplayType if provided
    // Don't validate against error responses as they don't have valid data
    if (this.hasError(props.queryResponse)) {
      return displayType || defaultDisplayType
    }

    // If prop is not provided, use default display type
    if (!displayType) {
      displayType = defaultDisplayType
    }
    // If prop is provided, but it isn't supported by the dataset, use default display type
    else if (
      !isDisplayTypeEnabled(displayType) ||
      !isDisplayTypeValid(
        props.queryResponse,
        displayType,
        this.tableData?.length,
        this.pivotTableData?.length,
        this.getColumns(),
        this.getIsDataLimited(),
      )
    ) {
      displayType = defaultDisplayType
    }

    return displayType
  }

  hasError = (response) => {
    try {
      const referenceId = String(response?.data?.reference_id || '')
      const referenceIdNumber = Number(referenceId.split('.')[2])
      if (referenceIdNumber >= 200 && referenceIdNumber < 300) {
        return false
      }
    } catch (error) {
      console.error(error)
    }
    return true
  }

  getColumns = () => {
    if (this._isMounted) {
      return this.state.columns
    }

    return this.formatColumnsForTable(
      this.queryResponse?.data?.data?.columns,
      this.getAdditionalSelectsFromResponse(this.queryResponse),
      this.props.initialAggConfig,
    )
  }

  currentlySupportsCharts = () => {
    const chartDisplayTypes = this.getCurrentSupportedDisplayTypes().filter((displayType) =>
      CHART_TYPES.includes(displayType),
    )
    const supportsCharts = !!chartDisplayTypes?.length
    return supportsCharts
  }

  currentlySupportsPivot = () => {
    const currentDisplayTypes = this.getCurrentSupportedDisplayTypes()
    return currentDisplayTypes?.includes('pivot_table')
  }

  potentiallySupportsPivot = () => {
    const potentialDisplayTypes = this.getPotentialDisplayTypes()
    return potentialDisplayTypes?.includes('pivot_table')
  }

  potentiallySupportsDatePivot = () => {
    const columns = this.getColumns()
    return this.potentiallySupportsPivot() && getNumberOfGroupables(columns) === 1
  }

  // "Split by" a column: list queries only - grouped data already gets series from its pivot.
  // Everything here is resolved from the saved chartControls.splitBy each render, so a column
  // that disappears just turns the split off locally instead of rewriting the saved setting.
  getSplitSeriesConfig = (displayType = this.state?.displayType, columns = this.state?.columns) => {
    const unavailable = { isAvailable: false, isActive: false }

    if (!featureToggles.splitBy) {
      return unavailable
    }

    if (!columns?.length || !this.tableConfig || !supportsSplitSeriesDisplayType(displayType)) {
      return unavailable
    }

    if (!isListQuery(columns) || this.potentiallySupportsPivot()) {
      return unavailable
    }

    const stringColumnIndex = this.tableConfig.stringColumnIndex
    const eligibleColumnIndices = getSplitSeriesColumnIndices(columns, stringColumnIndex)
    if (!eligibleColumnIndices.length) {
      return unavailable
    }

    const saved = this.state?.chartControls?.splitBy
    const savedSplitIndex = saved?.columnIndex
    const splitColumnIndex = eligibleColumnIndices.includes(savedSplitIndex) ? savedSplitIndex : undefined

    // With several series on the y-axis there is nothing to split into: the chart already has its
    // series. A saved split still applies, since a split chart only ever has one value column.
    const selectedNumberColumnCount = (this.tableConfig.numberColumnIndices ?? []).filter(
      (index) => columns[index] && columns[index].is_visible !== false,
    ).length
    if (splitColumnIndex === undefined && selectedNumberColumnCount > 1) {
      return unavailable
    }

    const numberColumnIndices = columns.reduce((indices, column, index) => {
      if (column?.is_visible !== false && isColumnNumberType(column)) indices.push(index)
      return indices
    }, [])

    let valueColumnIndex = SPLIT_SERIES_COUNT
    if (saved?.valueColumnIndex !== SPLIT_SERIES_COUNT && numberColumnIndices.length) {
      const savedValueIndex = saved?.valueColumnIndex
      const currentNumberIndex = this.tableConfig.numberColumnIndex
      if (numberColumnIndices.includes(savedValueIndex)) {
        valueColumnIndex = savedValueIndex
      } else if (numberColumnIndices.includes(currentNumberIndex)) {
        valueColumnIndex = currentNumberIndex
      } else {
        valueColumnIndex = numberColumnIndices[0]
      }
    }

    // The x-axis column is offered in the legend selector too (picking it swaps the two), but only
    // when it could itself be a split column
    const xColumn = columns[stringColumnIndex]
    const canSwapWithXAxis =
      !!xColumn && xColumn.is_visible !== false && !isColumnNumberType(xColumn) && !isColumnDateType(xColumn)

    return {
      isAvailable: true,
      isActive: splitColumnIndex !== undefined,
      splitColumnIndex,
      valueColumnIndex,
      eligibleColumnIndices,
      selectableColumnIndices: canSwapWithXAxis
        ? [...eligibleColumnIndices, stringColumnIndex].sort((a, b) => a - b)
        : eligibleColumnIndices,
      numberColumnIndices,
      stringColumnIndex,
    }
  }

  getSplitSeriesData = (config, columns) => {
    const hiddenSeriesKeys = this.state.hiddenSplitSeriesKeys
    const cacheKey = {
      rows: this.tableData,
      columns,
      splitColumnIndex: config.splitColumnIndex,
      valueColumnIndex: config.valueColumnIndex,
      hiddenSeriesKeys,
      dataFormatting: this.props.dataFormatting,
    }

    const cached = this.splitSeriesCache
    const isCacheValid = cached && Object.keys(cacheKey).every((key) => cached.key[key] === cacheKey[key])
    if (isCacheValid) {
      return cached.result
    }

    const result = buildSplitSeriesData({
      rows: this.tableData,
      columns,
      splitColumnIndex: config.splitColumnIndex,
      valueColumnIndex: config.valueColumnIndex,
      hiddenSeriesKeys,
      dataFormatting: this.props.dataFormatting,
    })

    this.splitSeriesCache = { key: cacheKey, result }
    return result
  }

  saveSplitSeriesControls = (splitBy) => {
    this.splitSeriesCache = undefined
    const chartControls = { ...(this.state.chartControls || {}) }
    if (splitBy) {
      chartControls.splitBy = splitBy
    } else {
      delete chartControls.splitBy
    }

    this.setState({ hiddenLegendLabels: [], hiddenSplitSeriesKeys: [], chartID: uuid() })
    this.handleChartControlsChange(chartControls)
  }

  onSplitColumnChange = (columnIndex) => {
    const config = this.getSplitSeriesConfig()
    if (!config.isAvailable) {
      return
    }

    if (columnIndex === null || columnIndex === undefined) {
      this.saveSplitSeriesControls(undefined)
      return
    }

    // Picking the x-axis column from the legend swaps the two
    if (columnIndex === config.stringColumnIndex) {
      const previousSplitIndex = config.splitColumnIndex
      if (previousSplitIndex === undefined) {
        return
      }

      this.tableConfig.stringColumnIndex = previousSplitIndex
      this.hasUserSelectedStringAxis = true
      this.onTableConfigChange()
    }

    this.saveSplitSeriesControls({ columnIndex, valueColumnIndex: config.valueColumnIndex })
  }

  onSplitValueChange = (valueColumnIndex) => {
    const config = this.getSplitSeriesConfig()
    if (!config.isActive) {
      return
    }

    if (valueColumnIndex !== SPLIT_SERIES_COUNT) {
      this.tableConfig.numberColumnIndex = valueColumnIndex
      this.tableConfig.numberColumnIndices = [valueColumnIndex]
      this.onTableConfigChange()
    }

    this.saveSplitSeriesControls({ columnIndex: config.splitColumnIndex, valueColumnIndex })
  }

  toggleSplitSeriesVisibility = (seriesKey) => {
    this.setState(({ hiddenSplitSeriesKeys: hidden }) => ({
      hiddenSplitSeriesKeys: hidden.includes(seriesKey)
        ? hidden.filter((key) => key !== seriesKey)
        : [...hidden, seriesKey],
    }))
  }

  usePivotDataForChart = () => {
    // Network graphs, sankey diagrams and treemaps always use original data, never pivot data
    if (
      this.state?.displayType === DisplayTypes.NETWORK_GRAPH ||
      this.state?.displayType === DisplayTypes.SANKEY ||
      this.state?.displayType === DisplayTypes.TREEMAP ||
      this.state?.displayType === DisplayTypes.ROSE
    ) {
      return false
    }

    // Column line combo charts must use raw data (dual axis requires numberColumnIndices2 from raw columns)
    if (this.state?.displayType === DisplayTypes.COLUMN_LINE) {
      return false
    }

    const displayType = this.state?.displayType
    // Heatmaps and bubble charts should always use pivoted data when available
    const isHeatmapOrBubble = displayType === DisplayTypes.HEATMAP || displayType === DisplayTypes.BUBBLE

    // Respect explicit chart data source selection from chart controls.
    // Heatmap/bubble remain pivoted regardless of selection.
    // Note: this can be called during construction before this.state is initialized (e.g. from setTableConfig)
    const dataSource = this.state?.chartControls?.dataSource ?? this.props.initialChartControls?.dataSource
    const forcePivot = !isHeatmapOrBubble && dataSource === 'pivoted'
    const forceRaw = !isHeatmapOrBubble && dataSource === 'raw'
    const canPivot = this.potentiallySupportsPivot()

    // If user explicitly chose pivoted and the response supports pivoting, use pivot data.
    if (forcePivot && canPivot) {
      return true
    }

    // If user explicitly chose raw, or pivot is not supported for this response, use raw.
    if (forceRaw || !canPivot) {
      return false
    }

    // Otherwise, prefer pivoted data when available.
    return true
  }

  numberIndicesArraysOverlap = (tableConfig) => {
    return (
      tableConfig.numberColumnIndices.length &&
      tableConfig.numberColumnIndices2.length &&
      (tableConfig.numberColumnIndices.filter((index) => tableConfig.numberColumnIndices2.includes(index)).length ||
        tableConfig.numberColumnIndices2.filter((index) => tableConfig.numberColumnIndices.includes(index)).length)
    )
  }

  isTableConfigValid = (tableConfig, columns, displayType) => {
    return isColumnIndexConfigValid({
      response: this.queryResponse,
      columnIndexConfig: tableConfig ?? this.tableConfig,
      columns: columns ?? this.getColumns(),
      displayType: displayType ?? this.state?.displayType,
    })
  }

  updateFilters = (filters, prevColumns, newColumns) => {
    try {
      const newFilters = _cloneDeep(filters)
      for (let i = 0; i < filters?.length; i++) {
        const filterColumn = prevColumns?.find((col) => {
          return col?.field === filters[i]?.field
        })

        const newFilterColumn = newColumns?.find((col) => {
          return col?.name?.trim() === filterColumn?.name?.trim()
        })
        newFilters[i] = {
          ...filters[i],
          field: newFilterColumn?.field,
        }
      }

      this.tableParams.filter = newFilters
    } catch (error) {
      console.error(error)
    }
  }

  // `keepTableConfig` is for Restore: the answer is the same one with its rows back, so
  // the axes the user had (seeded from the message on mount) still apply. Every other
  // route has changed the columns and starts the config over.
  updateColumnsAndData = (response, { keepTableConfig = false } = {}) => {
    if (response && this._isMounted) {
      const wasTruncated = this.isDataTruncated()
      this._consecutiveConfigResets = 0
      this.pivotTableID = uuid()
      this.isOriginalData = false
      const nextQueryID = response?.data?.data?.query_id
      const isDifferentQuery = !!nextQueryID && nextQueryID !== this.queryID
      if (isDifferentQuery) {
        this.hasUserSelectedStringAxis = false
        this.setState({ hiddenSplitSeriesKeys: [] })
      }
      this.queryID = nextQueryID || this.queryID
      this.queryResponse = cloneResponseSharingRows(response)
      this.tableData = response?.data?.data?.rows || []

      const additionalSelects = this.getAdditionalSelectsFromResponse(response)
      const newColumns = this.formatColumnsForTable(response?.data?.data?.columns, additionalSelects)
      const customColumnSelects = this.getUpdatedCustomColumnSelects(additionalSelects, newColumns)

      this.updateFilters(this.tableParams.filter, this.state.columns, newColumns)

      // A different query is a different question, so whatever filters it carries are its own
      // baseline rather than the user having narrowed the previous result down. Capture against
      // newColumns — updateFilters() has just remapped the filter fields onto them.
      if (isDifferentQuery) {
        this.captureQueryFilterBaseline(newColumns)
      }

      if (keepTableConfig && this.isTableConfigValid(this.tableConfig, newColumns)) {
        // Fills in anything derived from the columns, keeping the indices already set.
        this.setTableConfig(newColumns)
      } else {
        this.resetTableConfig(newColumns)
      }

      const aggConfig = this.getAggConfig(newColumns)

      // If data is a single value, change display type to table
      // But don't switch to single-value if filters are applied (user filtered data down to 1 row)
      let displayType = this.state.displayType
      const hasFilters = this.hasFiltersApplied()
      if (this.state.displayType === 'single-value' && !this.isSingleValueOrEmptyResponse(this.queryResponse)) {
        displayType = DisplayTypes.TABLE
      } else if (
        this.state.displayType !== 'single-value' &&
        this.isSingleValueOrEmptyResponse(this.queryResponse) &&
        !hasFilters
      ) {
        displayType = 'single-value'
      }

      // Every route into here - Restore, adding a custom column, changing the selected
      // columns from the reverse translation - has been to the server for the answer
      // again, so the rows now on screen are not a preview any more. Zero rows included:
      // that is the real answer now, and leaving the banner up would say "first 0 rows"
      // with a Restore that only repeats itself.
      const isNoLongerTruncated = wasTruncated && Array.isArray(response?.data?.data?.rows)

      this.setState((prevState) => ({
        columns: newColumns,
        columnChangeCount: prevState.columnChangeCount + 1,
        chartID: uuid(),
        aggConfig,
        customColumnSelects,
        displayType,
        // In the same update as the columns, not a second one after it. A column change
        // remounts the table (componentDidUpdate regenerates tableID), and these two
        // calls are past an await, so React does not batch them: split up, the table
        // remounted on the first update - while the rows were still marked a preview -
        // and Tabulator built its columns with the header filters stripped. The second
        // update then found the table not yet mounted, so the rebuild that would have
        // put them back was skipped, and the filter row opened empty.
        ...(isNoLongerTruncated ? { isDataRestored: true, restoreError: null } : {}),
      }))

      if (isNoLongerTruncated) {
        // The rows have to live on the message or the next remount would lose them.
        this.props.onRestoreData?.(response)
      } else if (!wasTruncated) {
        // Nobody else has told the message that its answer now has a column it did not
        // have before. Left unsaid, the message goes on holding the response it was
        // created with - and the first sweep that truncates it slices *that* one, so the
        // remount puts the answer back the way it was before the column existed, taking
        // any view that depended on it (a pivot table, most visibly) with it.
        //
        // A copy, not this.queryResponse itself: the message would otherwise hold this
        // instance's working response, so later in-place edits here would slip past its
        // identity check and it would keep references into this instance after a remount.
        this.props.onResponseUpdate?.(cloneResponseSharingRows(this.queryResponse))
      }
    }
  }

  updateColumns = (columns, feReq, availableSelects) => {
    if (columns && this._isMounted) {
      // Sync the live visibility map so formatColumnsForTable doesn't clobber explicit is_visible/visible changes
      columns.forEach((col) => {
        const visibility = col.is_visible ?? col.visible
        if (col.name && visibility !== undefined) {
          this.initialColumnVisibility[col.name] = visibility
        }
      })

      const newColumns = this.formatColumnsForTable(columns, feReq?.additional_selects)

      const visibleColumnsChanged = !_isEqual(
        newColumns?.filter((col) => col.is_visible).map((col) => col.name),
        this.state.columns?.filter((col) => col.is_visible).map((col) => col.name),
      )

      if (visibleColumnsChanged) {
        if (this.queryResponse?.data?.data?.columns) {
          if (feReq) {
            this.queryResponse.data.data.fe_req = feReq
          }
          if (availableSelects) {
            this.queryResponse.data.data.available_selects = availableSelects
          }
          this.queryResponse.data.data.columns = newColumns
        }
        this.resetTableConfig(newColumns)

        // Same reasoning as updateColumnsAndData: what the user can see of this answer
        // has changed, and the message is where that has to survive a remount. A copy,
        // for the same reason as there.
        this.props.onResponseUpdate?.(cloneResponseSharingRows(this.queryResponse))
      }

      // Determine appropriate display type based on column visibility
      let displayType = this.state.displayType
      const visibleColumns = newColumns?.filter((col) => col.is_visible) || []
      const hasFilters = this.hasFiltersApplied()

      if (this.isSingleValueOrEmptyResponse(this.queryResponse) && !hasFilters) {
        // Single visible column AND single row (or no data) → single-value display
        // But don't switch to single-value if filters are applied (user filtered data down to 1 row)
        displayType = 'single-value'
      } else if (displayType === DisplayTypes.TABLE && visibleColumns.length === 0) {
        // All columns hidden → show text
        displayType = 'text'
      } else if (displayType === 'text' && visibleColumns.length > 0) {
        // Multiple visible columns → table display
        displayType = 'table'
      }

      this.setState({
        columns: newColumns,
        aggConfig: this.getAggConfig(newColumns),
        columnChangeCount: this.state.columnChangeCount + 1,
        chartID: visibleColumnsChanged ? uuid() : this.state.chartID,
        displayType,
      })
    }
  }

  getUpdatedCustomColumnSelects = (additionalSelects, columns) => {
    const customColumnSelects = []
    for (let i = 0; i < columns?.length; i++) {
      const foundCustomSelect = additionalSelects?.find((select) => {
        return (
          select?.columns?.[0]?.replace(/ /g, '').toLowerCase() === columns?.[i].name?.replace(/ /g, '').toLowerCase()
        )
      })
      if (foundCustomSelect) {
        customColumnSelects.push({ id: columns[i].id, ...foundCustomSelect })
      }
    }
    return customColumnSelects
  }

  generateAllData = () => {
    if (this.queryResponse?.data?.data) {
      // Generate new table data from new columns
      // todo: do we really need this or can we just not display the hidden columns
      if (this.shouldGenerateTableData()) {
        this.generateTableData()
        if (this.shouldGeneratePivotData()) {
          this.generatePivotData({
            isFirstGeneration: true,
          })
        }
      }
    }
  }

  shouldGeneratePivotData = () => {
    return !!this.tableData && this.potentiallySupportsPivot()
  }

  shouldGenerateTableData = () => {
    return !!this.queryResponse?.data?.data?.rows
  }

  generateTableData = (cols, newTableData) => {
    if (newTableData) {
      this.tableData = newTableData
    } else {
      const columns = cols || this.getColumns()
      this.tableData = this.queryResponse?.data?.data?.rows

      // Only set table config if no valid initial config was provided AND this is during mount
      // Don't reset if there's an error response (timeout, service unavailable, etc.) to preserve saved config
      const isDuringMount = !this._isMounted
      const displayType = this.state?.displayType || this.getDisplayTypeFromInitial(this.props)
      const hasValidInitialConfig =
        isDuringMount &&
        this.props.initialTableConfigs?.tableConfig &&
        this.isTableConfigValid(this.props.initialTableConfigs.tableConfig, columns, displayType)

      if (!this.hasError(this.queryResponse) && !hasValidInitialConfig) {
        this.setTableConfig()
      }

      if (this._isMounted) {
        this.setState({ columns })
      }
    }
  }

  generatePivotData = ({ isFirstGeneration, dataChanged } = {}) => {
    try {
      this.pivotTableID = uuid()
      const columns = this.getColumns()
      const numGroupables = getNumberOfGroupables(columns)

      if (numGroupables === 1) {
        this.generateDatePivotData(this.tableData)
      } else {
        this.generatePivotTableData({ isFirstGeneration })
      }
    } catch (error) {
      console.error('Error generating pivot data', error)
      this.pivotTableData = undefined
    }

    if (this.props.allowDisplayTypeChange) {
      this.pivotTableRef?.updateData(this.pivotTableData)
    }

    if (dataChanged && this._isMounted) {
      this.setState({
        visiblePivotRowChangeCount: this.state.visiblePivotRowChangeCount + 1,
        chartID: uuid(), // Force chart to re-render with new pivot data
        axisSorts: {}, // Clear axis sorts when pivot data changes
      })
    } else if (!isFirstGeneration && this._isMounted) {
      // Also clear axis sorts when pivot data is regenerated (e.g., from table filters)
      this.setState({
        axisSorts: {},
        chartID: uuid(),
      })
    }
  }

  renderSuggestionMessage = (suggestions, queryId) => {
    let suggestionListMessage

    try {
      suggestionListMessage = (
        <div className='react-autoql-suggestion-message' data-test='suggestion-message-container'>
          <div className='react-autoql-suggestions-container'>
            {this.props.showSuggestionPrefix && (
              <div className='react-autoql-suggestion-message-prefix'>
                I want to make sure I understood your query. Did you mean:
              </div>
            )}
            {this.props.renderSuggestionsAsDropdown ? (
              <select
                key={uuid()}
                onChange={(e) => {
                  if (this._isMounted) {
                    this.setState({ selectedSuggestion: e.target.value })
                    this.onSuggestionClick({
                      query: e.target.value,
                      source: ['suggestion'],
                      queryId,
                    })
                  }
                }}
                value={this.state.selectedSuggestion}
                className='react-autoql-suggestions-select'
              >
                {suggestions.map((suggestion, i) => {
                  return (
                    <option key={uuid()} value={suggestion}>
                      {suggestion}
                    </option>
                  )
                })}
              </select>
            ) : (
              suggestions.map((suggestion) => {
                return (
                  <div key={uuid()} data-test='suggestion-list-button'>
                    <button
                      onClick={() =>
                        this.onSuggestionClick({
                          query: suggestion,
                          isButtonClick: true,
                          source: ['suggestion'],
                          queryId,
                          scope: this.props.scope,
                        })
                      }
                      className='react-autoql-suggestion-btn'
                    >
                      {suggestion}
                    </button>
                    <br />
                  </div>
                )
              })
            )}
          </div>
        </div>
      )
    } catch (error) {
      return (
        <div className='react-autoql-suggestion-message'>
          Sorry something went wrong, I have no suggestions for you.
        </div>
      )
    }

    if (this.props.renderFullSuggestionMessage) {
      return (
        <div style={{ textAlign: 'center' }}>
          {this.renderError(this.queryResponse)}
          {suggestionListMessage}
        </div>
      )
    }
    return suggestionListMessage
  }

  renderSingleValueResponse = () => {
    let column, columnIndex

    // If there's only 1 column, use it regardless of is_visible status
    if (this.state.columns?.length === 1) {
      column = this.state.columns[0]
      columnIndex = 0
    } else {
      // If multiple columns, search for the visible one (existing logic)
      column = this.state.columns?.filter((col) => col.is_visible)?.[0]
      columnIndex = this.state.columns?.findIndex((col) => col.is_visible)
    }

    const value = this.queryResponse.data.data.rows[0]?.[columnIndex]

    if (value === undefined || value === null) {
      return (
        <div className='single-value-response-flex-container'>
          <div className='single-value-response-container'>
            <span className='single-value-response'>No data found</span>
          </div>
        </div>
      )
    }

    return (
      <div className='single-value-response-flex-container'>
        <div className='single-value-response-container'>
          <a
            className={`single-value-response ${
              getAutoQLConfig(this.props.autoQLConfig).enableDrilldowns ? ' with-drilldown' : ''
            }`}
            onClick={() => {
              this.processDrilldown({ groupBys: [], supportedByAPI: true })
            }}
          >
            {this.props.showSingleValueResponseTitle && (
              <span>
                <strong>{column?.display_name}: </strong>
              </span>
            )}
            {formatElement({
              element: value,
              column,
              config: getDataFormatting(this.props.dataFormatting),
            })}
          </a>
        </div>
      </div>
    )
  }

  /**
   * Returns whether anything was actually copied, so the caller can decide what to tell
   * the user. The toolbar used to announce success unconditionally, which meant the
   * truncated no-op below was reported as a successful copy.
   */
  copyTableToClipboard = () => {
    // This reads the rows that are actually on screen, so while those are a preview it
    // would hand back ten rows dressed up as the whole answer. The toolbar withdraws the
    // option entirely (see getShouldShowButtonObj); this covers direct callers. CSV
    // export is deliberately not guarded - it is fetched server-side from the query id,
    // so it still returns the full result.
    if (this.isDataTruncated()) {
      return false
    }

    if (this.state.displayType === 'table' && this.tableRef?._isMounted) {
      return !!this.tableRef.copyToClipboard()
    } else if (this.state.displayType === 'pivot_table' && this.pivotTableRef?._isMounted) {
      return !!this.pivotTableRef.copyToClipboard()
    }

    return false
  }

  getBase64Data = () => {
    // Same reasoning as copyTableToClipboard: an image of the preview is not an image
    // of the answer, and while truncated there is no chart rendered to capture anyway.
    if (this.isDataTruncated()) {
      return undefined
    }

    if (this.chartRef && isChartType(this.state.displayType)) {
      return this.chartRef.getBase64Data().then((data) => {
        const trimmedData = data.split(',')[1]
        return Promise.resolve(trimmedData)
      })
    } else if (this.tableRef?._isMounted && this.state.displayType === 'table') {
      const data = this.tableRef.getBase64Data()
      return Promise.resolve(data)
    } else if (this.pivotTableRef?._isMounted && this.state.displayType === 'pivot_table') {
      const data = this.pivotTableRef.getBase64Data()
      return Promise.resolve(data)
    }

    return undefined
  }

  saveChartAsPNG = () => {
    if (this.chartRef) {
      this.chartRef.saveAsPNG()
    }
  }

  // What this answer shows now, captured so a report can draw it as it was seen: the data and the settings
  // that shape it (the same settings a dashboard tile saves). Plain JSON. A table keeps its rows in their
  // current sort and filter order, up to maxTableRows; a chart keeps the rows it draws, up to maxChartRows.
  // Returns { ok: true, capture } or { ok: false, reason: 'no-data' | 'unsupported' | 'too-large' }.
  captureForReport = ({ maxTableRows = 100, maxChartRows = 2000 } = {}) => {
    const data = this.queryResponse?.data?.data
    const displayType = this.state.displayType
    const responseRows = Array.isArray(data?.rows) ? data.rows : null
    const columns = Array.isArray(data?.columns) ? data.columns : null
    if (!responseRows || !columns?.length) {
      return { ok: false, reason: 'no-data' }
    }
    if (!['table', 'single-value'].includes(displayType) && !isChartType(displayType)) {
      return { ok: false, reason: 'unsupported' } // pivot tables, text answers
    }
    if (['network_graph', 'sankey', 'treemap'].includes(displayType)) {
      return { ok: false, reason: 'unsupported' }
    }

    let rows = responseRows
    let countRows = data.count_rows
    let table
    if (displayType === 'table') {
      const view = this.tableRef?.getReportView?.(maxTableRows)
      const byField = (field) => columns.findIndex((col) => String(col.field ?? col.index) === String(field))
      rows = view ? view.rows : responseRows.slice(0, maxTableRows)
      countRows = view ? view.total : data.count_rows
      const sort = view
        ? view.sort
            .map(({ field, dir }) => ({ name: columns[byField(field)]?.name, sort: String(dir).toUpperCase() }))
            .filter((order) => order.name)
        : data.fe_req?.orders || []
      table = {
        columnIndices: view?.columnFields?.map(byField).filter((index) => index > -1),
        sort,
        // The header filters as typed ("Okafor", ">5000000"), so the report can say what was left out.
        filters: (view?.filters || [])
          .map(({ field, value }) => ({ name: columns[byField(field)]?.name, value: String(value ?? '') }))
          .filter((filter) => filter.name && filter.value),
        filtered: !!view?.filtered,
      }
    } else if (responseRows.length > maxChartRows) {
      return { ok: false, reason: 'too-large', rowCount: responseRows.length }
    }

    const columnVisibility = {}
    ;(this.state.columns || []).forEach((col) => {
      if (col?.name) columnVisibility[col.name] = col.is_visible !== false
    })

    const capture = {
      version: 1,
      capturedAt: new Date().toISOString(),
      displayType,
      data: {
        columns,
        rows,
        count_rows: countRows ?? rows.length,
        text: data.text,
        query_id: data.query_id,
        interpretation: data.interpretation,
        parsed_interpretation: data.parsed_interpretation,
      },
      table,
      // Shaped like a dashboard tile's saved view, so it maps onto QueryOutput the way a tile does.
      config: {
        displayType,
        dataConfig: {
          tableConfig: this.tableConfig,
          pivotTableConfig: this.pivotTableConfig,
          columnOverrides: this.state.columnOverrides,
        },
        aggConfig: this.state.aggConfig,
        columnVisibility,
        legendFilterConfig: this.state.legendFilterConfig,
        axisSorts: this.state.axisSorts,
        chartControls: this.state.chartControls,
        networkColumnConfig: this.state.networkColumnConfig,
        bucketSize: this.chartRef?.bucketSize ?? this.props.bucketSize,
        orders: data.fe_req?.orders,
      },
    }

    try {
      return { ok: true, capture: JSON.parse(JSON.stringify(capture)) }
    } catch (error) {
      return { ok: false, reason: 'unsupported' }
    }
  }
  handleQueryFnError = (error) => {
    if (error?.data?.message === REQUEST_CANCELLED_ERROR) {
      // Cancelling hands back the data already on screen, which is the right answer for
      // every caller that just wants something to render - but it makes the cancellation
      // indistinguishable from a successful fetch of the same rows. Callers that need to
      // tell the difference read this flag; queryFn clears it on the way in.
      this.wasQueryFnCancelled = true
      return this.queryResponse
    } else {
      return error
    }
  }

  queryFn = async ({ isTableRequest, ...args } = {}) => {
    this.wasQueryFnCancelled = false

    const queryRequestData = this.queryResponse?.data?.data?.fe_req

    // A table filter or sort re-runs the same question, so its answer still belongs to the
    // query the user asked. A filter change (not a sort) also records the filters on that
    // query, so the session's next follow-on query knows what the user is looking at.
    const followOnQueryID = isTableRequest ? this.getFollowOnQueryID() : undefined
    const followOnFilterKey = getFollowOnFilterKey(args?.tableFilters)
    const isFollowOnFilterChange =
      !!followOnQueryID && this.canRecordFollowOnFilters() && followOnFilterKey !== this.lastFollowOnFilterKey

    // Update formattedTableParams with current state from ChataTable before processing
    if (args?.tableFilters || args?.orders) {
      this.formattedTableParams = {
        ...this.formattedTableParams,
        filters: args?.tableFilters || [],
        sorters: args?.orders || [],
      }
    }

    const allFilters = this.getCombinedFilters(args?.tableFilters)

    this.cancelCurrentRequest()
    this.axiosSource = axios.CancelToken?.source()

    this.setState({ isLoadingData: true })

    const baseFilters =
      queryRequestData?.session_filter_locks ||
      (this.props.scope === 'dashboards' ? this.initialFormattedTableParams?.sessionFilters : []) ||
      []
    const sessionFilters = [...baseFilters]
    let response

    const sourceQuery = getPinnedQueryId(this.queryResponse, this.props.queryId, this.queryID)

    if (isDrilldown(this.queryResponse)) {
      try {
        response = await runDrilldown({
          ...getAuthentication(this.props.authentication),
          ...getAutoQLConfig(this.props.autoQLConfig),
          source: this.props.source,
          scope: this.props.scope,
          translation: queryRequestData?.translation,
          filters: sessionFilters,
          pageSize: queryRequestData?.page_size,
          test: queryRequestData?.test,
          groupBys: queryRequestData?.columns,
          query: queryRequestData?.text,
          queryID: this.props.originalQueryID,
          orders: this.formattedTableParams?.sorters,
          cancelToken: this.axiosSource.token,
          newColumns: queryRequestData?.additional_selects,
          displayOverrides: queryRequestData?.display_overrides,
          sourceQuery,
          ...args,
          tableFilters: allFilters,
        })
      } catch (error) {
        response = this.handleQueryFnError(error)
        console.error(error)
      }
    } else {
      try {
        response = await runQueryOnly({
          ...getAuthentication(this.props.authentication),
          ...getAutoQLConfig(this.props.autoQLConfig),
          query: queryRequestData?.text,
          translation: queryRequestData?.translation,
          userSelection: queryRequestData?.disambiguation,
          filters: sessionFilters,
          test: queryRequestData?.test,
          pageSize: queryRequestData?.page_size,
          orders: this.formattedTableParams?.sorters,
          source: this.props.source,
          scope: this.props.scope,
          cancelToken: this.axiosSource.token,
          newColumns: queryRequestData?.additional_selects,
          displayOverrides: queryRequestData?.display_overrides,
          sourceQuery,
          // The query util defaults this on, and the autoQLConfig spread above
          // does not set it - it reads `allowSuggestions`, not
          // `enableQuerySuggestions`. Without it a failed re-run answers with a
          // related-queries list even for integrators who turned suggestions off.
          allowSuggestions: this.props.enableQuerySuggestions,
          ...(isFollowOnFilterChange
            ? { sessionId: this.props.querySessionId, originalQueryId: followOnQueryID }
            : {}),
          ...args,
          tableFilters: allFilters,
        })
      } catch (error) {
        response = this.handleQueryFnError(error)
        console.error(error)
      }
    }

    this.setState({ isLoadingData: false })

    const effectiveDisplayOverrides = args?.displayOverrides ?? queryRequestData?.display_overrides
    const result = this.applyDisplayOverridesToResponse(response, effectiveDisplayOverrides)
    if (followOnQueryID && result?.data?.data?.rows) {
      // FE-only, like isClientSideFilter: survives the clones and remounts that a query_id
      // swap would otherwise cut off from the query the user asked.
      result.followOnQueryID = followOnQueryID
      if (isFollowOnFilterChange && !this.wasQueryFnCancelled) {
        this.lastFollowOnFilterKey = followOnFilterKey
      }
    }
    if (this.props.onNewQueryId) {
      const newQueryId = result?.data?.data?.query_id
      if (newQueryId) {
        this.props.onNewQueryId(newQueryId)
      }
    }
    return result
  }

  // The regular table's sorts and filters, as opposed to the other re-runs queryFn serves
  // (drilldown by filter, Restore, custom columns).
  tableQueryFn = (args) => this.queryFn({ ...args, isTableRequest: true })

  // The query whose session history entry stands for this answer. A table re-run gets a
  // query_id of its own, but it is the same question.
  getFollowOnQueryID = () => this.queryResponse?.followOnQueryID ?? this.queryResponse?.data?.data?.query_id

  // Follow-on context only exists within a query session. A drilldown is not a session
  // turn, and a client-side drilldown carries its parent's query_id.
  canRecordFollowOnFilters = () =>
    !!this.props.querySessionId &&
    !!this.getFollowOnQueryID() &&
    !isDrilldown(this.queryResponse) &&
    !this.queryResponse?.isClientSideFilter

  // < 50k rows the table filters client-side and the backend never sees it, so the filters
  // are recorded on the query separately, once they have settled.
  queueFollowOnFilters = (filters = []) => {
    clearTimeout(this.followOnFiltersTimeout)
    this.pendingFollowOnFilters = undefined

    if (!this.canRecordFollowOnFilters() || getFollowOnFilterKey(filters) === this.lastFollowOnFilterKey) {
      return
    }

    this.pendingFollowOnFilters = filters
    this.followOnFiltersTimeout = setTimeout(this.sendFollowOnFilters, FOLLOW_ON_FILTERS_DEBOUNCE_MS)
  }

  sendFollowOnFilters = () => {
    clearTimeout(this.followOnFiltersTimeout)
    const filters = this.pendingFollowOnFilters
    this.pendingFollowOnFilters = undefined

    if (!filters) {
      return
    }

    const key = getFollowOnFilterKey(filters)
    const previousKey = this.lastFollowOnFilterKey
    this.lastFollowOnFilterKey = key

    setQueryMetadata({
      ...getAuthentication(this.props.authentication),
      queryId: this.getFollowOnQueryID(),
      filters: formatFiltersForFollowOn(filters, this.state.columns),
      sessionId: this.props.querySessionId,
    }).catch((error) => {
      // Silent: only the next follow-on query's context is lost, never the table on screen.
      console.warn('Could not record table filters for follow-on queries', error)
      if (this.lastFollowOnFilterKey === key) {
        this.lastFollowOnFilterKey = previousKey
      }
    })
  }

  /**
   * Was this answer limited by the backend?
   *
   * `isDataLimited` asks whether the rows we hold are fewer than `count_rows` - which,
   * once the rows have been dropped to a preview, is true of every answer. Left alone
   * it would start reporting unlimited answers as limited, which changes which display
   * types they support and puts a "limited to N rows" warning under answers that were
   * never limited. So while truncated, use the reading taken before the rows went.
   */
  getIsDataLimited = () => {
    if (this.isDataTruncated()) {
      return !!this.props.dataTruncated?.wasDataLimited
    }

    return isDataLimited(this.queryResponse)
  }

  isDataTruncated = () => {
    // `this.state?` rather than `this.state.`: getDataLength calls this while deciding
    // the initial display type, which happens in the constructor before state exists.
    // Same reason usePivotDataForChart guards its own state access.
    return !!this.props.dataTruncated && !this.state?.isDataRestored
  }

  // Data arrived from somewhere other than the Restore button - a sort, a filter, a page
  // of infinite scroll. Whatever the route, the rows on screen are no longer a preview.
  noticeDataIsNoLongerTruncated = (response) => {
    if (!this.isDataTruncated() || !response?.data?.data?.rows?.length) {
      return
    }

    this.setState({ isDataRestored: true, restoreError: null })
    this.props.onRestoreData?.(response)
  }

  /**
   * Fetch back the rows that were dropped when this answer fell out of the recent
   * history, and put the message back the way the user left it.
   *
   * `queryFn` is the same path a table sort or filter already takes: it rebuilds the
   * request from the response's own `fe_req` and this component's `formattedTableParams`
   * - which were seeded on mount from the message's stored view state - so the rows come
   * back in the order and under the filters they were last seen in, rather than in
   * whatever order the backend happens to return.
   *
   * The result is handed up so the message keeps it; without that, the rows would be
   * dropped again by the next remount.
   */
  restoreTruncatedData = async () => {
    if (this.state.isRestoringData) {
      return
    }

    this.setState({ isRestoringData: true })

    try {
      const response = await this.queryFn()

      if (!this._isMounted) {
        return
      }

      // A cancelled request resolves with the rows already on screen - which are the
      // preview. Marking the message restored off the back of that would clear the
      // banner and lose the only route back to the real data. Nothing failed either, so
      // leave the notice exactly as it was and let the user press Restore again.
      if (this.wasQueryFnCancelled) {
        return
      }

      if (!response?.data?.data?.rows) {
        throw new Error('Restoring the full data returned no rows')
      }

      // Clears the truncated state as its last step, once the data is in place.
      this.updateColumnsAndData(response, { keepTableConfig: true })
    } catch (error) {
      console.error(error)

      if (this._isMounted) {
        // The button next to this already says "Try again", so the message only has to
        // say what happened.
        this.setState({ restoreError: 'Data could not be loaded.' })
      }
    } finally {
      if (this._isMounted) {
        this.setState({ isRestoringData: false })
      }
    }
  }

  renderDataTruncatedNotice = (variant) => {
    return (
      <DataTruncatedNotice
        variant={variant}
        previewRowCount={this.tableData?.length ?? 0}
        displayType={this.state.displayType}
        isRestoring={this.state.isRestoringData}
        error={this.state.restoreError}
        onRestore={this.restoreTruncatedData}
        dataFormatting={this.props.dataFormatting}
        tooltipID={this.props.tooltipID}
      />
    )
  }

  getFilterDrilldown = ({ stringColumnIndex, row }) => {
    try {
      const filteredRows = this.tableData?.filter((origRow) => {
        return `${origRow[stringColumnIndex]}` === `${row[stringColumnIndex]}`
      })

      const drilldownResponse = _cloneDeep(this.queryResponse)
      drilldownResponse.data.data.rows = filteredRows
      drilldownResponse.data.data.count_rows = filteredRows.length
      // Built here from this answer's rows, but carrying this answer's fe_req - so it
      // can't be re-run as itself, and must never be truncated (see canRestoreResponse).
      drilldownResponse.isClientSideFilter = true
      return drilldownResponse
    } catch (error) {
      console.error(error)
    }
  }

  getFilterDrilldownWithOr = ({ stringColumnIndices, rows, period }) => {
    try {
      // eg. the time period a chart is showing while it plays over time, which the rows must also be in
      const periodColumn = period ? this.state.columns?.[period.columnIndex] : undefined
      // Filter rows where ANY of the column/value pairs match (OR logic)
      const filteredRows = this.tableData?.filter((origRow) => {
        if (period && !isRowInPeriod(origRow, period, periodColumn)) {
          return false
        }
        return stringColumnIndices.some((colIndex, i) => {
          const row = rows[i]
          return `${origRow[colIndex]}` === `${row[colIndex]}`
        })
      })

      const drilldownResponse = _cloneDeep(this.queryResponse)
      drilldownResponse.data.data.rows = filteredRows
      drilldownResponse.data.data.count_rows = filteredRows.length
      // Built here from this answer's rows, but carrying this answer's fe_req - so it
      // can't be re-run as itself, and must never be truncated (see canRestoreResponse).
      drilldownResponse.isClientSideFilter = true
      return drilldownResponse
    } catch (error) {
      console.error(error)
    }
  }

  // What a client-side OR drilldown is filtered by, for the host to show: each column's value, and the period
  // it's limited to. Only a description of rows filtered here (see getFilterDrilldownWithOr), so they're never
  // sent with a request from the drilldown's answer (see getCombinedFilters).
  getOrDrilldownFilters = ({ stringColumnIndices, rows, period }) => {
    try {
      const describe = (column, filter) => ({
        ...filter,
        columnName: column?.title,
        ...(column?.type ? { column_type: column.type } : {}),
        isClientSideFilter: true,
      })
      const filters = stringColumnIndices.map((columnIndex, i) => {
        const column = this.state.columns[columnIndex]
        return describe(column, { ...this.constructFilter({ column, value: rows[i][columnIndex] }), useOrLogic: true })
      })
      const periodColumn = period ? this.state.columns?.[period.columnIndex] : undefined
      if (periodColumn) {
        const value = period.values ? period.values.join(',') : `${period.start},${period.end}`
        const operator = period.values ? (period.values.length === 1 ? '=' : 'in') : 'between'
        filters.push(describe(periodColumn, { name: periodColumn.name, operator, value }))
      }
      return filters
    } catch (error) {
      console.error(error)
      return []
    }
  }

  // A test of a row against one clicked filter (constructFilter's), when it can be applied here: a value, an empty
  // value, or a date's period. Undefined otherwise.
  getRowFilterTest = (filter) => {
    const columnIndex = (this.state.columns ?? []).findIndex((column) => column?.name === filter?.name)
    const column = this.state.columns?.[columnIndex]
    if (!column) {
      return undefined
    }
    const operator = filter.operator ?? '='
    if (operator === 'is' && `${filter.value}`.toUpperCase() === 'NULL') {
      return (row) => row[columnIndex] === null || row[columnIndex] === undefined
    }
    if (operator === 'between') {
      const [start, end] = `${filter.value}`.split(',').map((value) => dayjs(value).valueOf())
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        return undefined
      }
      return (row) => {
        const time = getDayJSObj({ value: row[columnIndex], column, config: this.props.dataFormatting })?.valueOf()
        return Number.isFinite(time) && time >= start && time <= end
      }
    }
    if (operator === '=') {
      return (row) => `${row[columnIndex]}` === `${filter.value}`
    }
    return undefined
  }

  // A drilldown by filter (a list's value, a split series, a link) on an answer that drills its own way (drilldownFn),
  // such as a combined dashboard tile's: its rows matching every filter, filtered here, since there's no query to ask
  // again with them. The filters only describe it, and never go with its requests. When a filter can't be applied
  // here, the drilldown says so.
  drillIntoRowsInBrowser = ({ filters, activeKey }) => {
    this.props.onDrilldownStart(activeKey)
    const tests = filters.map(this.getRowFilterTest)
    let response
    if (tests.length && tests.every(Boolean)) {
      const rows = (this.tableData ?? []).filter((row) => tests.every((test) => test(row)))
      response = _cloneDeep(this.queryResponse)
      response.data.data.rows = rows
      response.data.data.count_rows = rows.length
      response.isClientSideFilter = true
    } else {
      response = { data: { message: "This can't be drilled into here.", reference_id: '1.1.400' } }
    }
    // After onDrilldownStart has been handled, as for an OR drilldown
    setTimeout(() => {
      if (!this._isMounted) {
        return
      }
      this.props.onDrilldownEnd({
        response,
        originalQueryID: this.queryID,
        drilldownFilters: filters.map((filter) => ({ ...filter, isClientSideFilter: true })),
      })
    }, 0)
  }

  cancelCurrentRequest = () => {
    this.axiosSource?.cancel(REQUEST_CANCELLED_ERROR)
  }

  processDrilldown = async ({
    groupBys,
    supportedByAPI,
    row,
    activeKey,
    stringColumnIndex,
    filter,
    useOrLogic,
    columnName,
  }) => {
    if (getAutoQLConfig(this.props.autoQLConfig).enableDrilldowns) {
      try {
        // This will be a new query so we want to reset the page size back to default
        const pageSize = this.getDefaultQueryPageSize()

        if (supportedByAPI) {
          this.props.onDrilldownStart(activeKey)
          try {
            const allFilters = this.getCombinedFilters()
            let response
            if (this.props.drilldownFn) {
              response = await this.props.drilldownFn({ groupBys, pageSize, tableFilters: allFilters, columnName })
            } else {
              response = await runDrilldown({
                ...getAuthentication(this.props.authentication),
                ...getAutoQLConfig(this.props.autoQLConfig),
                queryID: getPinnedQueryId(this.queryResponse, this.props.queryId, this.queryID),
                source: this.props.source,
                groupBys,
                pageSize,
                tableFilters: allFilters,
              })
            }
            const groupByFilters = (groupBys || []).map((gb) => ({
              name: gb.name,
              value: gb.value,
              operator: gb.operator || '=',
            }))
            const drilldownFilters = [...allFilters, ...groupByFilters]
            this.props.onDrilldownEnd({
              response,
              originalQueryID: this.queryID,
              // An answer that drills its own way (drilldownFn) names the clicked values by its own columns, which the
              // drilldown's answer needn't have: then they only describe it, and never go with its requests
              drilldownFilters: this.props.drilldownFn
                ? drilldownFilters.map((drilldownFilter) => ({ ...drilldownFilter, isClientSideFilter: true }))
                : drilldownFilters,
            })
          } catch (error) {
            this.props.onDrilldownEnd({ response: error, drilldownFilters: [] })
          }
        } else if ((!isNaN(stringColumnIndex) && !!row?.length) || filter) {
          let clickedFilter = filter
          if (!filter) {
            clickedFilter = this.constructFilter({
              column: this.state.columns[stringColumnIndex],
              value: row[stringColumnIndex],
            })
          }

          const isOrDrilldown =
            useOrLogic && clickedFilter?.useOrLogic && clickedFilter?.stringColumnIndices && clickedFilter?.rows
          // An answer that drills its own way (drilldownFn) has no query to ask again with the clicked filter, but it
          // holds all of its rows here: they're filtered here, as an OR drilldown's are
          if (this.props.drilldownFn && !isOrDrilldown) {
            this.drillIntoRowsInBrowser({ filters: [].concat(clickedFilter), activeKey })
            return
          }

          this.props.onDrilldownStart(activeKey)

          let response
          // If useOrLogic is true, filter client-side with OR logic
          if (isOrDrilldown) {
            // For OR logic, filter client-side instead of sending to backend
            // Use setTimeout to show loading state, just like other filter drilldowns
            setTimeout(() => {
              if (!this._isMounted) return
              response = this.getFilterDrilldownWithOr({
                stringColumnIndices: clickedFilter.stringColumnIndices,
                rows: clickedFilter.rows,
                period: clickedFilter.period,
              })
              this.props.onDrilldownEnd({
                response,
                originalQueryID: this.queryID,
                drilldownFilters: this.getOrDrilldownFilters(clickedFilter),
              })
            }, 800)
          } else {
            // Normal AND logic - combine filters and send to backend
            const filtersToCombine = Array.isArray(clickedFilter) ? clickedFilter : [clickedFilter]
            const allFilters = this.getCombinedFilters(filtersToCombine)
            const savedFormattedTableParams = { ...this.formattedTableParams }
            try {
              response = await this.queryFn({ tableFilters: allFilters, pageSize })
            } catch (error) {
              response = error
            }
            this.formattedTableParams = savedFormattedTableParams
            this.props.onDrilldownEnd({
              response,
              originalQueryID: this.queryID,
              drilldownFilters: allFilters,
            })
          }
        }
      } catch (error) {
        console.error(error)
        this.props.onDrilldownEnd({ error: 'Error processing drilldown' })
      }
    }
  }

  // Function to get a filter properly formatted for the request based on the column type
  constructFilter = ({ column, value }) => {
    let formattedValue = value
    let operator = '='
    let column_type

    if (formattedValue === null) {
      formattedValue = 'NULL'
      operator = 'is'
    } else if (column?.type === ColumnTypes.DATE) {
      const isoDate = getDayJSObj({ value, column, config: this.props.dataFormatting })
      const precision = getPrecisionForDayJS(column.precision)
      const isoDateStart = isoDate.startOf(precision).toISOString()
      const isoDateEnd = isoDate.endOf(precision).toISOString()

      formattedValue = `${isoDateStart},${isoDateEnd}`
      operator = 'between'
      column_type = ColumnTypes.DATE
    } else if (isColumnNumberType(column)) {
      formattedValue = `${value}`
    }

    return {
      name: column.name,
      operator,
      value: formattedValue,
      column_type,
    }
  }

  // Function to combine original query filters and current table filters
  getCombinedFilters = (newFilters = []) => {
    const tableFilters = this.formattedTableParams?.filters || []
    const allFilters = [...tableFilters]

    // Include the drilldown filters if they exist (not those describing rows filtered here, which the backend
    // can't apply: see getOrDrilldownFilters)
    if (this.props.drilldownFilters && this.props.drilldownFilters.length > 0) {
      this.props.drilldownFilters.forEach((drilldownFilter) => {
        if (drilldownFilter?.isClientSideFilter) {
          return
        }
        const existingDrilldownFilterIndex = allFilters.findIndex((filter) => filter.name === drilldownFilter.name)
        if (existingDrilldownFilterIndex >= 0) {
          // Filter already exists, overwrite existing filter with drilldown value
          allFilters[existingDrilldownFilterIndex] = drilldownFilter
        } else {
          // Filter didn't exist yet, add it to the list
          allFilters.push(drilldownFilter)
        }
      })
    }

    // Include new filters if they exist
    if (newFilters && newFilters.length > 0) {
      newFilters.forEach((newFilter) => {
        // Normal filter (AND logic)
        const existingFilterIndex = allFilters.findIndex((filter) => filter.name === newFilter.name)
        if (existingFilterIndex >= 0) {
          // Filter already exists, overwrite existing filter with new value
          allFilters[existingFilterIndex] = newFilter
        } else {
          // Filter didn't exist yet, add it to the list
          allFilters.push(newFilter)
        }
      })
    }

    return allFilters.map((filter) => {
      const column = this.getColumns()?.find((col) => col.name === filter.name)
      return {
        ...filter,
        columnName: column?.title,
        ...(column?.type ? { column_type: column.type } : {}),
      }
    })
  }

  onTableCellClick = (cell, e) => {
    const columnDefinition = cell?.getColumn()?.getDefinition()

    // A click on the value's link runs the column's value_action instead of drilling down. A link
    // is an anchor, so the browser opens it; a callback goes to the host app.
    if (e?.target?.closest?.(`.${VALUE_ACTION_LINK_CLASS}`)) {
      this.runValueActionCallbackForCell(cell, e)
      return
    }

    // "Other" stands for many legend values at once, none of which is its name - there is
    // no single group to drill into.
    if (columnDefinition?.pivot || columnDefinition?.isPivotOtherColumn) {
      return
    }

    const columns = this.getColumns()
    if (!columns) {
      return
    }

    let groupBys = {}
    if (this.pivotTableColumns && this.state.displayType === 'pivot_table') {
      if (!cell?.getValue?.()) {
        return
      }

      if (this.potentiallySupportsDatePivot()) {
        // Date pivot table
        const dateColumnIndex = getDateColumnIndex(columns)
        const year = cell.getColumn()?.getDefinition()?.title
        const month = cell.getData()?.[0]
        const value = this.pivotOriginalColumnData?.[year]?.[month]

        groupBys = [
          {
            name: columns[dateColumnIndex]?.name,
            drill_down: columns[dateColumnIndex]?.drill_down,
            value,
          },
        ]
      } else {
        // Regular pivot table
        const columnHeaderDefinition = columns[this.tableConfig.legendColumnIndex]
        const rowHeaderDefinition = columns[this.tableConfig.stringColumnIndex]
        groupBys = getGroupBysFromPivotTable({
          cell,
          rowHeaders: this.pivotRowHeaders,
          columnHeaders: this.pivotColumnHeaders,
          rowHeaderDefinition,
          columnHeaderDefinition,
        })
      }
    } else {
      // Regular table
      groupBys = getGroupBysFromTable(cell, columns)
    }

    if (!!groupBys?.length) {
      // The clicked column too, for an answer that drills its own way (drilldownFn): in a combined tile's table, a
      // value column says which source the value is from
      this.processDrilldown({ groupBys: groupBys ?? [], supportedByAPI: true, columnName: columnDefinition?.name })
    }
  }

  onChartClick = ({
    row,
    columnIndex,
    columns,
    stringColumnIndex,
    legendColumn,
    activeKey,
    filter,
    filters,
    stringColumnIndices,
    rows,
    useOrLogic,
    extraFilters,
    period,
    groupBys: explicitGroupBys,
  }) => {
    const stringCol = columns?.[stringColumnIndex]
    if (stringCol?.isCyclical) {
      return
    }

    // Same as onTableCellClick: a drilldown on "Other" would filter on a value that does not exist.
    if (columns?.[columnIndex]?.isPivotOtherColumn) {
      return
    }

    // A split series is the x value and the split value together
    const splitSeriesColumn = columns?.[columnIndex]?.isSplitSeries ? columns[columnIndex] : undefined
    if (splitSeriesColumn) {
      const splitConfig = this.getSplitSeriesConfig()
      const splitColumn = this.state.columns?.[splitConfig.splitColumnIndex]
      const xColumn = this.state.columns?.[stringColumnIndex]
      if (!splitConfig.isActive || !splitColumn || !xColumn) {
        return
      }

      const xFilters = filter
        ? [].concat(filter)
        : [this.constructFilter({ column: xColumn, value: row?.[stringColumnIndex] })]
      const splitFilter = this.constructFilter({ column: splitColumn, value: splitSeriesColumn.splitSeriesValue })

      return this.processDrilldown({
        supportedByAPI: false,
        activeKey,
        filter: [...xFilters, splitFilter],
      })
    }

    if (explicitGroupBys && Array.isArray(explicitGroupBys) && explicitGroupBys.length > 0) {
      return this.processDrilldown({
        supportedByAPI: true,
        activeKey,
        groupBys: explicitGroupBys,
      })
    }

    // Support for multiple filters (e.g., network graph links with source and target filters)
    if (filters && Array.isArray(filters) && filters.length > 0) {
      return this.processDrilldown({
        supportedByAPI: false,
        activeKey,
        filter: filters,
      })
    }

    // Support for multiple columns with rows (e.g., network graph links, or nodes that are both sender and receiver)
    if (
      stringColumnIndices &&
      Array.isArray(stringColumnIndices) &&
      rows &&
      Array.isArray(rows) &&
      stringColumnIndices.length === rows.length
    ) {
      // If useOrLogic is true, pass the data needed for client-side OR filtering
      if (useOrLogic) {
        return this.processDrilldown({
          supportedByAPI: false,
          activeKey,
          filter: {
            stringColumnIndices,
            rows,
            useOrLogic: true,
            // eg. the time period a chart is showing while it plays over time (see getFramePeriod)
            period,
          },
          useOrLogic: true,
        })
      }

      // Normal AND logic for links - construct filters and send to backend
      const constructedFilters = stringColumnIndices.map((colIndex, i) => {
        const row = rows[i]
        return this.constructFilter({
          column: this.state.columns[colIndex],
          value: row[colIndex],
        })
      })
      return this.processDrilldown({
        supportedByAPI: false,
        activeKey,
        // eg. the time period a chart is showing while it plays over time
        filter: [...constructedFilters, ...(extraFilters || [])],
        useOrLogic: false,
      })
    }

    // todo: do we need to provide all those params or can we grab them from this component?
    const drilldownData = {}
    const groupBys = []

    const column = columns[columnIndex]

    const stringColumn = columns?.[stringColumnIndex]?.origColumn || columns?.[stringColumnIndex]
    const isDateStringAxis = isColumnDateType(stringColumn)
    const isListQueryResponse = isListQuery(columns)
    const shouldForceFilterDrilldown = isListQueryResponse && isDateStringAxis

    // For list-query date drilldowns, always use the query endpoint with a filter.
    // Do not use the drilldown endpoint/groupBy flow for this case.
    if (shouldForceFilterDrilldown) {
      const clickedFilter =
        filter ||
        this.constructFilter({
          column: stringColumn,
          value: row?.[stringColumnIndex],
        })

      if (clickedFilter) {
        return this.processDrilldown({
          supportedByAPI: false,
          activeKey,
          filter: clickedFilter,
        })
      }
    }

    // Check if string column supports drilldown - if so, use groupBys instead of filter
    const shouldUseGroupBys =
      stringColumn?.groupable || stringColumn?.drill_down || columns?.[stringColumnIndex]?.datePivot

    // Use filter only when column doesn't support drilldown, or when we lack row data (e.g. histogram buckets)
    // When column is groupable and we have row, use the drilldown endpoint (groupBys)
    if (filter && (!shouldUseGroupBys || !row?.length)) {
      return this.processDrilldown({
        supportedByAPI: false,
        activeKey,
        filter,
      })
    }

    if (columns?.[stringColumnIndex]?.datePivot) {
      const year = Number(columns?.[columnIndex]?.name)
      const month = row?.[stringColumnIndex]
      const value = `${this.pivotOriginalColumnData?.[year]?.[month]}`

      groupBys.push({
        name: stringColumn.name,
        drill_down: stringColumn.drill_down,
        value,
      })
    } else if (stringColumn?.groupable || stringColumn?.drill_down) {
      // Add groupBy for string column if it supports drilldown (groupable or has drill_down)
      groupBys.push({
        name: stringColumn.name,
        drill_down: stringColumn.drill_down,
        value: `${row?.[stringColumnIndex]}`,
      })
    }

    if (legendColumn?.groupable) {
      if (column.origColumn) {
        // It is pivot data, add extra groupby
        groupBys.push({
          name: legendColumn.name,
          drill_down: legendColumn.drill_down,
          value: `${column?.name}`,
        })
      }
    }

    drilldownData.data = groupBys
    drilldownData.supportedByAPI = !!groupBys.length
    this.processDrilldown({
      groupBys,
      supportedByAPI: !!groupBys.length,
      row,
      activeKey,
      stringColumnIndex,
      // The clicked series, for an answer that drills its own way (see onTableCellClick)
      columnName: column?.name,
    })
  }

  updateToolbars = () => {
    this.updateVizToolbar()
    this.updateOptionsToolbar()
  }

  updateVizToolbar = () => {
    if (this.props.vizToolbarRef?._isMounted) {
      this.props.vizToolbarRef.updateDisplayTypes(this.getCurrentSupportedDisplayTypes(), this.state.displayType)
    }
  }

  updateOptionsToolbar = () => {
    if (this.props.optionsToolbarRef?._isMounted) {
      this.props.optionsToolbarRef.forceUpdate()
    }
  }

  isFilteringTable = () => {
    return this.tableRef?._isMounted && this.tableRef.state.isFiltering
  }

  getTabulatorHeaderFilters = () => {
    if (!this.tableRef?._isMounted) return undefined
    if (typeof this.tableRef.getTabulatorHeaderFilters === 'function') {
      return this.tableRef.getTabulatorHeaderFilters()
    }
    if (typeof this.tableRef.getHeaderFilters === 'function') {
      return this.tableRef.getHeaderFilters()
    }
    return undefined
  }

  // Resolves a Tabulator header filter field to its corresponding column index in the columns array.
  resolveHeaderFilterColumnIndex = (field, columns) => {
    if (field === undefined || field === null) return undefined
    const parsed = parseInt(field, 10)
    if (!isNaN(parsed)) return parsed
    return columns.find((col) => col.field === field || col.id === field)?.index
  }

  toggleTableFilter = (filterOn, scrollToFirstFilteredColumn) => {
    // Filtering is off while the rows are a preview - the toolbar hides the button, and
    // this covers the callers that reach the method directly.
    if (this.isDataTruncated()) {
      return
    }

    if (this.state.displayType === 'table') {
      return this.tableRef?._isMounted && this.tableRef.toggleIsFiltering(filterOn, scrollToFirstFilteredColumn)
    }

    if (this.state.displayType === 'pivot_table') {
      return (
        this.pivotTableRef?._isMounted && this.pivotTableRef.toggleIsFiltering(filterOn, scrollToFirstFilteredColumn)
      )
    }
  }

  onTableParamsChange = (params, formattedTableParams = {}) => {
    this.tableParams = _cloneDeep(params)

    // Guard: preserve existing formattedTableParams on empty payload
    if (Object.keys(formattedTableParams).length > 0) {
      this.formattedTableParams = formattedTableParams
    }

    this.props.onTableParamsChange?.(this.tableParams, this.formattedTableParams)

    // Remote tables record their filters through the re-run itself (see queryFn)
    if (this.tableRef?.isLocal) {
      this.queueFollowOnFilters(this.formattedTableParams?.filters)
    }

    // Regenerate pivot data when table params change (filters/sorters)
    if (this.shouldGeneratePivotData()) {
      this.generatePivotData()
    }

    // Must run after generatePivotData (relies on both staying synchronous) so its axisSorts reset doesn't win.
    this.syncChartSortWithTableSort()

    // Update filter badge in OptionsToolbar
    setTimeout(() => {
      if (!this._isMounted) return
      this.updateToolbars()
    }, 0)
  }

  // Keeps the chart's row order (and its axis sort popover selection) in sync with the table's own sort.
  // Only calls onAxisSortChange when the resolved sort actually changed, to avoid needless updates.
  syncChartSortWithTableSort = () => {
    const sorter = this.tableParams?.sort?.[0]

    if (!sorter) {
      if (this.lastSyncedTableSort) {
        const { axis, columnIndex } = this.lastSyncedTableSort
        this.lastSyncedTableSort = undefined
        this.onAxisSortChange(axis, columnIndex, null, { skipRemount: true })
      }
      return
    }

    const columnIndex = this.resolveHeaderFilterColumnIndex(sorter.field, this.state.columns)
    if (columnIndex === undefined) {
      return
    }

    const dir = sorter.dir === 'desc' ? 'desc' : 'asc'
    const isHeatmapOrBubble =
      this.state.displayType === DisplayTypes.HEATMAP || this.state.displayType === DisplayTypes.BUBBLE

    let axis
    let sortType
    if (columnIndex === this.tableConfig?.stringColumnIndex) {
      axis = 'x'
      sortType = `alpha-${dir}`
    } else if (!isHeatmapOrBubble && this.tableConfig?.numberColumnIndices?.includes(columnIndex)) {
      // AxisSortPopover only offers a numeric "value" sort for non-heatmap/bubble charts
      // (stringColumnOnly), so don't produce axis-sort state those charts' own UI can't reach.
      axis = 'y'
      sortType = `value-${dir}`
    } else {
      return
    }

    const isUnchanged =
      this.lastSyncedTableSort?.axis === axis &&
      this.lastSyncedTableSort?.columnIndex === columnIndex &&
      this.lastSyncedTableSort?.sortType === sortType
    if (isUnchanged) {
      return
    }

    this.lastSyncedTableSort = { axis, columnIndex, sortType }
    this.onAxisSortChange(axis, columnIndex, sortType, { skipRemount: true })
  }

  onNewData = (response) => {
    const nextQueryID = response?.data?.data?.query_id
    if (nextQueryID && nextQueryID !== this.queryID) {
      this.hasUserSelectedStringAxis = false
      this.queryID = nextQueryID
      this.setState({ hiddenSplitSeriesKeys: [] })
    }

    // Sorting or filtering a preview table already goes to the server for a full page
    // of rows, so the data is back whether or not anyone pressed Restore. Treat that as
    // a restore rather than leaving the banner up over rows that are no longer a
    // preview - and tell the message, so the rows survive the next remount.
    this.noticeDataIsNoLongerTruncated(response)

    this.isOriginalData = false
    this.queryResponse = cloneResponseSharingRows(response)
    this.tableData = response?.data?.data?.rows || []

    if (this.shouldGeneratePivotData()) {
      this.generatePivotData()
    }

    this.props.onNewData()

    if (this.props.scope === 'dashboards' && this.props.isDashboardEditing) {
      const dataConfig = {
        tableConfig: this.tableConfig,
        pivotTableConfig: this.pivotTableConfig,
      }
      this.props.onColumnChange(
        response?.data?.data?.fe_req?.display_overrides,
        this.state.columns,
        response?.data?.data?.fe_req?.additional_selects,
        response,
        dataConfig,
        response?.data?.data?.fe_req?.session_filter_locks,
      )
    }

    this.setState({ chartID: uuid() })
  }

  isValidSorter = (sorter) => {
    return sorter && typeof sorter === 'object' && sorter.field !== undefined && typeof sorter.dir === 'string'
  }

  formatSorter = (sorter) => ({
    field: sorter.field,
    dir: sorter.dir,
  })

  updateFormattedTableParams = (validSorters) => {
    this.formattedTableParams = {
      ...this.formattedTableParams,
      sorters: validSorters,
    }
  }

  resetSorting = () => {
    this.tableParams.sort = []
    this.formattedTableParams = {
      ...this.formattedTableParams,
      sorters: [],
    }
  }

  onAxisSortChange = (axis, columnIndex, sortType, { skipRemount } = {}) => {
    // axis: 'x' or 'y'
    // columnIndex: the index of the column on the axis (for state tracking only)
    // sortType: 'alpha-asc', 'alpha-desc', 'value-asc', 'value-desc', or null
    // skipRemount: true when called from syncChartSortWithTableSort while the chart isn't
    // being interacted with directly - avoids force-remounting ChataChart (key={chartID})
    // even while it's hidden behind the table view, which would wipe its local-only state
    // (e.g. scale-toggle UI state) on every table sort.

    // Update axis sort state (ChataChart performs actual sorting)
    this.setState((prevState) => {
      const isHeatmapOrBubble =
        prevState.displayType === DisplayTypes.HEATMAP || prevState.displayType === DisplayTypes.BUBBLE

      const newAxisSorts = isHeatmapOrBubble ? { ...prevState.axisSorts } : {}

      if (sortType) {
        newAxisSorts[`${axis}-${columnIndex}`] = sortType
      } else {
        delete newAxisSorts[`${axis}-${columnIndex}`]
      }

      // Persist axisSorts to parent if callback provided (side-effect scheduled)
      if (this.props.onAxisSortChange) {
        try {
          this.props.onAxisSortChange(newAxisSorts)
        } catch (err) {
          console.error('onAxisSortChange callback threw:', err)
          if (this.props.onErrorCallback) this.props.onErrorCallback(err)
        }
      }

      return skipRemount ? { axisSorts: newAxisSorts } : { axisSorts: newAxisSorts, chartID: uuid() }
    })
  }

  onLegendClick = (d) => {
    d?.label && this.handleLegendClick(d.label)

    if (!d) return

    const columnIndex = d?.columnIndex

    // Split series columns only exist in the chart's copy of the columns
    const splitSeriesKey = d?.column?.isSplitSeries ? d.column.splitSeriesKey : undefined
    if (splitSeriesKey !== undefined) {
      this.toggleSplitSeriesVisibility(splitSeriesKey)
      return
    }

    const usePivotData = this.usePivotDataForChart()
    const newColumns = usePivotData ? _cloneDeep(this.pivotTableColumns) : _cloneDeep(this.state.columns)
    if (!newColumns?.length) {
      return
    }

    newColumns[columnIndex].isSeriesHidden = !newColumns[columnIndex].isSeriesHidden

    if (usePivotData) {
      this.pivotTableColumns = newColumns
      this.forceUpdate()
    } else {
      const formattedColumns = this.formatColumnsForTable(
        newColumns,
        this.getAdditionalSelectsFromResponse(this.queryResponse),
      )
      this.setState({ columns: formattedColumns })
    }
  }

  onChangeStringColumnIndex = (index, newColumns) => {
    if (index < 0) {
      return
    }

    this.hasUserSelectedStringAxis = true

    // Moving the split column onto the x-axis swaps the two, or turns the split off when the old
    // x-axis column can't be split by (a date or number)
    const splitConfig = this.getSplitSeriesConfig()
    if (splitConfig.isActive && index === splitConfig.splitColumnIndex) {
      const previousStringColumnIndex = this.tableConfig.stringColumnIndex
      const canSwap = splitConfig.selectableColumnIndices.includes(previousStringColumnIndex)
      this.tableConfig.stringColumnIndex = index
      this.onTableConfigChange()
      this.saveSplitSeriesControls(
        canSwap
          ? { columnIndex: previousStringColumnIndex, valueColumnIndex: splitConfig.valueColumnIndex }
          : undefined,
      )
      return
    }

    if (this.tableConfig.legendColumnIndex === index) {
      let stringColumnIndex = this.tableConfig.stringColumnIndex
      this.tableConfig.stringColumnIndex = this.tableConfig.legendColumnIndex
      this.tableConfig.legendColumnIndex = stringColumnIndex
    } else {
      this.tableConfig.stringColumnIndex = index
    }

    if (this.tableConfig.numberColumnIndices.includes(index)) {
      const numberColumnIndices = getNumberColumnIndices(this.getColumns())?.allNumberColumnIndices
      const newNumberColumnIndices = numberColumnIndices?.filter((i) => i !== index)
      this.tableConfig.numberColumnIndices = newNumberColumnIndices
      this.tableConfig.numberColumnIndex = newNumberColumnIndices[0]
    }

    if (this.tableConfig.numberColumnIndices2.includes(index)) {
      this.tableConfig.numberColumnIndices2 = this.tableConfig.numberColumnIndices2.filter((i) => i !== index)

      if (!this.tableConfig.numberColumnIndices2.length) {
        const numberColumnIndex2 = this.getColumns().find(
          (col) =>
            col.is_visible &&
            col.index !== index && // Must not be the same as the string index
            !this.tableConfig.numberColumnIndices.includes(col.index) && // Must not already be in the first number column index array
            isColumnNumberType(col), // Must be number type
        )?.index

        if (numberColumnIndex2 >= 0) {
          this.tableConfig.numberColumnIndex2 = numberColumnIndex2
          this.tableConfig.numberColumnIndices2 = [numberColumnIndex2]
        }
      } else if (this.tableConfig.numberColumnIndex2 === index) {
        this.tableConfig.numberColumnIndex2 = this.tableConfig.numberColumnIndices2[0]
      }
    }

    // Pivot table and shared pivot cache must follow tableConfig whenever it changes.
    // Chart raw/pivoted toggle only affects whether the *chart* reads pivot data — it must not
    // block regenerating pivot when the user edits the pivot row axis (or other tableConfig).
    if (this.shouldGeneratePivotData()) {
      this.generatePivotData({ isFirstGeneration: false, dataChanged: true })
    }

    if (newColumns) {
      const overrides = { ...this.state.columnOverrides }

      newColumns.forEach((newCol) => {
        const existingOverride = overrides[newCol.index]
        const needsUpdate =
          (newCol.type && newCol.type !== existingOverride?.type) ||
          (newCol.precision && newCol.precision !== existingOverride?.precision) ||
          (newCol.isCyclical !== undefined && newCol.isCyclical !== existingOverride?.isCyclical)

        if (needsUpdate) {
          overrides[newCol.index] = {
            type: newCol.type || existingOverride?.type,
            precision: newCol.precision || existingOverride?.precision,
            isCyclical: newCol.isCyclical ?? existingOverride?.isCyclical,
          }
        }
      })

      // Update ref immediately for synchronous access (avoids stale state)
      // Deep clone to avoid reference issues
      this.latestColumnOverrides = _cloneDeep(overrides)
      // Persist column overrides in setState callback to ensure state is updated
      this.setState({ columnOverrides: overrides }, () => {
        this.onTableConfigChange(true, overrides)
      })
      // Persist column overrides immediately via setState callback
      // this.onTableConfigChange(true, overrides)
    } else {
      this.onTableConfigChange()
    }

    this.forceUpdate()
  }

  getPivotRowSelectorOptions = () => {
    const cols = this.getColumns() || []
    if (!this.tableConfig) return []
    // Matches the chart axis selectors: every groupable column is a valid pivot row axis
    // regardless of its type (a numeric groupby like year or quarter counts), and the column
    // currently on the pivot column axis stays in the list so picking it swaps the two axes.
    //
    // `value` must be the column's ARRAY POSITION, not its `index` property — that is the space
    // tableConfig uses (stringColumnIndex/legendColumnIndex, row[sIdx]) and what the chart's
    // selector passes to onChangeStringColumnIndex. The two only coincide while `index` matches
    // position: transformQueryResponse stamps it on the response, but formatColumnsForTable
    // rebuilds columns (custom columns, additional selects, visibility, drilldowns) without
    // re-stamping it, so a stale or missing `index` here selects the wrong column - or undefined.
    return cols
      .map((c, i) => ({ column: c, position: i }))
      .filter(
        ({ column, position }) =>
          column.is_visible !== false &&
          !this.tableConfig.numberColumnIndices?.includes(position) &&
          (column.groupable || column.custom),
      )
      .map(({ column, position }) => ({ value: position, label: column.display_name || column.name }))
  }

  onChangeLegendColumnIndex = (index) => {
    const currentLegendColumnIndex = this.tableConfig.legendColumnIndex
    const prevStringColumnIndex = this.tableConfig.stringColumnIndex

    // If clicking on the column that's currently on the string axis, swap them
    if (this.tableConfig.stringColumnIndex === index) {
      // Swap: string column becomes the old legend column, legend column becomes the old string column
      const oldStringColumnIndex = this.tableConfig.stringColumnIndex
      this.tableConfig.stringColumnIndex = currentLegendColumnIndex
      this.tableConfig.legendColumnIndex = oldStringColumnIndex
    } else {
      // Normal case: just set the legend column index
      this.tableConfig.legendColumnIndex = index
    }

    if (this.tableConfig.stringColumnIndex !== prevStringColumnIndex) {
      this.hasUserSelectedStringAxis = true
    }

    if (this.tableConfig.numberColumnIndices.includes(index)) {
      if (this.tableConfig.numberColumnIndices.length > 1) {
        this.tableConfig.numberColumnIndices = this.tableConfig.numberColumnIndices.filter((i) => i !== index)
        this.tableConfig.numberColumnIndex = this.tableConfig.numberColumnIndices[0]
      } else {
        this.tableConfig.numberColumnIndex = this.state.columns.find(
          (col) =>
            col.is_visible &&
            col.index !== index &&
            col.index !== this.tableConfig.numberColumnIndex2 &&
            col.index !== this.tableConfig.stringColumnIndex,
        )?.index
        this.tableConfig.numberColumnIndices = [this.tableConfig.numberColumnIndex]
      }
    }

    if (this.shouldGeneratePivotData()) {
      this.generatePivotData({ isFirstGeneration: false, dataChanged: true })
    }

    this.onTableConfigChange()
    this.forceUpdate()
  }

  onChangeNumberColumnIndices = (indices, indices2, newColumns) => {
    // A split chart has one value column, picked from the original columns
    if (this.getSplitSeriesConfig().isActive && indices?.length) {
      this.onSplitValueChange(indices[0])
      return
    }

    const isUsingPivotData = this.usePivotDataForChart()

    if (isUsingPivotData) {
      // In pivot mode the axis selector shows original columns, so `indices` are original-column
      // indices (tableConfig space). Store them on tableConfig and regenerate pivot — do NOT write
      // them into pivotTableConfig.numberColumnIndices, which must hold pivot-column indices.
      // After regeneration, setPivotTableConfig will compute valid pivot column indices.
      if (!this.tableConfig) this.tableConfig = {}
      if (indices?.length) {
        this.tableConfig.numberColumnIndices = indices
        this.tableConfig.numberColumnIndex = indices[0]
      }
      if (indices2?.length) {
        this.tableConfig.numberColumnIndices2 = indices2
        this.tableConfig.numberColumnIndex2 = indices2[0]
      }
      this.generatePivotData({ isFirstGeneration: false, dataChanged: false })
      this.onTableConfigChange()
      return
    }

    if (!this.tableConfig) {
      this.tableConfig = {}
    }

    if (indices) {
      this.tableConfig.numberColumnIndices = indices
      this.tableConfig.numberColumnIndex = indices[0]
    }

    if (indices2) {
      this.tableConfig.numberColumnIndices2 = indices2
      this.tableConfig.numberColumnIndex2 = indices2[0]
    }

    // Persist table config change directly. Avoid updateColumns/resetTableConfig path here,
    // which can re-derive number series and override user axis-selector choices (notably custom columns).
    this.onTableConfigChange()

    if (newColumns && this._isMounted) {
      this.setState((prevState) => ({
        columns: newColumns,
        aggConfig: this.getAggConfig(newColumns),
        columnChangeCount: prevState.columnChangeCount + 1,
        chartID: uuid(),
      }))
    } else if (this._isMounted) {
      this.setState({ chartID: uuid() })
    } else {
      this.forceUpdate()
    }
  }

  resetPivotTableConfig = () => {
    this.pivotTableConfig = undefined
    this.setPivotTableConfig()
  }

  setPivotTableConfig = (isFirstGeneration) => {
    const columns = this.pivotTableColumns

    if (!columns) {
      return
    }

    const prevPivotTableConfig = _cloneDeep(this.pivotTableConfig)

    if (!this.pivotTableConfig) {
      this.pivotTableConfig = {}
    }

    // Dashboards can pass a persisted pivotTableConfig via initialTableConfigs.
    // Seed it on first pivot generation so we honor saved pivot axis/series selections.
    if (isFirstGeneration && !this.pivotConfigInitializedFromProps) {
      const savedPivotConfig = this.props.initialTableConfigs?.pivotTableConfig
      if (savedPivotConfig) {
        this.pivotTableConfig = _cloneDeep(savedPivotConfig)
      }
      this.pivotConfigInitializedFromProps = true
    }

    // Set string type columns (ordinal axis)
    if (
      isFirstGeneration ||
      !this.pivotTableConfig.stringColumnIndices ||
      !(this.pivotTableConfig.stringColumnIndex >= 0)
    ) {
      const { stringColumnIndices, stringColumnIndex } = getStringColumnIndices(
        columns,
        'supportsPivot',
        this.ALLOW_NUMERIC_STRING_COLUMNS,
      )
      this.pivotTableConfig.stringColumnIndices = stringColumnIndices
      this.pivotTableConfig.stringColumnIndex = stringColumnIndex
    }

    // Set number type columns and number series columns (linear axis)
    if (isFirstGeneration || !this.pivotTableConfig.numberColumnIndices) {
      const {
        numberColumnIndex,
        numberColumnIndices,
        numberColumnIndex2,
        numberColumnIndices2,
        currencyColumnIndices,
        quantityColumnIndices,
        ratioColumnIndices,
        allNumberColumnIndices,
      } = getNumberColumnIndices(columns, this.usePivotDataForChart())

      this.pivotTableConfig.numberColumnIndices = numberColumnIndices
      this.pivotTableConfig.numberColumnIndex = numberColumnIndex
      this.pivotTableConfig.numberColumnIndices2 = numberColumnIndices2
      this.pivotTableConfig.numberColumnIndex2 = numberColumnIndex2
      this.pivotTableConfig.currencyColumnIndices = currencyColumnIndices
      this.pivotTableConfig.quantityColumnIndices = quantityColumnIndices
      this.pivotTableConfig.ratioColumnIndices = ratioColumnIndices
      this.pivotTableConfig.allNumberColumnIndices = allNumberColumnIndices
    }

    if (!_isEqual(prevPivotTableConfig, this.pivotTableConfig)) {
      this.onTableConfigChange()
    }
  }

  resetTableConfig = (newColumns) => {
    this.tableConfig = undefined
    this.setTableConfig(newColumns)
  }

  isColumnIndexValid = (index, columns) => {
    if (!columns?.length) {
      return false
    }

    return !!columns[index]
  }

  isColumnIndicesValid = (indices, columns) => {
    if (!indices?.length || !columns?.length) {
      return false
    }

    return indices.every((index) => this.isColumnIndexValid(index, columns))
  }

  hasIndex = (indices, index) => {
    return indices?.findIndex((i) => index === i) !== -1
  }

  setTableConfig = (newColumns) => {
    const columns = newColumns ?? this.getColumns()
    if (!columns) {
      return
    }

    const prevTableConfig = _cloneDeep(this.tableConfig)

    if (!this.tableConfig) {
      this.tableConfig = {}
    }

    const isPivot = false
    const defaultDateColumn = this.queryResponse?.data?.data?.default_date_column
    const { stringColumnIndices, stringColumnIndex } = getStringColumnIndices(
      columns,
      isPivot,
      this.ALLOW_NUMERIC_STRING_COLUMNS,
      defaultDateColumn,
    )

    // IMPORTANT: If stringColumnIndex is already set and valid, preserve it (don't use the one from getStringColumnIndices)
    const existingStringIndex = this.tableConfig?.stringColumnIndex
    const hasValidExistingStringIndex =
      existingStringIndex >= 0 && this.isColumnIndexValid(existingStringIndex, columns)

    let chosenStringIndex = hasValidExistingStringIndex ? existingStringIndex : stringColumnIndex

    this.tableConfig.stringColumnIndices = stringColumnIndices
    this.tableConfig.stringColumnIndex = chosenStringIndex

    const { amountOfNumberColumns } = getColumnTypeAmounts(columns) ?? {}

    const {
      allNumberColumnIndices,
      numberColumnIndex,
      numberColumnIndices,
      numberColumnIndex2,
      numberColumnIndices2,
      currencyColumnIndices,
      quantityColumnIndices,
      ratioColumnIndices,
    } = getNumberColumnIndices(
      columns,
      this.usePivotDataForChart(),
      this.queryResponse?.data?.data?.default_amount_column,
    )

    if (
      !this.tableConfig.numberColumnIndices?.length ||
      !(this.tableConfig.numberColumnIndex >= 0) ||
      !this.tableConfig.numberColumnIndices.includes(this.tableConfig.numberColumnIndex)
    ) {
      this.tableConfig.numberColumnIndices = numberColumnIndices
      this.tableConfig.numberColumnIndex = numberColumnIndex
      this.tableConfig.numberColumnIndices2 = numberColumnIndices2
      this.tableConfig.numberColumnIndex2 = numberColumnIndex2
      this.tableConfig.currencyColumnIndices = currencyColumnIndices
      this.tableConfig.quantityColumnIndices = quantityColumnIndices
      this.tableConfig.ratioColumnIndices = ratioColumnIndices
      this.tableConfig.allNumberColumnIndices = allNumberColumnIndices

      if (
        this.tableConfig.numberColumnIndex === this.tableConfig.stringColumnIndex &&
        this.tableConfig.numberColumnIndices.length > 1
      ) {
        const replacementIndex =
          allNumberColumnIndices?.find((index) => !this.tableConfig.stringColumnIndices?.includes(index)) ??
          allNumberColumnIndices?.find((index) => index !== this.tableConfig.stringColumnIndex)

        if (replacementIndex >= 0) {
          this.tableConfig.numberColumnIndex = replacementIndex
          this.tableConfig.numberColumnIndices = [replacementIndex]
        }
      }

      if (
        this.tableConfig.numberColumnIndex2 === this.tableConfig.stringColumnIndex &&
        this.tableConfig.numberColumnIndices.length > 1
      ) {
        this.tableConfig.numberColumnIndex2 = allNumberColumnIndices.find(
          (index) =>
            !this.tableConfig.stringColumnIndices?.includes(index) &&
            !this.tableConfig.numberColumnIndices?.includes(index),
        )
        if (this.tableConfig.numberColumnIndex2) {
          this.tableConfig.numberColumnIndices2 = [this.tableConfig.numberColumnIndex2]
        } else {
          this.tableConfig.numberColumnIndices2 = []
        }
      }
    } else if (
      this.isColumnIndexValid(this.tableConfig.numberColumnIndex, columns) &&
      (!this.isColumnIndicesValid(this.tableConfig.numberColumnIndices2, columns) ||
        !this.isColumnIndexValid(this.tableConfig.numberColumnIndex2, columns))
    ) {
      // There are enough number column indices to have a second, but the second doesn't exist
      const foundNumberColumnIndex2 = columns.findIndex(
        (col, index) =>
          index !== this.tableConfig.numberColumnIndex &&
          index !== this.tableConfig.stringColumnIndex &&
          isColumnNumberType(col) &&
          col.is_visible,
      )
      this.tableConfig.numberColumnIndex2 = foundNumberColumnIndex2 >= 0 ? foundNumberColumnIndex2 : undefined
      this.tableConfig.numberColumnIndices2 =
        this.tableConfig.numberColumnIndex2 !== undefined ? [this.tableConfig.numberColumnIndex2] : []
    } else if (this.numberIndicesArraysOverlap(this.tableConfig)) {
      // If either array contains all of the number columns, remove one of them
      if (this.tableConfig.numberColumnIndices.length === amountOfNumberColumns) {
        const indexToRemove = this.tableConfig.numberColumnIndices.findIndex(
          (i) => i !== this.tableConfig.numberColumnIndex,
        )
        if (indexToRemove !== -1) {
          this.tableConfig.numberColumnIndices = removeElementAtIndex(
            this.tableConfig.numberColumnIndices,
            indexToRemove,
          )
        }
      } else if (this.tableConfig.numberColumnIndices2.length === amountOfNumberColumns) {
        const indexToRemove = this.tableConfig.numberColumnIndices2.findIndex(
          (i) => i !== this.tableConfig.numberColumnIndex2,
        )
        if (indexToRemove !== -1) {
          this.tableConfig.numberColumnIndices2 = removeElementAtIndex(
            this.tableConfig.numberColumnIndices2,
            indexToRemove,
          )
        }
      }

      // Selected index is the same for both axes. Remove the overlapping values from the first axis
      if (this.tableConfig.numberColumnIndex === this.tableConfig.numberColumnIndex2) {
        const foundAlternativeIndex = columns.findIndex(
          (col, i) => col.is_visible && isColumnNumberType(col) && i !== this.tableConfig.numberColumnIndex,
        )
        this.tableConfig.numberColumnIndex2 = foundAlternativeIndex >= 0 ? foundAlternativeIndex : undefined

        // If the new columnIndex2 is valid and not already in the indices array, add it
        if (
          this.tableConfig.numberColumnIndex2 !== undefined &&
          this.tableConfig.numberColumnIndices2.indexOf(this.tableConfig.numberColumnIndex2) === -1
        ) {
          this.tableConfig.numberColumnIndices2.push(this.tableConfig.numberColumnIndex2)
        }
        if (_isEqual(this.tableConfig.numberColumnIndices2, this.tableConfig.numberColumnIndices)) {
          this.tableConfig.numberColumnIndices2.shift()
        }
      }

      // Filter out any remaining duplicate column indices
      const filteredIndices = this.tableConfig.numberColumnIndices.filter(
        (i) => i !== this.tableConfig.numberColumnIndex2 && !this.hasIndex(this.tableConfig.numberColumnIndices2, i),
      )
      if (filteredIndices.length) {
        this.tableConfig.numberColumnIndices = filteredIndices
      }
      const filteredIndices2 = this.tableConfig.numberColumnIndices2.filter(
        (i) => i !== this.tableConfig.numberColumnIndex && !this.hasIndex(this.tableConfig.numberColumnIndices, i),
      )
      if (filteredIndices2.length) {
        this.tableConfig.numberColumnIndices2 = filteredIndices2
      }
    }

    //Second axis indices had hidden columns
    if (this.tableConfig.numberColumnIndices2.find((i) => !!columns[i] && !columns[i]?.is_visible)) {
      const foundVisibleIndex = columns.findIndex(
        (col, i) =>
          col.is_visible &&
          isColumnNumberType(col) &&
          i !== this.tableConfig.numberColumnIndex &&
          i !== this.tableConfig.numberColumnIndex2,
      )
      this.tableConfig.numberColumnIndex2 = foundVisibleIndex >= 0 ? foundVisibleIndex : undefined
      this.tableConfig.numberColumnIndices2 =
        this.tableConfig.numberColumnIndex2 !== undefined ? [this.tableConfig.numberColumnIndex2] : []
    }

    // Set legend index if there should be one
    const legendColumnIndex = columns.findIndex(
      (col, i) => col.is_visible && col.groupable && i !== this.tableConfig.stringColumnIndex,
    )
    if (legendColumnIndex >= 0) {
      this.tableConfig.legendColumnIndex = legendColumnIndex
    }

    if (!_isEqual(prevTableConfig, this.tableConfig)) {
      // Don't propagate a config that is still invalid — saving a broken config to the parent
      // would re-trigger correction on the next render, creating a feedback loop.
      // When there is no response data yet (tile not executed) we skip this check since
      // isTableConfigValid always returns false without rows and we don't want to block resets.
      const hasResponseData = !!this.queryResponse?.data?.data?.rows?.length
      const newConfigIsValid =
        !hasResponseData || this.isTableConfigValid(this.tableConfig, this.getColumns(), this.state?.displayType)
      if (newConfigIsValid) {
        this.onTableConfigChange(this.hasCalledInitialTableConfigChange)
      }
    }
  }

  getPotentialDisplayTypes = () => {
    return this.getSupportedDisplayTypesMemoized(this.getColumns())
  }

  // getSupportedDisplayTypes scans every row (network graph and sankey support count unique
  // values per column), and render reaches it several times over - usePivotDataForChart,
  // potentiallySupportsPivot, the toolbars. A resize drag renders on every mouse move with
  // none of its inputs changing, which on a large answer made the scan a large share of the
  // drag. Keyed on everything it reads: the response, its rows and display_type (by identity
  // or value - the response is replaced, not edited, when rows change), the columns, and the
  // scalar arguments. Returns a copy so a caller can't alter the cached list, leaving out display
  // types whose feature toggle is off.
  getSupportedDisplayTypesMemoized = (columns) => {
    const args = {
      response: this.queryResponse,
      columns,
      dataLength: this.getDataLength(),
      pivotDataLength: this.getPivotDataLength(),
      isDataLimited: this.getIsDataLimited(),
      allowNumericStringColumns: this.ALLOW_NUMERIC_STRING_COLUMNS,
    }
    const key = [
      args.response,
      args.response?.data?.data?.rows,
      args.response?.data?.data?.display_type,
      args.columns,
      args.dataLength,
      args.pivotDataLength,
      args.isDataLimited,
      args.allowNumericStringColumns,
    ]

    const cached = this.supportedDisplayTypesCache
    if (!cached || cached.key.some((value, i) => value !== key[i])) {
      this.supportedDisplayTypesCache = { key, value: getSupportedDisplayTypes(args) }
    }

    const value = this.supportedDisplayTypesCache.value
    return Array.isArray(value) ? value.filter(isDisplayTypeEnabled) : value
  }

  isCurrentDisplayTypeValid = () => {
    if (!isDisplayTypeEnabled(this.state.displayType)) {
      return false
    }

    return isDisplayTypeValid(
      this.queryResponse,
      this.state.displayType,
      this.getDataLength(),
      this.getPivotDataLength(),
      this.getColumns(),
      this.getIsDataLimited(),
    )
  }

  getCurrentSupportedDisplayTypes = (newColumns) => {
    return this.getSupportedDisplayTypesMemoized(newColumns ?? this.getColumns())
  }

  setFilterFunction = (col) => {
    return createFilterFunction({ column: col, dataFormatting: this.props.dataFormatting })
  }

  setSorterFunction = (col) => {
    if (col.type === ColumnTypes.DATE || col.type === 'DATE_STRING') {
      return (a, b) => dateSortFn(a, b, col, 'isTable')
    } else if (col.type === 'STRING') {
      // Tabulator sometimes fails to sort string columns; force 'alphanum'
      return 'alphanum'
    }

    return 'alphanum'
  }

  setHeaderFilterPlaceholder = (col) => {
    if (col.type === ColumnTypes.DATE && !col.pivot) {
      return 'Pick range'
    }

    return 'Filter'
  }

  calculatePivotColumnMinWidth = (title) => {
    // Calculate min width dynamically based on title length
    if (!title) {
      return '104px'
    }
    const charWidth = 10 // pixels per character (approximate for default font)
    const extraSpace = 44 // padding (28px) + gap (3px) + arrow (7px)
    const calculatedWidth = Math.max(104, title.length * charWidth + extraSpace)
    return calculatedWidth + 'px'
  }

  getAggConfig = (columns) => {
    if (!columns) {
      return null
    }

    const aggConfig = {}
    columns.forEach((col) => {
      aggConfig[col.name] = col.aggType
    })

    return aggConfig
  }

  getDrilldownGroupby = (queryResponse, newCol) => {
    return queryResponse?.data?.data?.fe_req?.columns?.find((column) => newCol.name === column.name)
  }

  copyToClipboard = (text, element) => {
    const successTimeout = 1500
    const errorTimeout = 3000
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.className = 'hidden-clipboard-textarea'
    document.body.appendChild(textarea)
    try {
      textarea.select()
      textarea.setSelectionRange(0, textarea.value.length)
      const successful = document.execCommand('copy')
      if (successful) {
        element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.COPIED)
        setTimeout(() => {
          element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.DEFAULT)
        }, successTimeout)
      } else {
        element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.ERROR)
        setTimeout(() => {
          element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.DEFAULT)
        }, errorTimeout)
      }
    } catch (err) {
      console.error('Failed to copy: ', err)
      element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.ERROR)
      setTimeout(() => {
        element.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.DEFAULT)
      }, errorTimeout)
    } finally {
      document.body.removeChild(textarea)
    }
  }

  runValueActionCallbackForCell = (cell, e) => {
    // Tabulator's column definition only keeps Tabulator options (see ChataTable), so use our own column
    const column = this.getColumns()?.find((col) => col.field === cell.getField())
    const action = getValueAction(column)
    if (action?.type !== 'callback') {
      return
    }

    const cellValue = cell.getValue()
    const rowData = cell.getData()
    const row = {}
    this.getColumns()?.forEach((col) => {
      row[col.name] = rowData?.[col.field]
    })

    const context = {
      column: {
        name: column?.name,
        display_name: column?.display_name,
        type: column?.type,
        precision: column?.precision,
        dow_style: column?.dow_style,
      },
      formattedValue: formatElement({
        element: cellValue,
        column,
        config: getDataFormatting(this.props.dataFormatting),
        forExport: true,
      }),
      queryId: this.queryResponse?.data?.data?.query_id,
      queryText: this.queryResponse?.data?.data?.text,
      event: e,
    }

    runValueActionCallback({ action, value: cellValue, row, context, callbacks: this.props.valueActionCallbacks })
  }

  // The link around a cell's value in a column with a value_action. A link is a real anchor so
  // cmd/middle-click and "copy link" work; a callback is a button that calls the host app.
  // Clicks are handled in onTableCellClick. Returns the link and a visually hidden hint that
  // describes it ("Open in new tab", or the callback's tooltip) to screen readers.
  createValueActionLink = (cell, cellValue, action, formattedValue) => {
    if (!action || !hasValueActionValue(cellValue)) {
      return undefined
    }

    // A callback the host app hasn't registered would do nothing, so don't offer it
    if (action.type === 'callback' && !hasValueActionCallback(action, this.props.valueActionCallbacks)) {
      return undefined
    }

    let link
    if (action.type === 'link') {
      const url = buildValueActionUrl(action.url, cellValue)
      if (!url) {
        return undefined
      }

      link = document.createElement('a')
      link.href = url
      link.target = action.target
      link.rel = 'noopener noreferrer'
    } else {
      link = document.createElement('button')
      link.type = 'button'
    }

    link.className = VALUE_ACTION_LINK_CLASS

    // In its own element so a value too long for the cell ends in an ellipsis without cutting off the arrow
    const text = document.createElement('span')
    text.className = `${VALUE_ACTION_LINK_CLASS}-text`
    text.innerHTML = formattedValue ?? ''
    link.appendChild(text)

    const hint = document.createElement('span')
    hint.id = `${VALUE_ACTION_LINK_CLASS}-hint-${uuid()}`
    hint.className = `${VALUE_ACTION_LINK_CLASS}-hint`
    hint.textContent = getValueActionTooltip(action, this.props.valueActionCallbacks)
    link.setAttribute('aria-describedby', hint.id)

    // The cell is already the tooltip anchor (right-click to copy), so swap its text while over the link.
    // Read at hover time so a changed tooltip in valueActionCallbacks shows without re-rendering the table.
    link.addEventListener('mouseenter', () => {
      const tooltip = getValueActionTooltip(action, this.props.valueActionCallbacks)
      hint.textContent = tooltip
      cell.getElement()?.setAttribute('data-tooltip-content', tooltip)
    })
    link.addEventListener('mouseleave', () => {
      cell.getElement()?.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.DEFAULT)
    })

    return [link, hint]
  }

  addCopyToClipboardListener = (cellElement, cellValue, newCol, dataFormatting, tooltipId) => {
    cellElement.setAttribute('data-tooltip-id', tooltipId)
    cellElement.setAttribute('data-tooltip-content', TOOLTIP_COPY_TEXTS.DEFAULT)

    const prev = this.cellContextMenuHandlers.get(cellElement)
    if (prev) {
      cellElement.removeEventListener('contextmenu', prev)
    }

    const handler = (e) => {
      // Leave right-click on a value's link to the browser, so it shows its own link menu
      if (e.target?.closest?.(`.${VALUE_ACTION_LINK_CLASS}`)) {
        return
      }

      e.preventDefault()
      e.stopPropagation()
      const textToCopy = formatElement({
        element: cellValue,
        column: newCol,
        config: dataFormatting,
        forExport: true,
      })
      this.copyToClipboard(textToCopy, cellElement)
    }

    this.cellContextMenuHandlers.set(cellElement, handler)
    cellElement.addEventListener('contextmenu', handler)
  }

  detectQuantityType = (rows, colIndex) => {
    if (!rows?.length) return 'float'
    for (const row of rows) {
      const val = row?.[colIndex]
      if (val === null || val === undefined) continue
      const num = typeof val === 'number' ? val : parseFloat(val)
      if (!isNaN(num) && num % 1 !== 0) return 'float'
    }
    return 'integer'
  }

  formatColumnsForTable = (columns, _additionalSelects = [], aggConfig = {}) => {
    // todo: do this inside of chatatable
    if (!columns) {
      return null
    }

    const rows = this.queryResponse?.data?.data?.rows

    const formattedColumns = columns.map((col, i) => {
      const newCol = _cloneDeep(col)

      newCol.id = col.id ?? uuid()
      newCol.field = `${i}`
      newCol.title = col.display_name

      newCol.mutateLink = 'Custom'

      // Visibility flag: driven by client-side columnVisibility map; defaults to true (API is_visible is deprecated)
      const visOverride = this.initialColumnVisibility?.[col.name]
      const isVisible = visOverride !== undefined ? visOverride : true
      newCol.visible = isVisible
      newCol.download = isVisible
      newCol.is_visible = isVisible

      // Preserve frozen state across rebuilds, matched by name; falls back to initialFrozenColumns pre-mount.
      const prevCol = this.state?.columns?.find((c) => c.name === col.name)
      newCol.frozen = prevCol?.frozen ?? col.frozen ?? this.initialFrozenColumns.includes(col.name)

      newCol.minWidth = '90px'
      if (newCol.type === ColumnTypes.DATE) {
        newCol.minWidth = '125px'
      }

      newCol.maxWidth = false

      if (isColumnNumberType(newCol)) {
        newCol.hozAlign = 'right'
      } else {
        newCol.hozAlign = 'center'
      }

      const drilldownGroupby = this.getDrilldownGroupby(this.queryResponse, newCol)

      newCol.cssClass = `${newCol.type}`
      if (drilldownGroupby) {
        newCol.cssClass = `${newCol.cssClass} DRILLDOWN`
      }

      const valueAction = getValueAction(newCol)

      // Cell formatting
      const formatCell = (cell, onRendered, { withValueAction }) => {
        const cellValue = cell.getValue()
        const wrapper = document.createElement('div')
        wrapper.className = 'react-autoql-cell-value-wrapper'
        const valueContainer = document.createElement('div')
        valueContainer.className = 'react-autoql-cell-value'
        const formattedValue = formatElement({
          element: cellValue,
          column: newCol,
          config: getDataFormatting(this.props.dataFormatting),
          htmlElement: cell.getElement(),
        })

        const valueActionElements = withValueAction
          ? this.createValueActionLink(cell, cellValue, valueAction, formattedValue)
          : undefined
        if (valueActionElements) {
          valueContainer.append(...valueActionElements)
        } else {
          valueContainer.innerHTML = formattedValue ?? ''
        }

        wrapper.appendChild(valueContainer)

        if (cellValue != null && cellValue !== '') {
          onRendered(() => {
            const cellElement = cell.getElement()
            this.addCopyToClipboardListener(
              cellElement,
              cellValue,
              newCol,
              getDataFormatting(this.props.dataFormatting),
              this.props.tooltipID ?? this.TOOLTIP_ID,
            )
          })
        }

        return wrapper
      }

      newCol.formatter = (cell, formatterParams, onRendered) => formatCell(cell, onRendered, { withValueAction: true })

      // Copying, HTML export and printing get the plain value, without the link. Pivot columns,
      // which are built from these ones, use it as their formatter too.
      newCol.formatterClipboard = (cell, formatterParams, onRendered) =>
        formatCell(cell, onRendered, { withValueAction: false })
      newCol.formatterHtmlOutput = newCol.formatterClipboard
      newCol.formatterPrint = newCol.formatterClipboard

      // Always enable header filtering; display only when toggled
      newCol.headerFilter = col.headerFilter ?? 'input'
      newCol.headerFilterPlaceholder = this.setHeaderFilterPlaceholder(newCol)
      newCol.headerFilterLiveFilter = false

      // Use custom header filters for cells displayed differently than raw data
      newCol.headerFilterFunc = this.setFilterFunction(newCol)

      // Allow proper chronological sorting for date strings
      newCol.sorter = this.setSorterFunction(newCol)
      newCol.headerSort = col.headerSort ?? !!this.props.enableTableSorting
      newCol.headerSortStartingDir = 'desc'
      newCol.headerClick = (e, col) => {
        // Restore redraw so Tabulator sorting works, it will be disabled afterwards
        if (this.state.displayType === 'table') {
          this.tableRef?.ref?.restoreRedraw()
        } else if (this.state.displayType === 'pivot_table') {
          this.pivotTableRef?.ref?.restoreRedraw()
        }
      }

      // Column header context menu
      // Keep for future use
      // newCol.headerContextMenu = [
      //   {
      //     label: 'Hide Column',
      //     action: function (e, column, a, b, c) {
      //       column.hide()
      //     },
      //   },
      // ]

      // Show drilldown filter value in column title so user knows they can't filter on this column
      if (drilldownGroupby) {
        newCol.isDrilldownColumn = true
        newCol.tooltipTitle = newCol.title
        newCol.title = `${newCol.title} <em>(Clicked: "${drilldownGroupby.value}")</em>`
      }

      // Set aggregate type is data is list query
      let aggType = col.aggType
      if (aggConfig?.[col?.name]) {
        aggType = aggConfig[col.name]
      }
      if (isColumnNumberType(col)) {
        if (isListQuery(columns)) {
          newCol.aggType = aggType || AggTypes.SUM
        }
      } else {
        // A non-numeric column can only ever be aggregated by counting - summing labels yields 0 for
        // every group, which draws an empty chart. List queries already tagged these COUNT; the same
        // holds whenever a groupable column ends up on the number axis, e.g. once the only number
        // column is hidden.
        newCol.aggType = aggType || AggTypes.COUNT
      }

      // Check if a date range is available
      const dateRange = this.columnDateRanges.find((rangeObj) => {
        return newCol.type === ColumnTypes.DATE && (rangeObj.columnName === newCol.display_name || !!newCol.groupable)
      })

      if (dateRange) {
        newCol.dateRange = dateRange
      }

      const displayOverrides = this.getDisplayOverridesFromResponse(this.queryResponse)
      if (displayOverrides && isColumnNumberType(newCol)) {
        const customSelect = displayOverrides.find((select) => {
          return select.english === newCol.display_name
        })

        if (customSelect || newCol.is_custom) {
          newCol.custom = true
        }
        // Re-attach persisted token list for nested custom column composition
        if (customSelect?.column_fn?.length) {
          newCol.columnFnArray = customSelect.column_fn
        }
      }

      if (newCol.type === ColumnTypes.QUANTITY) {
        newCol.quantity_type = col.quantity_type ?? this.detectQuantityType(rows, i)
      }

      return newCol
    })

    return formattedColumns
  }

  // Reapply user drag-order by name for display only - never apply this to this.state.columns itself.
  reorderColumnsByUserOrder = (columns) => {
    if (!this.columnOrder?.length || !columns?.length) {
      return columns
    }

    const orderIndex = new Map(this.columnOrder.map((name, i) => [name, i]))
    return [...columns].sort((a, b) => {
      const aIdx = orderIndex.has(a.name) ? orderIndex.get(a.name) : Infinity
      const bIdx = orderIndex.has(b.name) ? orderIndex.get(b.name) : Infinity
      return aIdx - bIdx
    })
  }

  getOrderedTableColumns = () => this.reorderColumnsByUserOrder(this.state.columns)

  formatDatePivotYear = (data, dateColumnIndex) => {
    const columns = this.getColumns()
    if (columns[dateColumnIndex].type === ColumnTypes.DATE) {
      const dayJSObj = getDayJSObj({
        value: data[dateColumnIndex],
        column: columns[dateColumnIndex],
        config: this.props.dataFormatting,
      })
      return dayJSObj.year().toString()
    }
    return dayjs(data[dateColumnIndex]).format('YYYY')
  }

  formatDatePivotMonth = (data, dateColumnIndex) => {
    const columns = this.getColumns()
    if (columns[dateColumnIndex].type === ColumnTypes.DATE) {
      const dayJSObj = getDayJSObj({
        value: data[dateColumnIndex],
        column: columns[dateColumnIndex],
        config: this.props.dataFormatting,
      })
      return dayJSObj.format('MMMM')
    }
    return dayjs(data[dateColumnIndex]).format('MMMM')
  }

  generateDatePivotData = (newTableData) => {
    try {
      const columns = this.getColumns()
      const dateColumnIndex = getDateColumnIndex(columns)
      let numberColumnIndex = this.tableConfig.numberColumnIndex
      if (!(numberColumnIndex >= 0)) {
        numberColumnIndex = columns.findIndex(
          (col, index) => col.is_visible && index !== dateColumnIndex && isColumnNumberType(col),
        )
      }
      const tableData = newTableData || this.queryResponse?.data?.data?.rows

      const allYears = tableData.map((d) => {
        if (columns[dateColumnIndex].type === ColumnTypes.DATE) {
          const dayJSObj = getDayJSObj({
            value: d[dateColumnIndex],
            column: columns[dateColumnIndex],
            config: this.props.dataFormatting,
          })
          return dayJSObj.year()
        }
        return Number(dayjs(d[dateColumnIndex]).format('YYYY'))
      })

      const uniqueYears = uniqueValues(allYears)
        .sort()
        .reduce((map, title, i) => {
          map[title] = i + 1
          return map
        }, {})

      const origDateColumn = columns[dateColumnIndex]

      const pivotMonthColumn = {
        ...origDateColumn,
        formatter: origDateColumn.formatterClipboard, // Pivot cells have no value links
        title: 'Month',
        name: 'Month',
        field: '0',
        resizable: true,
        minWidth: this.calculatePivotColumnMinWidth('Month'),
        frozen: true,
        visible: true,
        is_visible: true,
        type: 'DATE_STRING',
        datePivot: true,
        origColumn: origDateColumn,
        pivot: true,
        cssClass: 'pivot-category',
        sorter: (a, b) => dateSortFn(a, b, origDateColumn, 'isTable'),
        headerFilter: false,
        headerFilterLiveFilter: false,
        headerFilterPlaceholder: 'filter...',
      }

      // Generate new column array
      const pivotTableColumns = [
        {
          ...pivotMonthColumn,
          formatter: (cell) =>
            formatElement({
              element: cell.getValue(),
              column: pivotMonthColumn,
              config: getDataFormatting(this.props.dataFormatting),
              htmlElement: cell.getElement(),
            }),
        },
      ]

      Object.keys(uniqueYears).forEach((year, i) => {
        pivotTableColumns.push({
          ...columns[numberColumnIndex],
          formatter: columns[numberColumnIndex].formatterClipboard, // Pivot cells have no value links
          origColumn: columns[numberColumnIndex],
          origValues: {},
          name: year,
          title: year,
          display_name: year,
          field: `${i + 1}`,
          visible: true,
          is_visible: true,
          headerFilter: false,
          headerFilterLiveFilter: false,
        })
      })

      const pivotTableData = this.makeEmptyArrayShared(
        Object.keys(uniqueYears).length + 1,
        MONTH_NAMES.length,
        undefined,
      )
      const pivotOriginalColumnData = {}

      // Populate first column
      MONTH_NAMES.forEach((month, i) => {
        pivotTableData[i][0] = month
      })

      // Populate remaining columns
      tableData.forEach((row) => {
        const year = this.formatDatePivotYear(row, dateColumnIndex)
        const month = this.formatDatePivotMonth(row, dateColumnIndex)

        const yearNumber = uniqueYears[year]
        const monthNumber = MONTH_NAMES.findIndex((m) => month === m)

        const pivotColumnIndex = pivotTableColumns.findIndex((col) => col.name === year)

        if (monthNumber >= 0 && yearNumber) {
          const val = Number(row[numberColumnIndex])
          if (Number.isFinite(val)) {
            const existing = Number(pivotTableData[monthNumber][yearNumber]) || 0
            pivotTableData[monthNumber][yearNumber] = existing + val
            pivotOriginalColumnData[year] = {
              ...pivotOriginalColumnData[year],
              [month]: row[dateColumnIndex],
            }
            pivotTableColumns[pivotColumnIndex].origValues[month] = {
              name: columns[dateColumnIndex]?.name,
              drill_down: columns[dateColumnIndex]?.drill_down,
              value: row[dateColumnIndex] || '',
            }
          }
        }
      })

      this.pivotOriginalColumnData = pivotOriginalColumnData
      this.pivotTableColumns = pivotTableColumns
      this.pivotTableData = pivotTableData
      this.numberOfPivotTableRows = 12
      this.setPivotTableConfig()
    } catch (error) {
      console.error(error)
      const supportedDisplayTypes = this.getCurrentSupportedDisplayTypes()
      this.setState({
        displayType: 'table',
        supportedDisplayTypes: supportedDisplayTypes.filter((displayType) => displayType !== 'pivot_table'),
      })
    }
  }

  // The chart is drawn from the pivot, so whichever columns this drops are gone from the
  // chart too. Cutting the alphabetical tail used to drop the biggest series whenever it
  // sorted late; keep the largest instead (or the first, for ordinal headers like rounds),
  // and fold the rest into "Other" when the values can be summed.
  limitPivotTableByColumns = (
    uniqueRowHeaders,
    uniqueColumnHeaders,
    { magnitudes, isOrdinal = false, allowOtherColumn = false } = {},
  ) => {
    const originalRowCount = uniqueRowHeaders.length
    const originalColumnCount = uniqueColumnHeaders.length

    if (originalColumnCount <= this.MAX_PIVOT_TABLE_COLUMNS) {
      return {
        rowHeaders: uniqueRowHeaders,
        columnHeaders: uniqueColumnHeaders,
        droppedColumnHeaders: [],
        isLimited: false,
      }
    }

    const { keptHeaders, droppedHeaders } = selectPivotColumnHeaders({
      headers: uniqueColumnHeaders,
      maxColumns: this.MAX_PIVOT_TABLE_COLUMNS,
      magnitudes,
      isOrdinal,
      reserveOther: allowOtherColumn,
    })

    return {
      rowHeaders: uniqueRowHeaders,
      columnHeaders: keptHeaders,
      droppedColumnHeaders: droppedHeaders,
      hasOtherColumn: allowOtherColumn && droppedHeaders.length > 0,
      isOrdinal,
      isLimited: true,
      originalRowCount,
      originalColumnCount,
    }
  }

  // One wording for the pivot column limit, shared by the pivot table and the chart drawn
  // from it, so neither falls back to the row-limit message when the rows were never cut.
  getPivotColumnLimitMessage = () => {
    if (!this.pivotTableDataLimited) {
      return undefined
    }

    const languageCode = getDataFormatting(this.props.dataFormatting).languageCode
    const format = (n) => new Intl.NumberFormat(languageCode, {}).format(n ?? 0)
    const shownCount = this.pivotTableShownColumnCount ?? this.MAX_PIVOT_TABLE_COLUMNS
    const droppedCount = this.pivotTableDroppedColumnCount ?? 0

    const intro = `To optimize performance, the pivot is limited to <em>${format(
      this.MAX_PIVOT_TABLE_COLUMNS,
    )}</em> columns, and this data has <em>${format(this.pivotTableTotalColumns)}</em>.`

    const which = this.pivotTableColumnsKeptInOrder
      ? `The first <em>${format(shownCount)}</em> are shown in order`
      : `The <em>${format(shownCount)}</em> with the largest totals are shown`

    const rest = this.pivotTableHasOtherColumn
      ? `the other <em>${format(droppedCount)}</em> are combined into "Other".`
      : `the other <em>${format(droppedCount)}</em> are left out.`

    return `${intro} ${which}; ${rest} Try switching the axes or filtering to see every column.`
  }

  generatePivotTableData = ({ isFirstGeneration } = {}) => {
    try {
      this.pivotTableDataLimited = false
      this.pivotTableHasOtherColumn = false
      this.pivotTableColumnsKeptInOrder = false
      this.pivotTableShownColumnCount = undefined
      this.pivotTableDroppedColumnCount = 0
      this.pivotTableID = uuid()

      let tableData = _cloneDeep(this.queryResponse?.data?.data?.rows) || []

      // Ensure tableConfig has valid indices by calling setTableConfig if needed
      const columns = this.getColumns() || []
      if (!this.tableConfig || !this.isColumnIndexValid(this.tableConfig.stringColumnIndex, columns)) {
        this.setTableConfig(columns)
      }

      // Use validated indices from tableConfig
      const sIdx = this.tableConfig.stringColumnIndex
      const lIdx = this.tableConfig.legendColumnIndex
      const nIdx = this.tableConfig.numberColumnIndex

      // Preserve original row[0] !== null filter
      tableData = (tableData || []).filter((row) => row?.[0] !== null)

      tableData = tableData.filter((row) => {
        const stringVal = row?.[sIdx]
        const legendVal = row?.[lIdx]
        const numVal = row?.[nIdx]

        const isStringEmpty = stringVal === null || stringVal === undefined || `${stringVal}`.toString().trim() === ''
        const isLegendEmpty = legendVal === null || legendVal === undefined || `${legendVal}`.toString().trim() === ''
        const isNumEmpty = numVal === null || numVal === undefined || Number.isNaN(Number(numVal))

        return !isStringEmpty && !isLegendEmpty && !isNumEmpty
      })

      if (this.formattedTableParams?.filters?.length) {
        this.formattedTableParams.filters.forEach((filter, idx) => {
          const filterColumnIndex = columns.find((col) => col.id === filter.id)?.index
          if (filterColumnIndex !== undefined) {
            let op = filter.operator,
              val = filter.value
            const parsed = extractOperatorFromValue(filter.value)
            if (parsed) {
              op = parsed.operator
              val = parsed.cleanValue
            }
            tableData = filterDataByColumn(tableData, columns, filterColumnIndex, val, op)
          }
        })
      }

      // Apply any active Tabulator header filters so the pivot reflects the filtered table view
      try {
        const headerFilters = this.getTabulatorHeaderFilters?.()
        if (headerFilters) {
          const filters = Array.isArray(headerFilters)
            ? headerFilters.map((f) => ({
                field: f.field ?? f[0],
                value: f.value ?? f[1],
                type: f.type,
                operator: f.operator,
              }))
            : Object.entries(headerFilters).map(([field, value]) => ({
                field,
                value,
                type: undefined,
                operator: undefined,
              }))

          filters.forEach(({ field, value, type, operator }, idx) => {
            if (field === undefined || value === undefined) {
              return
            }
            if (typeof value === 'string' && value.trim() === '') {
              return
            }

            // Skip custom filter functions (e.g., date range pickers)
            if (typeof type === 'function') {
              return
            }

            let columnIndex = parseInt(field, 10)
            if (isNaN(columnIndex)) {
              columnIndex = columns.find((col) => col.field === field || col.id === field)?.index
            }

            if (columnIndex !== undefined) {
              let op = type || operator
              let val = value
              const parsed = extractOperatorFromValue(value)
              if (parsed) {
                op = parsed.operator
                val = parsed.cleanValue
              }
              tableData = filterDataByColumn(tableData, columns, columnIndex, val, op)
            }
          })
        }
      } catch (err) {
        // ignore header filter parsing errors and continue
      }

      const userSorters = this.formattedTableParams?.sorters || []
      let sortedData = null
      if (userSorters.length > 0) {
        const primary = userSorters[0]
        let sortColumnIndex = columns.find((col) => col.id === primary?.id)?.index
        if (sortColumnIndex === undefined && primary?.field !== undefined) {
          const parsed = parseInt(primary.field, 10)
          sortColumnIndex = !isNaN(parsed) ? parsed : columns.find((col) => col.field === primary.field)?.index
        }
        const sortDirection = (primary?.sort || primary?.dir)?.toString().toUpperCase() === 'DESC' ? 'desc' : 'asc'
        if (sortColumnIndex !== undefined) {
          sortedData = sortDataByColumn(tableData, columns, sortColumnIndex, sortDirection)
        }
      }
      if (!sortedData) sortedData = sortDataByDate(tableData, columns, 'desc', 'isTable')

      // Build unique header lists, stripping out null/undefined/empty-string values
      // Use sortedData (not tableData) to extract unique column headers
      // This ensures headers are extracted from the correctly sorted/filtered data
      let uniqueRowHeaders = uniqueValues(
        sortedData.map((d) => d[sIdx]).filter((v) => v !== null && v !== undefined && `${v}`.toString().trim() !== ''),
      )

      let uniqueColumnHeaders = uniqueValues(
        sortedData.map((d) => d[lIdx]).filter((v) => v !== null && v !== undefined && `${v}`.toString().trim() !== ''),
      )

      // Guard: If after filtering we have no data, don't attempt to create pivot table
      // This prevents malformed column structures when filter results in 0 rows
      if (
        !uniqueRowHeaders ||
        uniqueRowHeaders.length === 0 ||
        !uniqueColumnHeaders ||
        uniqueColumnHeaders.length === 0
      ) {
        this.pivotTableColumns = []
        this.pivotTableData = []
        this.numberOfPivotTableRows = 0
        this.setPivotTableConfig(true)
        if (this._isMounted) {
          this.forceUpdate()
        }
        return
      }

      let newStringColumnIndex = sIdx
      let newLegendColumnIndex = lIdx

      const hasSavedAxisConfig =
        this.tableConfig &&
        this.isColumnIndexValid(this.tableConfig.stringColumnIndex, columns) &&
        this.isColumnIndexValid(this.tableConfig.legendColumnIndex, columns)

      let didSwapAxes = false
      // Only allow axis swapping/changing on first generation, never when called from sort
      if (isFirstGeneration && !hasSavedAxisConfig) {
        // Skip switching if user has saved preferences
        // Check if swapping would prevent a data limit warning
        const wouldExceedLimit = uniqueColumnHeaders?.length > this.MAX_PIVOT_TABLE_COLUMNS
        const swappingWouldHelp = wouldExceedLimit && uniqueRowHeaders?.length <= this.MAX_PIVOT_TABLE_COLUMNS

        // Also check original swap conditions
        const originalSwapCondition =
          (isColumnDateType(columns[lIdx]) && uniqueColumnHeaders?.length >= uniqueRowHeaders?.length) ||
          (uniqueColumnHeaders?.length > uniqueRowHeaders?.length &&
            (!isColumnDateType(columns[sIdx]) || uniqueColumnHeaders.length > MAX_LEGEND_LABELS))

        if (swappingWouldHelp || originalSwapCondition) {
          newStringColumnIndex = lIdx
          newLegendColumnIndex = sIdx

          const tempValues = [...uniqueRowHeaders]
          uniqueRowHeaders = [...uniqueColumnHeaders]
          uniqueColumnHeaders = tempValues
          didSwapAxes = true
        }
      }

      // Only try to fix non-groupable columns on first generation
      // When sorting, preserve the current column indices
      if (isFirstGeneration) {
        try {
          if (!columns[newStringColumnIndex]?.groupable) {
            const found = columns.findIndex((col, i) => col?.groupable && i !== newLegendColumnIndex)
            if (found >= 0) {
              newStringColumnIndex = found
            }
          }

          if (!columns[newLegendColumnIndex]?.groupable) {
            const found = columns.findIndex((col, i) => col?.groupable && i !== newStringColumnIndex)
            if (found >= 0) {
              newLegendColumnIndex = found
            }
          }
        } catch (e) {
          /* ignore */
        }
      }

      const legendColumn = columns[newLegendColumnIndex]
      const isLegendDate = isColumnDateType(legendColumn)
      const isOrdinalLegend = isOrdinalPivotHeader(uniqueColumnHeaders, isLegendDate)

      // Display order. Dates keep the order the data is sorted in; other ordinal headers go
      // in their natural order (Round 2 before Round 10); names go alphabetically so they
      // are easy to find in the table.
      if (isOrdinalLegend && !isLegendDate) {
        uniqueColumnHeaders.sort(naturalCompare)
      } else if (
        isColumnStringType(legendColumn) &&
        !isLegendDate &&
        !isColumnDateType(columns[newStringColumnIndex])
      ) {
        uniqueColumnHeaders.sort(naturalCompare)
      }

      // Limit by number of columns. Which columns survive is decided by size (or order, for
      // ordinal headers), not by where they land in the display order above.
      const allowOtherColumn = canAggregateIntoOther(columns[nIdx])
      const limitResult = this.limitPivotTableByColumns(uniqueRowHeaders, uniqueColumnHeaders, {
        magnitudes:
          uniqueColumnHeaders.length > this.MAX_PIVOT_TABLE_COLUMNS
            ? getPivotColumnMagnitudes(sortedData, newLegendColumnIndex, nIdx)
            : undefined,
        isOrdinal: isOrdinalLegend,
        allowOtherColumn,
      })
      uniqueRowHeaders = limitResult.rowHeaders
      uniqueColumnHeaders = limitResult.columnHeaders

      // Membership lookup for the "Other" column. Keyed like uniqueColumnHeadersObj below,
      // so a header matches here exactly when it would have matched a column of its own.
      let otherColumnHeadersObj
      if (limitResult.isLimited) {
        this.pivotTableDataLimited = true
        this.pivotTableTotalRows = limitResult.originalRowCount
        this.pivotTableTotalColumns = limitResult.originalColumnCount
        this.pivotTableHasOtherColumn = !!limitResult.hasOtherColumn
        this.pivotTableColumnsKeptInOrder = !!limitResult.isOrdinal
        this.pivotTableShownColumnCount = uniqueColumnHeaders.length
        this.pivotTableDroppedColumnCount = limitResult.droppedColumnHeaders.length

        if (limitResult.hasOtherColumn) {
          otherColumnHeadersObj = limitResult.droppedColumnHeaders.reduce((map, title) => {
            map[title] = true
            return map
          }, {})
        }
      }

      const uniqueRowHeadersObj = uniqueRowHeaders.reduce((map, title, i) => {
        map[title] = i
        return map
      }, {})

      const uniqueColumnHeadersObj = uniqueColumnHeaders.reduce((map, title, i) => {
        map[title] = i
        return map
      }, {})

      this.pivotColumnHeaders = uniqueColumnHeadersObj
      this.pivotRowHeaders = uniqueRowHeadersObj
      this.tableConfig.legendColumnIndex = newLegendColumnIndex
      this.tableConfig.stringColumnIndex = newStringColumnIndex
      this.tableConfig.stringColumnIndices = [newStringColumnIndex]

      // Generate new column array
      const pivotTableColumns = []

      // First column will be the row headers defined by the string column
      pivotTableColumns.push({
        ...columns[newStringColumnIndex],
        formatter: columns[newStringColumnIndex].formatterClipboard, // Pivot cells have no value links
        id: `pivot-col-0`, // Stable ID based on field
        index: 0, // Set index to match array position for sortDataByColumn
        frozen: true,
        visible: true,
        is_visible: true,
        field: '0',
        resizable: true,
        origColumn: columns[newStringColumnIndex],
        minWidth: this.calculatePivotColumnMinWidth(columns[newStringColumnIndex].display_name),
        cssClass: 'pivot-category',
        pivot: true,
        headerFilter: false,
        headerFilterLiveFilter: false,
      })

      uniqueColumnHeaders.forEach((columnName, i) => {
        const formattedColumnName = formatElement({
          element: columnName,
          column: columns[newLegendColumnIndex],
          config: getDataFormatting(this.props.dataFormatting),
        })

        const newPivotCol = {
          ...columns[nIdx],
          formatter: columns[nIdx].formatterClipboard,
          id: `pivot-col-${i + 1}`, // Stable ID based on field index
          index: i + 1, // Set index to match array position for sortDataByColumn
          origColumn: columns[nIdx],
          origPivotColumn: columns[newLegendColumnIndex],
          origValues: {},
          name: columnName,
          title: formattedColumnName,
          display_name: formattedColumnName,
          field: `${i + 1}`,
          visible: true,
          is_visible: true,
          headerFilter: false,
          headerFilterLiveFilter: false,
          headerSort: true,
        }

        pivotTableColumns.push(newPivotCol)
      })

      let otherColIndex
      if (otherColumnHeadersObj) {
        otherColIndex = uniqueColumnHeaders.length + 1
        const droppedCount = limitResult.droppedColumnHeaders.length
        const otherTitle = `Other (${new Intl.NumberFormat(
          getDataFormatting(this.props.dataFormatting).languageCode,
          {},
        ).format(droppedCount)})`

        pivotTableColumns.push({
          ...columns[nIdx],
          formatter: columns[nIdx].formatterClipboard,
          id: `pivot-col-${otherColIndex}`,
          index: otherColIndex,
          origColumn: columns[nIdx],
          origPivotColumn: legendColumn,
          origValues: {},
          name: PIVOT_OTHER_COLUMN_NAME,
          title: otherTitle,
          display_name: otherTitle,
          tooltipTitle: `Combined total of the ${droppedCount} smaller columns that did not fit in the pivot`,
          field: `${otherColIndex}`,
          visible: true,
          is_visible: true,
          headerFilter: false,
          headerFilterLiveFilter: false,
          headerSort: true,
          isPivotOtherColumn: true,
        })
      }

      const pivotTableData = this.makeEmptyArrayShared(pivotTableColumns.length, uniqueRowHeaders.length, undefined)

      let aggregatedRowCount = 0
      let skippedRowCount = 0
      const skippedRowExamples = []
      sortedData.forEach((row, rowIdx) => {
        const pivotRowIndex = uniqueRowHeadersObj[row[newStringColumnIndex]]
        const pivotRowHeaderValue = row[newStringColumnIndex]
        if (!pivotRowHeaderValue || pivotRowIndex === undefined || !pivotTableData[pivotRowIndex]) {
          skippedRowCount += 1
          if (skippedRowExamples.length < 20) {
            skippedRowExamples.push({
              rowPreview: row.slice ? row.slice(0, 6) : row,
              pivotRowHeaderValue,
              pivotRowIndex,
            })
          }
          return
        }

        // Populate first column
        pivotTableData[pivotRowIndex][0] = pivotRowHeaderValue

        // Populate remaining columns (accumulate numeric values)
        const pivotColumnIndex = uniqueColumnHeadersObj[row[newLegendColumnIndex]]
        if (pivotColumnIndex !== undefined) {
          const colIndex = pivotColumnIndex + 1
          const val = Number(row[nIdx])
          if (Number.isFinite(val)) {
            const existing = Number(pivotTableData[pivotRowIndex][colIndex]) || 0
            pivotTableData[pivotRowIndex][colIndex] = existing + val
            if (pivotTableColumns[colIndex]) {
              pivotTableColumns[colIndex].origValues[pivotRowHeaderValue] = {
                name: columns[newStringColumnIndex]?.name,
                drill_down: columns[newStringColumnIndex]?.drill_down,
                value: pivotRowHeaderValue,
              }
            }
            aggregatedRowCount += 1
          }
        } else if (otherColIndex !== undefined && otherColumnHeadersObj[row[newLegendColumnIndex]]) {
          const val = Number(row[nIdx])
          if (Number.isFinite(val)) {
            const existing = Number(pivotTableData[pivotRowIndex][otherColIndex]) || 0
            pivotTableData[pivotRowIndex][otherColIndex] = existing + val
            aggregatedRowCount += 1
          }
        }
      })

      this.pivotTableColumns = pivotTableColumns
      let finalPivotTableData = pivotTableData

      // Apply sorting to pivot table data if user sorted a pivot column
      const pivotSorters = this.formattedTableParams?.sorters || []
      if (pivotSorters.length > 0) {
        const primarySort = pivotSorters[0]
        // Check if this is a pivot column sort (field is a number string like "1", "2", etc.)
        const pivotColumnField = primarySort?.field
        const pivotColumnIndex = parseInt(pivotColumnField, 10)

        if (!isNaN(pivotColumnIndex) && pivotColumnIndex >= 0) {
          const sortDirection =
            (primarySort?.sort || primarySort?.dir)?.toString().toUpperCase() === 'DESC' ? 'desc' : 'asc'

          // Sort the pivot data by the specified column
          finalPivotTableData = [...pivotTableData].sort((a, b) => {
            const aVal = a[pivotColumnIndex]
            const bVal = b[pivotColumnIndex]

            // Handle null/undefined values
            if (aVal === null || aVal === undefined) return 1
            if (bVal === null || bVal === undefined) return -1

            // Numeric comparison
            const aNum = Number(aVal)
            const bNum = Number(bVal)

            if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
              return sortDirection === 'asc' ? aNum - bNum : bNum - aNum
            }

            // String comparison as fallback
            const aStr = String(aVal)
            const bStr = String(bVal)
            return sortDirection === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr)
          })
        }
      }

      this.pivotTableData = finalPivotTableData
      this.numberOfPivotTableRows = this.pivotTableData?.length ?? 0
      this.setPivotTableConfig(true)
      if (this._isMounted) {
        this.forceUpdate()
      }
    } catch (error) {
      console.error(error)
    }
  }

  onSuggestionClick = async ({ query, queryId, userSelection, isButtonClick, skipQueryValidation, source }) => {
    // Only call suggestion endpoint if clicked from suggestion list, not query validation
    if (!userSelection) {
      sendSuggestion({
        ...getAuthentication(this.props.authentication),
        queryId,
        suggestion: query,
      }).catch((error) => console.error(error))
    }

    if (query === 'None of these') {
      if (this.props.onNoneOfTheseClick) {
        this.props.onNoneOfTheseClick()
      }

      if (this.props.mutable) {
        this.setState({
          customResponse: (
            <div className='feedback-message'>
              Thank you for your feedback!
              <br />
              To continue, try asking another query.
            </div>
          ),
        })
      }
    } else {
      if (this.props.onSuggestionClick) {
        this.props.onSuggestionClick({
          query,
          userSelection,
          isButtonClick,
          skipQueryValidation,
          source,
          scope: this.props.scope,
        })
      }
      if (this.props.queryInputRef?._isMounted) {
        this.props.queryInputRef?.animateInputTextAndSubmit({
          queryText: query,
          userSelection,
          skipQueryValidation: true,
          source,
          scope: this.props.scope,
        })
      }
    }
  }

  replaceErrorTextWithLinks = (errorMessage) => {
    try {
      const splitErrorMessage = errorMessage.split('<report>')
      const newErrorMessage = (
        <div className='query-output-error-message'>
          {splitErrorMessage.map((str, index) => {
            return (
              <span key={`error-message-part-${this.COMPONENT_KEY}-${index}`}>
                <span>{str}</span>
                {index !== splitErrorMessage.length - 1 && (
                  <button className='report-like-text-button' onClick={this.props.reportProblemCallback}>
                    report
                  </button>
                )}
              </span>
            )
          })}
        </div>
      )
      return newErrorMessage
    } catch (error) {
      return <span>{errorMessage}</span>
    }
  }

  renderAllColumnsHiddenMessage = () => {
    return (
      <div className='no-columns-error-message' data-test='columns-hidden-message'>
        <Icon className='warning-icon' type='warning-triangle' />
        <div>
          All columns in this table are currently hidden. You can adjust your column visibility preferences using the
          Column Visibility Manager (<Icon className='eye-icon' type='eye' />) in the Options Toolbar.
        </div>
      </div>
    )
  }

  getDefaultQueryPageSize = () => {
    return this.props.dataPageSize ?? DEFAULT_DATA_PAGE_SIZE
  }

  getQueryPageSize = () => {
    return this.props.dataPageSize ?? this.queryResponse?.data?.data?.fe_req?.page_size ?? DEFAULT_DATA_PAGE_SIZE
  }

  resetCustomColumnModal = () => {
    this.setState({ showCustomColumnModal: false, activeCustomColumn: undefined })
  }

  resolveAdditionalSelects = (
    column,
    formattedSelect,
    effectiveColumnSql,
    currentAdditionalSelectColumns,
    existingCustomSelectForColumn,
  ) => {
    // Manage additional_selects resolution: update existing or add new
    let matchedExistingCustomSelect = false
    let result = currentAdditionalSelectColumns
    if (existingCustomSelectForColumn) {
      const oldColumnSql = existingCustomSelectForColumn.columns[0]?.replace(/ /g, '').toLowerCase()
      let foundAndUpdated = false
      result = (result || [])?.map((select) => {
        if (select.columns[0]?.replace(/ /g, '').toLowerCase() === oldColumnSql) {
          foundAndUpdated = true
          matchedExistingCustomSelect = true
          const updated = {
            ...select,
            columns: [effectiveColumnSql],
            is_custom: true,
          }
          if (column?.columnFnArray?.length) {
            updated.column_fn = column.columnFnArray
          }
          return updated
        }
        return select
      })
      if (!foundAndUpdated) {
        const newSelect = formattedSelect
        if (column?.columnFnArray?.length) newSelect.column_fn = column.columnFnArray
        result = [...(result || []), newSelect]
      }
    } else {
      const newSelect = formattedSelect
      if (column?.columnFnArray?.length) newSelect.column_fn = column.columnFnArray
      result = [...(result || []), newSelect]
    }
    return { result, matchedExistingCustomSelect }
  }

  resolveDisplayOverrides = (column, effectiveColumnSql, currentDisplayOverrides) => {
    let result = [...(currentDisplayOverrides || [])]

    if (column?._snapshotDisplayOverride) {
      result = result.filter(
        (o) =>
          !(
            o.english === column._snapshotDisplayOverride.english &&
            o.table_column === column._snapshotDisplayOverride.table_column
          ),
      )
    }

    // Add or update display override entry
    const displayOverrideName = column?.custom_column_display_name ?? column?.display_name
    if (displayOverrideName) {
      const overrideEntry = {
        english: displayOverrideName,
        table_column: effectiveColumnSql,
      }
      if (column?.columnFnArray?.length) {
        overrideEntry.column_fn = column.columnFnArray
      }

      const hasExactOverride = result.some(
        (o) => o?.english === overrideEntry.english && o?.table_column === overrideEntry.table_column,
      )
      if (!hasExactOverride) {
        result.push(overrideEntry)
      }
    }

    return result
  }

  cleanupAdditionalSelectsBySnapshot = (
    column,
    effectiveColumnSql,
    currentDisplayOverrides,
    matchedExistingCustomSelect,
    currentAdditionalSelectColumns,
    formattedSelect,
  ) => {
    // If editing an existing custom column, remove matching additional_selects entries based on snapshot
    if (!column?._snapshotDisplayOverride || matchedExistingCustomSelect) {
      return currentAdditionalSelectColumns
    }

    const snapshot = column._snapshotDisplayOverride
    const snapshotSql = (snapshot.table_column || '').replace(/\s+/g, '').toLowerCase()

    const sigFor = (fnArr) =>
      fnArr
        .map((t) => {
          const colIdent = t?.column?.field || t?.column?.name || ''
          return `${t?.type || ''}|${t?.value || ''}|${colIdent}`
        })
        .join('::')

    const snapshotSig = snapshot.column_fn?.length ? sigFor(snapshot.column_fn) : null

    // Build a map of normalized table_column -> signature for existing display_overrides
    const overrideSigBySql = {}
    for (const o of currentDisplayOverrides) {
      try {
        const key = (o.table_column || '').replace(/\s+/g, '').toLowerCase()
        if (o.column_fn?.length) overrideSigBySql[key] = sigFor(o.column_fn)
      } catch (e) {
        // ignore
      }
    }

    let updatedSelects = (currentAdditionalSelectColumns || []).filter((select) => {
      const selectSqlNorm = (select?.columns?.[0] || '').replace(/\s+/g, '').toLowerCase()
      if (snapshotSig) {
        // If select has its own token list, compare directly
        if (select?.column_fn?.length) {
          return sigFor(select.column_fn) !== snapshotSig
        }
        // Otherwise, if there's a display_override for this select, compare its signature
        const overrideSig = overrideSigBySql[selectSqlNorm]
        if (overrideSig) return overrideSig !== snapshotSig
      }
      // Fallback to SQL string compare when token list unavailable
      return selectSqlNorm !== snapshotSql
    })

    // If edit column could not be matched by id, make sure the edited select remains present.
    const effectiveSqlNorm = (effectiveColumnSql || '').replace(/\s+/g, '').toLowerCase()
    const hasEditedSelect = updatedSelects.some(
      (select) => (select?.columns?.[0] || '').replace(/\s+/g, '').toLowerCase() === effectiveSqlNorm,
    )
    if (!hasEditedSelect) {
      const restoredSelect = {
        ...formattedSelect,
        is_custom: true,
      }
      if (column?.columnFnArray?.length) {
        restoredSelect.column_fn = column.columnFnArray
      }
      updatedSelects.push(restoredSelect)
    }

    return updatedSelects
  }

  onAddColumnClick = (column, sqlFn, isHiddenColumn) => {
    if (isHiddenColumn) return this._handleHiddenColumn(column)

    if (!column) {
      // For single-value responses, open modal directly since ChataTable is not rendered
      if (this.isSingleValueOrEmptyResponse(this.queryResponse)) {
        this.setState({ showCustomColumnModal: true, activeCustomColumn: undefined })
      } else {
        // For table responses, delegate to ChataTable
        this.tableRef?.addCustomColumn()
      }
      return
    }

    return this._handleAddColumnForTable(column, sqlFn)
  }

  _handleHiddenColumn = (column) => {
    const newColumns = this.state.columns.map((col) =>
      col.name === column.name ? { ...col, is_visible: true, visible: true } : col,
    )
    this.updateColumns(newColumns)
  }

  _handleAddColumnForTable = (column, sqlFn) => {
    this.setState({ isAddingColumn: true })
    this.tableRef?.setPageLoading(true)

    const formattedSelect = formatAdditionalSelectColumn(column, sqlFn)
    const effectiveColumnSql = formattedSelect?.columns?.[0] ?? column?.table_column

    let currentAdditionalSelectColumns = this.getAdditionalSelectsFromResponse(this.queryResponse) ?? []
    const existingCustomSelectForColumn = this.state.customColumnSelects.find((col) => col.id === column.id)

    // Resolve additional_selects
    const { result: resolvedSelects, matchedExistingCustomSelect } = this.resolveAdditionalSelects(
      column,
      formattedSelect,
      effectiveColumnSql,
      currentAdditionalSelectColumns,
      existingCustomSelectForColumn,
    )
    currentAdditionalSelectColumns = resolvedSelects

    // Clean up additional_selects based on snapshot matching
    const baseDisplayOverrides = this.getDisplayOverridesFromResponse(this.queryResponse) ?? []
    currentAdditionalSelectColumns = this.cleanupAdditionalSelectsBySnapshot(
      column,
      effectiveColumnSql,
      baseDisplayOverrides,
      matchedExistingCustomSelect,
      currentAdditionalSelectColumns,
      formattedSelect,
    )

    // Resolve display_overrides
    const currentDisplayOverrides = this.resolveDisplayOverrides(column, effectiveColumnSql, baseDisplayOverrides)

    this.queryFn({
      newColumns: currentAdditionalSelectColumns,
      displayOverrides: currentDisplayOverrides,
    })
      .then((response) => {
        if (response?.data?.data?.rows) {
          this.updateColumnsAndData(response)
        } else {
          throw new Error('New column addition failed')
        }
      })
      .catch((error) => {
        console.error(error)
        this.tableRef?.setPageLoading(false)
      })
      .finally(() => {
        this.setState({ isAddingColumn: false })
      })
  }

  onCustomColumnChange = (newColumn) => {
    if (newColumn?.table_column) {
      this.onAddColumnClick(newColumn)
    } else {
      console.error('Unknown column type')
    }
  }

  onColumnFreezeChange = (columnName, isFrozen) => {
    this.setState(
      (prevState) => {
        const updatedColumns = prevState.columns?.map((col) =>
          col.name === columnName ? { ...col, frozen: isFrozen } : col,
        )
        // Bump columnChangeCount so componentDidUpdate propagates this like every other column mutation.
        return { columns: updatedColumns, columnChangeCount: prevState.columnChangeCount + 1 }
      },
      () => {
        // Report the current frozen-name list up so the parent can persist it.
        this.props.onFrozenColumnsChange?.(this.state.columns.filter((col) => col.frozen).map((col) => col.name))
      },
    )
  }

  onColumnOrderChange = (orderedNames) => {
    if (orderedNames?.length) {
      this.columnOrder = orderedNames
      // Report up so the parent can persist it (display-order only, doesn't touch state.columns).
      this.props.onColumnOrderChange?.(orderedNames)
    }
  }

  renderCustomColumnModal = () => {
    if (!this.state.showCustomColumnModal) {
      return null
    }

    return (
      <CustomColumnModal
        {...this.props}
        columns={this.state.columns}
        isOpen={this.state.showCustomColumnModal}
        onClose={() => this.resetCustomColumnModal()}
        tableRef={this.tableRef}
        aggConfig={this.state.aggConfig}
        queryResponse={this.queryResponse}
        dataFormatting={this.props.dataFormatting}
        initialColumn={this.state.activeCustomColumn}
        onUpdateColumn={(column) => {
          // Defer parent state updates to avoid "Cannot update during an existing state transition"
          Promise.resolve().then(() => {
            this.onCustomColumnChange(column)
            this.resetCustomColumnModal()
          })
        }}
        onAddColumn={(column) => {
          // Defer parent state updates to avoid "Cannot update during an existing state transition"
          Promise.resolve().then(() => {
            this.onCustomColumnChange(column)
            this.resetCustomColumnModal()
          })
        }}
      />
    )
  }

  renderAddColumnBtn = () => {
    // Adding a column re-runs the query and comes back with the whole answer, so it
    // quietly undoes the truncation - the message goes from a preview to a full result
    // through a control that says nothing about either. Restore is the one way back to
    // the data, and it is already sitting in the banner; the button returns with it.
    if (this.isDataTruncated()) {
      return null
    }

    const isSingleValue = this.isSingleValueOrEmptyResponse(this.queryResponse)
    const allColumnsHidden = areAllColumnsHidden(this.getColumns())
    const isDrilldownResponse = isDrilldown(this.queryResponse)
    // Allow button to show on drilldowns if allowCustomColumnsOnDrilldown is true
    const shouldAllowColumnAddition =
      this.props.allowColumnAddition || (isDrilldownResponse && this.props.allowCustomColumnsOnDrilldown)

    if (!allColumnsHidden && shouldAllowColumnAddition && (this.state.displayType === 'table' || isSingleValue)) {
      return (
        <AddColumnBtn
          queryResponse={this.queryResponse}
          columns={this.state.columns}
          tooltipID={this.props.tooltipID}
          onAddColumnClick={this.onAddColumnClick}
          onCustomClick={this.onAddColumnClick}
          disableAddCustomColumnOption={
            !this.props.enableCustomColumns || (isDrilldownResponse && !this.props.allowCustomColumnsOnDrilldown)
          }
          disableAggregationMenu={this.props.disableAggregationMenu}
          className={isSingleValue ? 'single-value-add-col-btn' : 'table-add-col-btn'}
          isAddingColumn={this.state.isAddingColumn}
        />
      )
    }
  }

  // displayType is passed in rather than read from state because renderResponse resolves a fallback
  // (single-value -> table) that state has not caught up with yet. Reading state here would mount
  // the table with hidden: true and render nothing at all.
  renderTable = (displayType = this.state.displayType) => {
    if (areAllColumnsHidden(this.getColumns())) {
      return this.renderAllColumnsHiddenMessage()
    }

    if (!this.tableData) {
      return this.renderMessage('Error: There was no data supplied for this table')
    }

    if (!this.tableParams.filter && this.props?.initialFormattedTableParams?.filters?.length) {
      this.tableParams.filter = formatFiltersForTabulator(
        this.props?.initialFormattedTableParams?.filters,
        this.state.columns,
      )
    }

    if (!this.tableParams.sort && this.props?.initialFormattedTableParams?.sorters?.length) {
      this.tableParams.sort = formatSortersForTabulator(
        this.props?.initialFormattedTableParams?.sorters,
        this.state.columns,
      )
    }

    return (
      <ErrorBoundary>
        <ChataTable
          key={this.tableID}
          ref={(ref) => (this.tableRef = ref)}
          autoHeight={this.props.autoHeight}
          authentication={this.props.authentication}
          autoQLConfig={this.props.autoQLConfig}
          dataFormatting={this.props.dataFormatting}
          columns={this.getOrderedTableColumns()}
          response={this.queryResponse}
          updateColumns={this.updateColumns}
          columnDateRanges={this.columnDateRanges}
          onCellClick={this.onTableCellClick}
          queryID={this.queryID}
          useInfiniteScroll={this.props.useInfiniteScroll}
          isDataTruncated={this.isDataTruncated()}
          onTableParamsChange={this.onTableParamsChange}
          onNewData={this.onNewData}
          isAnimating={this.props.isAnimating}
          isResizing={this.props.isResizing || this.state.isResizing}
          queryRequestData={this.queryResponse?.data?.data?.fe_req}
          queryText={this.queryResponse?.data?.data?.text}
          originalQueryID={this.props.originalQueryID}
          isDrilldown={isDrilldown(this.queryResponse)}
          isQueryOutputMounted={this._isMounted}
          popoverParentElement={this.props.popoverParentElement}
          hidden={displayType !== 'table'}
          supportsDrilldowns={
            isAggregation(this.state.columns) && getAutoQLConfig(this.props.autoQLConfig).enableDrilldowns
          }
          tooltipID={this.props.tooltipID}
          queryFn={this.tableQueryFn}
          source={this.props.source}
          scope={this.props.scope}
          tableConfig={this.tableConfig}
          aggConfig={this.state.aggConfig}
          onCustomColumnChange={this.onCustomColumnChange}
          onColumnFreezeChange={this.onColumnFreezeChange}
          onColumnOrderChange={this.onColumnOrderChange}
          enableContextMenu={this.props.enableTableContextMenu}
          initialTableParams={this.tableParams}
          lockedFilters={this.formattedLockedFilters}
          updateColumnsAndData={this.updateColumnsAndData}
          onUpdateFilterResponse={this.props.onUpdateFilterResponse}
          showQueryInterpretation={this.props.showQueryInterpretation}
          isLoadingLocal={this.props.isLoadingLocal}
          isEditing={this.props.isEditing}
          isDashboardEditing={this.props.isDashboardEditing}
          skipInitialFilters={this.props.skipInitialFilters}
          initialIsFiltering={!!this.wasFiltering}
        />
      </ErrorBoundary>
    )
  }

  renderPivotTable = (displayType = this.state.displayType) => {
    // Same reasoning as renderChart: every cell of a pivot table is an aggregate, so one
    // built from the preview rows shows totals that are wrong with nothing on screen to
    // give that away. The card stands in for it until the data is back.
    if (this.isDataTruncated()) {
      if (displayType !== 'pivot_table') {
        return null
      }

      return this.renderDataTruncatedNotice('card')
    }

    if (areAllColumnsHidden(this.getColumns())) {
      return this.renderAllColumnsHiddenMessage()
    }

    if (displayType === 'pivot_table' && !this.pivotTableData) {
      return this.renderMessage('Error: There was no data supplied for this table')
    }

    return (
      <ErrorBoundary>
        <ChataTable
          key={this.pivotTableID}
          ref={(ref) => (this.pivotTableRef = ref)}
          autoHeight={this.props.autoHeight}
          authentication={this.props.authentication}
          autoQLConfig={this.props.autoQLConfig}
          dataFormatting={this.props.dataFormatting}
          columns={this.pivotTableColumns}
          data={this.pivotTableData}
          onCellClick={this.onTableCellClick}
          isAnimating={this.props.isAnimating}
          isResizing={this.props.isResizing || this.state.isResizing}
          hidden={displayType !== 'pivot_table'}
          useInfiniteScroll={this.props.useInfiniteScroll}
          isDataTruncated={this.isDataTruncated()}
          supportsDrilldowns={true}
          source={this.props.source}
          scope={this.props.scope}
          tooltipID={this.props.tooltipID}
          response={this.queryResponse}
          pivotTableDataLimited={this.pivotTableDataLimited}
          totalRows={this.pivotTableTotalRows}
          totalColumns={this.pivotTableTotalColumns}
          maxColumns={this.MAX_PIVOT_TABLE_COLUMNS}
          pivotLimitTooltip={this.getPivotColumnLimitMessage()}
          initialTableParams={this.tableParams}
          lockedFilters={this.formattedLockedFilters}
          initialIsFiltering={!!this.wasFiltering}
          updateColumnsAndData={this.updateColumnsAndData}
          pivotGroups={true}
          pivot
          queryText={this.queryResponse?.data?.data?.text}
          isLoadingLocal={this.props.isLoadingLocal}
          pivotAxisOptions={this.getPivotRowSelectorOptions()}
          pivotAxisCurrentIndex={this.tableConfig?.stringColumnIndex}
          onPivotAxisChange={this.onChangeStringColumnIndex}
          originalColumns={this.getColumns()}
        />
      </ErrorBoundary>
    )
  }

  renderChart = (displayType = this.state.displayType) => {
    // A chart of the preview rows would look finished and be wrong, and unlike a table
    // it gives the reader nothing to notice that by - no row count, no scrollbar that
    // stops short. So the chart is not drawn at all until the data is back.
    if (this.isDataTruncated()) {
      if (!isChartType(displayType)) {
        return null
      }

      return this.renderDataTruncatedNotice('card')
    }

    if (!this.tableData || !this.state.columns || !this.tableConfig) {
      console.error('Required table data was missing for chart')
      // If the chart would be hidden (e.g., table view), avoid rendering the error message
      if (!isChartType(displayType)) return null
      return this.renderMessage('Error: There was no data supplied for this chart')
    }

    const usePivotData = this.usePivotDataForChart()
    const canUsePivotData =
      this.potentiallySupportsPivot() &&
      displayType !== DisplayTypes.NETWORK_GRAPH &&
      displayType !== DisplayTypes.SANKEY &&
      displayType !== DisplayTypes.TREEMAP &&
      displayType !== DisplayTypes.ROSE
    const chartDataSource =
      this.state.chartControls?.dataSource || this.props.initialChartControls?.dataSource || 'pivoted'

    if (usePivotData && (!this.pivotTableData || !this.pivotTableColumns || !this.pivotTableConfig)) {
      // Attempt to regenerate pivot data once (cover cases where config wasn't ready yet)
      try {
        this.generatePivotTableData()
      } catch (e) {
        console.error('First pivot data generation attempt failed:', e)
        if (this.props.onErrorCallback) this.props.onErrorCallback(e)
      }

      // If still missing, try to recompute valid indices and regenerate
      if (!this.pivotTableData || !this.pivotTableColumns || !this.pivotTableConfig) {
        try {
          if (this.pivotTableColumns && this.pivotTableConfig) {
            // For pivot columns, we need to set pivotTableConfig properly
            // This is a fallback - normally setPivotTableConfig should handle this
            const { numberColumnIndex: recomputedNumberIndex } = getNumberColumnIndices(this.pivotTableColumns, true)
            if (Number.isInteger(recomputedNumberIndex)) {
              this.pivotTableConfig.numberColumnIndex = recomputedNumberIndex
              this.generatePivotTableData()
            }
          } else if (this.tableConfig) {
            // Fallback: ensure tableConfig has valid indices and retry
            const cols = this.getColumns()
            this.setTableConfig(cols)
            try {
              this.generatePivotTableData()
            } catch (err) {
              console.error('Regeneration after setting table config failed:', err)
              if (this.props.onErrorCallback) this.props.onErrorCallback(err)
            }
          }
        } catch (e) {
          console.error('Attempt to recompute pivot number index and regenerate failed:', e)
          if (this.props.onErrorCallback) this.props.onErrorCallback(e)
        }
      }

      if (!this.pivotTableData || !this.pivotTableColumns || !this.pivotTableConfig) {
        return this.renderMessage('Error: There was no data supplied for this chart')
      }
    }

    const baseTableConfig = usePivotData ? this.pivotTableConfig : this.tableConfig
    const tableConfig = _cloneDeep(baseTableConfig || {})
    // pivotTableConfig does not store legendColumnIndex; it lives on tableConfig only. The chart
    // and Legend need the real index so legend changes re-render and props stay in sync.
    if (usePivotData && this.tableConfig) {
      tableConfig.legendColumnIndex = this.tableConfig.legendColumnIndex
    }

    // For heatmaps and bubble charts, always include all numeric pivot columns so we render
    // a full matrix of cells instead of just the first pivot column.
    const isHeatmapOrBubble = displayType === DisplayTypes.HEATMAP || displayType === DisplayTypes.BUBBLE
    if (usePivotData && isHeatmapOrBubble && this.pivotTableConfig?.allNumberColumnIndices?.length) {
      tableConfig.numberColumnIndices = this.pivotTableConfig.allNumberColumnIndices
    }

    let isChartDataAggregated = false
    const numberOfGroupbys = getNumberOfGroupables(this.state.columns)
    if (numberOfGroupbys === 1 || (numberOfGroupbys >= 2 && usePivotData)) {
      isChartDataAggregated = true
    }

    let data = usePivotData ? this.state.visiblePivotRows || this.pivotTableData : this.tableData
    const baseColumns = usePivotData ? this.pivotTableColumns : this.state.columns
    // Apply column overrides (e.g., date precision) for charts only - don't mutate original queryResponse
    // Don't apply overrides when using pivot data - pivot columns have different structure
    let columns = usePivotData ? baseColumns : this.getChartColumnsWithOverrides(baseColumns)
    // originalColumns should be the original columns from queryResponse, not overridden
    // Always use getColumns() to match master branch behavior
    const originalColumns = this.getColumns()

    const splitConfig = usePivotData ? { isAvailable: false } : this.getSplitSeriesConfig(displayType, columns)
    const splitData = splitConfig.isActive ? this.getSplitSeriesData(splitConfig, columns) : undefined
    if (splitData) {
      data = splitData.rows
      columns = splitData.columns
      tableConfig.numberColumnIndices = splitData.seriesColumnIndices
      tableConfig.numberColumnIndex = splitData.seriesColumnIndices[0]
      tableConfig.numberColumnIndices2 = []
      tableConfig.numberColumnIndex2 = undefined
    }

    const splitBy = splitConfig.isAvailable
      ? {
          isActive: !!splitData,
          columnIndex: splitData ? splitConfig.splitColumnIndex : undefined,
          column: splitData ? this.state.columns?.[splitConfig.splitColumnIndex] : undefined,
          eligibleColumnIndices: splitConfig.eligibleColumnIndices,
          selectableColumnIndices: splitConfig.selectableColumnIndices,
          valueColumnIndex: splitConfig.valueColumnIndex,
          valueTitle: splitData ? getSplitSeriesValueTitle(this.state.columns, splitConfig.valueColumnIndex) : undefined,
          numberColumnIndices: splitConfig.numberColumnIndices,
          columns: this.state.columns,
          onColumnChange: this.onSplitColumnChange,
          onValueChange: this.onSplitValueChange,
        }
      : undefined

    // Disable cyclical dates if any column has groupable: true
    const hasGroupableColumns = originalColumns?.some((col) => col?.groupable === true)
    const effectiveEnableCyclicalDates = hasGroupableColumns ? false : this.props.enableCyclicalDates

    // If there's no data or no columns, don't mount the chart (avoids noisy errors from ChataChart)
    if (!Array.isArray(data) || data.length === 0 || !Array.isArray(columns) || columns.length === 0) {
      // Don't show the error message under a table when charts are hidden
      if (!isChartType(displayType)) return null
      return this.renderMessage('Error: There was no data supplied for this chart')
    }

    const isPivotDataLimited = usePivotData && this.pivotTableDataLimited
    const isDataLimitedResult = this.getIsDataLimited()
    const rowLimitValue = this.queryResponse?.data?.data?.row_limit ?? MAX_DATA_PAGE_SIZE
    const countRows = this.queryResponse?.data?.data?.count_rows

    // Check if isDataLimited is working correctly and fix it if broken
    const expectedIsDataLimited = countRows != null && rowLimitValue != null && countRows > rowLimitValue
    const correctedIsDataLimited = expectedIsDataLimited || isDataLimitedResult

    return (
      <ErrorBoundary>
        <ChataChart
          key={this.state.chartID}
          isResizable={this.state.isResizable}
          {...tableConfig}
          tableConfig={tableConfig}
          originalColumns={originalColumns}
          data={data}
          hidden={!isChartType(displayType)}
          authentication={this.props.authentication}
          autoQLConfig={this.props.autoQLConfig}
          ref={(ref) => (this.chartRef = ref)}
          // Intentionally state, not the resolved displayType: the resolved value only differs on the
          // single-value fallback path, where the chart is hidden anyway, and the chart type it would
          // report there ('table') is no more meaningful to ChataChart than the state value.
          type={this.state.displayType}
          isDataAggregated={isChartDataAggregated}
          popoverParentElement={this.props.popoverParentElement}
          columns={columns}
          columnOverrides={usePivotData ? {} : this.state.columnOverrides}
          isAggregated={usePivotData}
          canUsePivotData={canUsePivotData}
          supportsPivot={this.potentiallySupportsPivot()}
          chartDataSource={chartDataSource}
          dataFormatting={this.props.dataFormatting}
          activeChartElementKey={this.props.activeChartElementKey}
          onLegendClick={this.onLegendClick}
          currentLegendState={this.state.hiddenLegendLabels}
          legendColumn={
            splitBy?.isActive
              ? splitBy.column
              : usePivotData
              ? originalColumns?.[tableConfig?.legendColumnIndex]
              : columns?.[tableConfig?.legendColumnIndex]
          }
          splitBy={splitBy}
          changeStringColumnIndex={this.onChangeStringColumnIndex}
          changeLegendColumnIndex={this.onChangeLegendColumnIndex}
          changeNumberColumnIndices={this.onChangeNumberColumnIndices}
          onChartClick={this.onChartClick}
          isResizing={this.props.isResizing || this.state.isResizing}
          isAnimating={this.props.isAnimating}
          isDrilldownChartHidden={this.props.isDrilldownChartHidden}
          networkColumnConfig={this.state.networkColumnConfig}
          onNetworkColumnChange={this.onNetworkColumnChange}
          legendFilterConfig={this.state.legendFilterConfig}
          onLegendFilterChange={this.onLegendFilterChange}
          enableDynamicCharting={this.props.enableDynamicCharting}
          tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
          chartTooltipID={this.props.chartTooltipID ?? this.CHART_TOOLTIP_ID}
          height={this.props.height}
          width={this.props.width}
          onNewData={this.onNewData}
          isDrilldown={isDrilldown(this.queryResponse)}
          updateColumns={this.updateColumns}
          // Kept apart so the chart can say which limit was hit: the pivot column limit used
          // to ride in on isDataLimited and show the row-limit message for 10k-row answers.
          isDataLimited={correctedIsDataLimited}
          isPivotDataLimited={isPivotDataLimited}
          pivotLimitTooltip={isPivotDataLimited ? this.getPivotColumnLimitMessage() : undefined}
          rowLimit={rowLimitValue}
          source={this.props.source}
          scope={this.props.scope}
          queryFn={this.queryFn}
          onBucketSizeChange={this.props.onBucketSizeChange}
          bucketSize={this.props.bucketSize}
          enableCyclicalDates={effectiveEnableCyclicalDates}
          queryID={this.queryResponse?.data?.data?.query_id}
          hasUserSelectedStringAxis={this.hasUserSelectedStringAxis}
          isEditing={this.props.isEditing}
          hiddenLegendLabels={this.state.hiddenLegendLabels}
          onLegendVisibilityChange={this.handleLegendVisibilityChange}
          enableChartControls={this.props.enableChartControls}
          initialChartControls={this.state.chartControls}
          onChartControlsChange={this.handleChartControlsChange}
          onAxisSortChange={this.onAxisSortChange}
          axisSorts={this.state.axisSorts}
        />
      </ErrorBoundary>
    )
  }

  renderHelpResponse = () => {
    const url = this.queryResponse?.data?.data?.rows?.[0]
    if (!url) {
      return null
    }

    const hasHashTag = url.includes('#')
    let linkText = url
    if (hasHashTag) {
      const endOfUrl = url.split('#')[1].replace(/-/g, ' ')
      linkText = endOfUrl.charAt(0).toUpperCase() + endOfUrl.substr(1)
    }

    return (
      <>
        Great news, I can help with that:
        <br />
        {
          <button className='react-autoql-help-link-btn' target='_blank' onClick={() => window.open(url, '_blank')}>
            <Icon type='globe' className='react-autoql-help-link-icon' />
            {linkText}
          </button>
        }
      </>
    )
  }

  renderError = (queryResponse) => {
    // No response prop was provided to <QueryOutput />
    if (!queryResponse) {
      console.warn('Warning: No response object supplied')
      return this.renderMessage('No response supplied')
    }

    if (queryResponse?.data?.message) {
      // Response is not a suggestion list, but no query data object was provided
      // There is no valid query data. This is an error. Return message from UMS
      return this.renderMessage(queryResponse.data)
    }

    // There is no error message in the response, display default error message
    return this.renderMessage()
  }

  noDataFound = () => {
    return this.queryResponse?.data?.data?.rows?.length === 0 && this.isOriginalData
  }

  renderMessage = (error) => {
    try {
      if (typeof error === 'object') {
        let errorMessage = GENERAL_QUERY_ERROR

        if (error?.message === REQUEST_CANCELLED_ERROR) {
          errorMessage = (
            <span>
              Query cancelled{' '}
              <Icon
                tooltip='Pressing the ESC key will cancel the current query request. If you wish to re-run your last query, simply press the UP arrow in the input bar then hit ENTER.'
                tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
                type='question'
              />
            </span>
          )
        } else if (error?.message) {
          // Replace the "<report>" text with link
          errorMessage = error.message
          if (this.props.reportProblemCallback) {
            errorMessage = this.replaceErrorTextWithLinks(error.message)
          } else {
            errorMessage = errorMessage.replace('<report>', 'report')
          }
        }

        return (
          <div className='query-output-error-message'>
            <div>{errorMessage}</div>
            {error.reference_id && (
              <>
                <br />
                <div>Error ID: {error.reference_id}</div>
              </>
            )}
          </div>
        )
      }

      const errorMessage = error || GENERAL_QUERY_ERROR
      return <div className='query-output-error-message'>{errorMessage}</div>
    } catch (error) {
      console.warn(error)
      return <div className='query-output-error-message'>{GENERAL_QUERY_ERROR}</div>
    }
  }

  renderTextResponse = (text) => {
    if (areAllColumnsHidden(this.getColumns())) {
      return this.renderAllColumnsHiddenMessage()
    }

    return text ?? null
  }

  renderResponse = () => {
    let { displayType } = this.state
    if (this.hasError(this.queryResponse)) {
      return this.renderError(this.queryResponse)
    }

    if (this.state.customResponse) {
      return this.state.customResponse
    }

    // If "items" are returned in response it is a list of suggestions
    const isSuggestionList = !!this.queryResponse?.data?.data?.items
    if (isSuggestionList) {
      return this.renderSuggestionMessage(this.queryResponse.data.data.items, this.queryResponse.data.data.query_id)
    }

    // Query validation was triggered, display query validation message
    if (this.queryResponse?.data?.data?.replacements) {
      return (
        <QueryValidationMessage
          key={this.QUERY_VALIDATION_KEY}
          response={this.queryResponse}
          onSuggestionClick={({ query, userSelection }) =>
            this.onSuggestionClick({
              query,
              userSelection,
              isButtonClick: true,
              skipQueryValidation: true,
              source: ['validation'],
              scope: this.props.scope,
            })
          }
          onQueryValidationSelectOption={this.props.onQueryValidationSelectOption}
          initialSelections={this.props.queryValidationSelections}
          autoSelectSuggestion={this.props.autoSelectQueryValidationSuggestion}
          scope={this.props.scope}
        />
      )
    }

    // This is not technically an error. There is just no data in the DB
    // Keep this in case we want to revert back to this error message
    // if (this.noDataFound()) {
    //   return this.replaceErrorTextWithLinks(this.queryResponse.data.message)
    // }

    if (displayType && !!this.queryResponse?.data?.data?.rows) {
      if (displayType === 'help') {
        return this.renderHelpResponse()
      } else if (displayType === 'text') {
        return this.renderTextResponse()
      } else if (displayType === 'single-value') {
        // Only render single-value if displayType is explicitly set to 'single-value'
        // This prevents showing single-value when filters reduce data to 1 row
        if (this.isSingleValueOrEmptyResponse(this.queryResponse)) {
          return this.renderSingleValueResponse()
        }

        // The display type can lag behind the data — new rows arrive via onNewData without a
        // display type recalculation, or the user filters a single value query down. 'single-value'
        // is neither a table nor a chart type, so without this it falls into the branch below and
        // renders "display type not recognized: single-value", a developer string, to the user.
        displayType = DisplayTypes.TABLE
      } else if (!isTableType(displayType) && !isChartType(displayType)) {
        console.warn(`display type not recognized: ${this.state.displayType} - rendering as plain text`)
        return this.renderMessage(`display type not recognized: ${this.state.displayType}`)
      }
    }

    // Use the local displayType, not state — it carries the single-value fallback above.
    const displayTypeIsChart = isChartType(displayType)
    const displayTypeIsTable = isTableType(displayType)
    const displayTypeIsPivotTable = displayType === 'pivot_table'
    const allowsDisplayTypeChange = this.props.allowDisplayTypeChange

    const supportsCharts = this.currentlySupportsCharts()
    const supportsPivotTable = this.currentlySupportsPivot()
    const usePivotData = this.usePivotDataForChart()

    const columns = usePivotData ? this.pivotTableColumns : this.getColumns()
    const tableConfig = usePivotData ? this.pivotTableConfig : this.tableConfig
    const tableConfigIsValid = this.isTableConfigValid(tableConfig, columns, displayType)

    // With allowDisplayTypeChange on, all three of these used to mount for every
    // response and two of them sat hidden — three heavy widgets per answer, times
    // twenty answers, times eight session tabs. The chart and the pivot table now
    // mount the first time they are actually asked for and stay mounted afterwards,
    // so switching back and forth is still instant but a response the user only ever
    // reads as a table never builds a chart at all.
    //
    // The table is deliberately exempt and mounts for every response: it owns
    // progressive loading (ajaxRequestFunc, setPageLoading), the header filters and
    // CSV/clipboard export, and this.tableData - which the chart reads - is kept
    // current through it. Dropping it would break paging for a charted response.
    this.hasMountedChart = this.hasMountedChart || displayTypeIsChart
    this.hasMountedPivotTable = this.hasMountedPivotTable || displayTypeIsPivotTable

    const chartIsWanted = allowsDisplayTypeChange ? this.hasMountedChart : displayTypeIsChart
    const pivotTableIsWanted = allowsDisplayTypeChange ? this.hasMountedPivotTable : displayTypeIsPivotTable

    const shouldRenderChart = chartIsWanted && supportsCharts && tableConfigIsValid
    const shouldRenderTable = allowsDisplayTypeChange || displayTypeIsTable
    const shouldRenderPivotTable = pivotTableIsWanted && supportsPivotTable

    return (
      <>
        {this.shouldShowTruncatedBanner(displayType) && this.renderDataTruncatedNotice('banner')}
        {shouldRenderTable && this.renderTable(displayType)}
        {shouldRenderChart && this.renderChart(displayType)}
        {shouldRenderPivotTable && this.renderPivotTable(displayType)}
      </>
    )
  }

  /**
   * Above the table rather than around it: the rows below are real, so the answer still
   * reads as an answer - what the banner adds is that there are more of them. A charted
   * or pivoted message gets the card instead, never both.
   */
  shouldShowTruncatedBanner = (displayType = this.state.displayType) => {
    return this.isDataTruncated() && !isChartType(displayType) && displayType !== 'pivot_table'
  }

  /**
   * The other half of the same decision: whichever view the banner is not enough for is
   * replaced by the card.
   *
   * The container has to know because it is what gives the card its height. A charted
   * message got that for free - `.chart` sizes itself off the viewport, so the card
   * standing in for the chart inherited a chart-sized box. A pivoted one is in table
   * mode, where height comes from the content, so the same card came out a fraction of
   * the height for no reason the reader can see. See .has-truncated-card.
   */
  shouldShowTruncatedCard = (displayType = this.state.displayType) => {
    return this.isDataTruncated() && (isChartType(displayType) || displayType === 'pivot_table')
  }

  shouldRenderReverseTranslation = () => {
    return (
      getAutoQLConfig(this.props.autoQLConfig).enableQueryInterpretation &&
      this.props.showQueryInterpretation &&
      (this.queryResponse?.data?.data?.parsed_interpretation || this.queryResponse?.data?.data?.interpretation)
    )
  }

  getFilters = () => {
    const persistentFilters = this.queryResponse?.data?.data?.fe_req?.persistent_filter_locks ?? []
    const sessionFilters = this.queryResponse?.data?.data?.fe_req?.session_filter_locks ?? []
    const lockedFilters = [...persistentFilters, ...sessionFilters] ?? []
    return lockedFilters
  }

  renderReverseTranslation = () => {
    if (!this.shouldRenderReverseTranslation()) {
      return null
    }

    return (
      <ReverseTranslation
        authentication={this.props.authentication}
        onValueLabelClick={this.props.onRTValueLabelClick}
        appliedFilters={this.getFilters() || []}
        isResizing={this.props.isResizing}
        queryResponse={this.queryResponse}
        tooltipID={this.props.tooltipID}
        subjects={this.props.subjects || []}
        queryOutputRef={this.responseContainerRef}
        allowColumnAddition={this.props.allowColumnAddition && this.state.displayType === 'table'}
        enableEditReverseTranslation={
          this.props.autoQLConfig?.enableEditReverseTranslation && !isDrilldown(this.queryResponse)
        }
        localRTFilterResponse={this.props.localRTFilterResponse}
        compact={this.props.reverseTranslationCompact}
      />
    )
  }

  renderFooter = () => {
    const shouldRenderRT = this.shouldRenderReverseTranslation()
    const isCompact = this.props.reverseTranslationCompact
    const footerClassName = `query-output-footer ${!shouldRenderRT || isCompact ? 'no-margin' : ''} ${
      this.props.reverseTranslationPlacement
    }`

    return <div className={footerClassName}>{shouldRenderRT && !isCompact && this.renderReverseTranslation()}</div>
  }

  renderCompactReverseTranslation = () => {
    if (!this.shouldRenderReverseTranslation() || !this.props.reverseTranslationCompact) {
      return null
    }
    return this.renderReverseTranslation()
  }
  renderResizeHandle = () => {
    return <div className='react-autoql-query-output-resize-handle bottom' onMouseDown={this.handleResizeStart} />
  }

  render = () => {
    const containerStyle = this.shouldEnableResize
      ? {
          height: this.state.height,
          position: 'relative',
        }
      : {}

    return (
      <ErrorBoundary>
        <div
          key={this.COMPONENT_KEY}
          ref={(r) => (this.responseContainerRef = r)}
          id={`react-autoql-response-content-container-${this.COMPONENT_KEY}`}
          data-test='query-response-wrapper'
          style={containerStyle}
          className={`react-autoql-response-content-container
        ${isTableType(this.state.displayType) ? 'table' : ''}
        ${isChartType(this.state.displayType) ? 'chart' : ''}
        ${!isChartType(this.state.displayType) && !isTableType(this.state.displayType) ? 'non-table-non-chart' : ''}
        ${this.state.displayType === 'single-value' ? 'single-value' : ''}
        ${this.shouldEnableResize ? 'resizable' : ''}
        ${this.state.isResizing ? 'resizing' : ''}
        ${this.shouldShowTruncatedCard() ? 'has-truncated-card' : ''}`}
        >
          {this.props.reverseTranslationPlacement === 'top' && this.renderFooter()}
          {this.renderResponse()}
          {this.props.reverseTranslationPlacement !== 'top' && this.renderFooter()}
          {this.renderCompactReverseTranslation()}
        </div>
        {!this.props.tooltipID && !this.props.isResizing && !this.props.isUserResizing && (
          <Tooltip tooltipId={this.TOOLTIP_ID} />
        )}
        {!this.props.chartTooltipID && (
          <Tooltip tooltipId={this.CHART_TOOLTIP_ID} className='react-autoql-chart-tooltip' delayShow={0} />
        )}
        {this.renderAddColumnBtn()}
        {this.renderCustomColumnModal()}
        {this.shouldEnableResize && this.renderResizeHandle()}
      </ErrorBoundary>
    )
  }
}

export default withTheme(QueryOutput)
