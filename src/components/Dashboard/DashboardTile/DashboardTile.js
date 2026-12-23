import React from 'react'
import PropTypes from 'prop-types'
import { v4 as uuid } from 'uuid'
import axios from 'axios'
import _cloneDeep from 'lodash.clonedeep'
import _isEqual from 'lodash.isequal'
import Autosuggest from 'react-autosuggest'
import {
  runQuery,
  runDrilldown,
  fetchAutocomplete,
  deepEqual,
  findNetworkColumns,
  REQUEST_CANCELLED_ERROR,
  UNAUTHENTICATED_ERROR,
  authenticationDefault,
  autoQLConfigDefault,
  dataFormattingDefault,
  getAuthentication,
  getAutoQLConfig,
  CustomColumnTypes,
  runCachedDashboardQueryPost,
  constructRTArray,
  titlelizeString,
} from 'autoql-fe-utils'

import { Icon } from '../../Icon'
import { Modal } from '../../Modal'
import { Select } from '../../Select'
import { VizToolbar } from '../../VizToolbar'
import { QueryOutput } from '../../QueryOutput'
import { OptionsToolbar } from '../../OptionsToolbar'
import LoadingDots from '../../LoadingDots/LoadingDots.js'
import ErrorBoundary from '../../../containers/ErrorHOC/ErrorHOC'
import CombinedNotes from '../CombinedNotes'
import { ReverseTranslation } from '../../ReverseTranslation'
import { Popover } from '../../Popover'

import {
  authenticationType,
  autoQLConfigType,
  dataFormattingType,
  valueActionCallbacksType,
} from '../../../props/types'
import { buildDashboardSource } from '../dashboardSource'
import {
  getTileQueryIdAfterRun,
  getTileQueryOutputProps,
  getTileRequestParams,
  getTileScopedAuthentication,
  getTileScopedAutoQLConfig,
  normalizeTileAxisSorts,
  getResetTile,
  getTileResetClears,
} from '../tileQueryConfig'
import {
  COMBINE_VIEWS,
  COMBINE_VIEW_LABELS,
  buildCombinedResponse,
  combineAnswers,
  getCombineSpec,
  getCombinedDrilldowns,
  getCombinedViewDisplayType,
  getOwnCombineProjectId,
  isCombinedResponse,
  isDataAnswer,
  projectIdsEqual as sameProjectId,
  projectKey,
  stackDrilldownAnswers,
} from '../combineTile'
import { getClearingNote, getCombineForNewQuestion, getOpeningView, isSameCombine } from '../combineEditor'
import TileSourcesModal from './TileSourcesModal'

import './DashboardTile.scss'

let autoCompleteArray = []

// How long a tile waits for a project's token from the host (multi-project dashboards)
const PROJECT_AUTH_MAX_WAIT_MS = 15000
const PROJECT_AUTH_POLL_INTERVAL_MS = 100

// How long after its answer a tile's chart goes on setting itself up (its data config, its display type)
const SOURCES_STEP_SETTLE_MS = 1000

// What a rejected request settles with: the error response a query function rejects with
const getSettledResponse = (result) =>
  result.status === 'fulfilled' ? result.value : result.reason?.response ?? result.reason

// What a combined answer says about itself (combineTile.js buildCombinedResponse)
const getCombinedInfo = (response) => response?.data?.data?.combined

// What a source of a combined tile settles with when its token never came
const getMissingTokenResponse = (source) => ({
  data: { message: `There was no token for ${source.label}`, reference_id: '1.1.401' },
})

export class DashboardTile extends React.Component {
  constructor(props) {
    super(props)
    this._isMounted = false
    this.dashboardTileTitleRef = undefined
    this.optionsToolbarRef = undefined
    this.COMPONENT_KEY = uuid()
    this.FIRST_QUERY_RESPONSE_KEY = uuid()
    this.DEFAULT_AJAX_PAGE_SIZE = 50
    this.autoCompleteTimer = undefined
    this.debounceTime = 50
    this.paramsToSet = {}
    this.callbackArray = []
    this.wasFilteringBeforeRemount = false
    this.wasBottomFilteringBeforeRemount = false

    // Store original saved tile config from DB to restore after errors
    this.savedTileConfig = {}
    this.configKeys = [
      'displayType',
      'dataConfig',
      'aggConfig',
      'columns',
      'tableFilters',
      'axisSorts',
      'networkColumnConfig',
      'columnOrder',
      'frozenColumns',
      'columnVisibility',
    ]

    const tile = props.tile

    // ----- Required for backwards compatibility after changing the agg types to enums ----
    const newAggConfig = {}
    tile?.aggConfig &&
      Object.keys(tile.aggConfig)?.forEach((column) => {
        if (tile.aggConfig?.[column]) {
          newAggConfig[column] = tile.aggConfig[column].toUpperCase()
        }
      })

    props.setParamsForTile(
      {
        aggConfig: newAggConfig,
      },
      tile.i,
    )
    // -------------------------------------------------------------------------------------

    // The query the tile's view settings (filters, sorts, columns...) were made for. tile.query can't tell us: the
    // input writes the typed text into it before the run.
    this.viewQuery = tile.query

    // The combine spec of the last run: a spec that run put on the tile is no change of sources (hasOtherSources)
    this.ranCombine = tile.combine

    // From when the tile is given other sources until its chart has settled (onOtherSources): when that ends, and the
    // answer the sources replace
    this.sourcesStep = undefined

    this.state = {
      tileIdx: tile.i,
      query: tile.query,
      title: tile.title,
      isTopExecuting: false,
      suggestions: [],
      isTopExecuted: !!tile.queryResponse,
      localRTFilterResponse: null,
      isRTHovered: false,
      queryResponseVersion: 0,
      isProjectModalOpen: false,
      pendingProjectId: undefined,
    }
  }

  static propTypes = {
    // Global
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,

    tile: PropTypes.shape({
      // common tile fields used throughout the component
      i: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
      h: PropTypes.number,
      query: PropTypes.string,
      title: PropTypes.string,
      displayType: PropTypes.string,
      pageSize: PropTypes.number,
      bucketSize: PropTypes.number,
      columns: PropTypes.array,
      columnSelects: PropTypes.array,
      dataConfig: PropTypes.object,
      aggConfig: PropTypes.object,
      tableFilters: PropTypes.array,
      filters: PropTypes.array,
      orders: PropTypes.array,
      axisSorts: PropTypes.array,
      networkColumnConfig: PropTypes.any,
      columnOrder: PropTypes.arrayOf(PropTypes.string),
      frozenColumns: PropTypes.arrayOf(PropTypes.string),
      chartControls: PropTypes.object,
      legendFilterConfig: PropTypes.any,
      queryResponse: PropTypes.shape({}),
      defaultSelectedSuggestion: PropTypes.string,
      queryValidationSelections: PropTypes.any,
      // Project this tile's query should run against (multi-project dashboards)
      projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
      // The id of the query the tile last ran on its own project
      queryId: PropTypes.string,
      // Asks the query on several projects and stacks the answers (combineTile.js), with enableCombinedTiles
      combine: PropTypes.shape({
        version: PropTypes.number,
        sources: PropTypes.arrayOf(
          PropTypes.shape({
            projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
            label: PropTypes.string,
          }),
        ),
        columns: PropTypes.arrayOf(PropTypes.object),
        rename: PropTypes.object,
        sourceColumn: PropTypes.string,
        view: PropTypes.string,
      }),
    }).isRequired,
    isEditing: PropTypes.bool,
    isDirty: PropTypes.bool,
    isFailed: PropTypes.bool,
    deleteTile: PropTypes.func,
    resetTile: PropTypes.func,
    executeSingleTile: PropTypes.func,
    onSaveCallback: PropTypes.func,
    dataPageSize: PropTypes.number,
    queryResponse: PropTypes.shape({}),
    disableAggregationMenu: PropTypes.bool,
    allowCustomColumnsOnDrilldown: PropTypes.bool,
    notExecutedText: PropTypes.oneOfType([PropTypes.string, PropTypes.element]),
    onErrorCallback: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    onRetry: PropTypes.func,
    onSuccessCallback: PropTypes.func,
    autoChartAggregations: PropTypes.bool,
    onCSVDownloadStart: PropTypes.func,
    onCSVDownloadProgress: PropTypes.func,
    onCSVDownloadFinish: PropTypes.func,
    onPNGDownloadFinish: PropTypes.func,
    cancelQueriesOnUnmount: PropTypes.bool,
    setParamsForTile: PropTypes.func,
    dashboardId: PropTypes.string,
    tileKey: PropTypes.string,
    isCachedRefresh: PropTypes.bool,
    dashboardSlicers: PropTypes.arrayOf(PropTypes.shape({})),
    enableCyclicalDates: PropTypes.bool,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    showResetQueryOption: PropTypes.bool,
    // List of projects the tile can be assigned to (multi-project dashboards). When omitted or empty, no picker is shown.
    projectSelectList: PropTypes.arrayOf(
      PropTypes.shape({
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
        displayName: PropTypes.string.isRequired,
      }),
    ),
    // Resolves an authentication object scoped to a given projectId (multi-project dashboards)
    getAuthenticationForProject: PropTypes.func,
    // Called with a tile's projectId when a query gets a real 401, so the host can force a fresh token exchange. Also
    // called for a source ticked in the data sources window that has no token yet: no tile may be on it.
    onTileAuthExpired: PropTypes.func,
    // Whether to surface the project picker (edit-mode button + modal) for multi-project dashboards
    showProjectIndicator: PropTypes.bool,
    // Whether this tile belongs to a project-based (PROJECT type) dashboard, as opposed to a CUSTOM dashboard
    isProjectDashboard: PropTypes.bool,
    // Notifies the dashboard whenever this tile starts/stops executing its top query
    onExecutionStatusChange: PropTypes.func,
    tooltipID: PropTypes.string,
    // Whether a tile with a combine spec asks each of its sources and combines their answers (combineTile.js), and the
    // edit mode's project picker takes several sources (TileSourcesModal.js). Off, a tile asks only its own source, as a
    // tile without a spec does, and keeps the spec.
    enableCombinedTiles: PropTypes.bool,
  }

  static defaultProps = {
    // Global
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,

    query: '',
    title: '',
    isEditing: false,
    isDirty: false,
    isFailed: false,
    dataPageSize: undefined,
    queryValidationSelections: undefined,
    defaultSelectedSuggestion: undefined,
    notExecutedText: 'Hit "Execute" to run this dashboard',
    autoChartAggregations: true,
    cancelQueriesOnUnmount: true,
    deleteTile: () => {},
    resetTile: () => {},
    executeSingleTile: () => {},
    onSaveCallback: () => {},
    onErrorCallback: () => {},
    valueActionCallbacks: undefined,
    onRetry: () => {},
    onSuccessCallback: () => {},
    onCSVDownloadStart: () => {},
    onCSVDownloadProgress: () => {},
    onCSVDownloadFinish: () => {},
    onPNGDownloadFinish: () => {},
    onTouchStart: () => {},
    onTouchEnd: () => {},
    setParamsForTile: () => {},
    dashboardId: undefined,
    tileKey: undefined,
    isCachedRefresh: false,
    dashboardSlicers: [],
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    projectSelectList: undefined,
    getAuthenticationForProject: undefined,
    onTileAuthExpired: undefined,
    showProjectIndicator: true,
    onExecutionStatusChange: undefined,
    enableCombinedTiles: false,
  }

  componentDidMount = () => {
    this._isMounted = true
    this.drawnToken = this.getTileAuthentication()?.token
    // Save original tile config from DB when component mounts
    this.saveOriginalTileConfig(this.props.tile)
  }

  shouldComponentUpdate = (nextProps, nextState) => {
    const thisPropsFiltered = this.getFilteredProps(this.props)
    const nextPropsFiltered = this.getFilteredProps(nextProps)

    return (
      !deepEqual(thisPropsFiltered, nextPropsFiltered) ||
      !deepEqual(this.state, nextState) ||
      // The answer is drawn with the token the tile had when it rendered: QueryOutput, the toolbars and drilldowns are
      // handed it and send it with their own requests (paging, sorting, CSV, drilldowns). So draw again once this
      // tile's token has changed (multi-project dashboards), which deepEqual can't see: it compares
      // getAuthenticationForProject by its source text.
      this.getTileAuthentication(nextProps)?.token !== this.drawnToken
    )
  }

  onUpdateFilterResponse = (localRTFilterResponse) => {
    if (this._isMounted) {
      const filters = localRTFilterResponse?.data?.data?.fe_req?.filters

      // Update both state and formatted params
      this.setState({
        localRTFilterResponse,
        tableFilters: filters,
        initialFormattedTableParams: {
          ...this.state.initialFormattedTableParams,
          filters,
        },
      })
    }
  }

  componentDidUpdate = (prevProps, prevState) => {
    this.drawnToken = this.getTileAuthentication()?.token
    // OptionsToolbar remounts on every view<->edit toggle and reads this at construction time, so keep it live.
    if (this.state.responseRef?._isMounted) {
      this.wasFilteringBeforeRemount = !!this.state.responseRef.isFilteringTable()
    }
    if (this.state.secondResponseRef?._isMounted) {
      this.wasBottomFilteringBeforeRemount = !!this.state.secondResponseRef.isFilteringTable()
    }

    // If query or title change from props (due to undo for example), update state
    if (this.props.tile?.title !== prevProps.tile?.title) {
      this.setState({ title: this.props.tile?.title })
    }
    if (this.props.tile?.query !== prevProps.tile?.query) {
      // A query the input didn't write came from the host (undo), along with the view settings made for it
      if (this.props.tile?.query !== this.state.query) {
        this.viewQuery = this.props.tile?.query
      }
      this.setState({ query: this.props.tile?.query })
    }
    if (
      this.responseRef?._isMounted &&
      this.props.tile?.displayType &&
      this.props.tile.displayType !== prevProps.tile?.displayType &&
      this.props.tile.displayType !== this.responseRef.state.displayType
    ) {
      this.responseRef.changeDisplayType(this.props.tile.displayType)
    }
    // Re-run the query if the tile was reassigned to a different project
    if (this.hasOtherSources(prevProps.tile)) {
      this.onOtherSources(prevProps.tile)
    } else if (
      !this.projectIdsEqual(this.props.tile?.projectId, prevProps.tile?.projectId) &&
      this.isQueryValid(this.props.tile?.query)
    ) {
      this.processTile({ query: this.props.tile.query })?.catch?.(() => {}) // errors already surface via tile state
    }
    if (prevProps.isEditing && !this.props.isEditing && this.state.localRTFilterResponse) {
      this.setState({ localRTFilterResponse: null })
    }
    if (
      !prevProps.isEditing &&
      this.props.isEditing &&
      (this.state.localRTFilterResponse || this.state.viewModeFiltersDiffer)
    ) {
      // View-mode RT edits or header filters changed the displayed data — refetch base data for edit mode
      if (this.state.viewModeFiltersDiffer) this._forceRemountOnNextResponse = true
      this.setState({ localRTFilterResponse: null, viewModeFiltersDiffer: false })
      this.processTile()?.catch?.(() => {}) // errors already surface via tile state; just avoid an unhandled rejection
    }

    const prevQR = prevProps.tile?.queryResponse
    const nextQR = this.props.tile?.queryResponse
    const prevQRId = prevQR?.data?.data?.query_id
    const nextQRId = nextQR?.data?.data?.query_id
    // Self-reported query_id changes (onColumnChange) must not remount, or in-memory column state (frozen/drag-order) is lost
    const isSelfColumnChange = !!nextQRId && nextQRId === this._columnChangeQueryId
    if (
      nextQR &&
      nextQR !== prevQR &&
      !this.state.isTopExecuting &&
      (prevQR === null || (prevQR && prevQRId !== nextQRId && !isSelfColumnChange))
    ) {
      this.setState({ queryResponseVersion: this.state.queryResponseVersion + 1 })
    }

    // If structural request params changed (filters/orders/pageSize) update saved requestData
    try {
      const prevTile = prevProps.tile || {}
      const nextTile = this.props.tile || {}

      const topChanged =
        !_isEqual(prevTile.tableFilters, nextTile.tableFilters) ||
        !_isEqual(prevTile.filters, nextTile.filters) ||
        !_isEqual(prevTile.orders, nextTile.orders) ||
        prevTile.pageSize !== nextTile.pageSize ||
        prevTile.query !== nextTile.query ||
        !this.projectIdsEqual(prevTile.projectId, nextTile.projectId)

      if (topChanged && this.topRequestData) {
        this.topRequestData = {
          ...this.topRequestData,
          tableFilters: nextTile.tableFilters || [],
          filters: nextTile.filters || [],
          orders: nextTile.orders || [],
          pageSize: nextTile.pageSize,
          query: nextTile.query || this.topRequestData.query,
          projectId: nextTile.projectId,
        }
      }
    } catch (e) {
      // non-fatal
    }
  }

  componentWillUnmount = () => {
    try {
      if (this.state.isTopExecuting) {
        this.props.onExecutionStatusChange?.(false)
      }

      this._isMounted = false

      clearTimeout(this.autoCompleteTimer)
      clearTimeout(this.dragEndTimeout)
      clearTimeout(this.setParamsForTileTimeout)
      clearTimeout(this.queryInputTimer)
      clearTimeout(this.titleInputTimer)

      if (this.props.cancelQueriesOnUnmount) {
        this.cancelAllQueries()
      }
    } catch (error) {
      console.error(error)
    }
  }

  refreshLayout = () => {
    this.state.responseRef?.refreshLayout()
  }

  cancelAllQueries = () => {
    this.axiosSource?.cancel(REQUEST_CANCELLED_ERROR)
  }

  // What follows from other sources (onOtherSources) is part of their undo step. A new title or question comes from the
  // user.
  setParamsNow = (params, callbackArray = []) => {
    const isFromUser = 'title' in params || ('query' in params && params.query !== this.viewQuery)
    const isSameStep = !isFromUser && Date.now() < this.sourcesStep?.endsAt
    this.props.setParamsForTile(params, this.props.tile.i, callbackArray, ...(isSameStep ? [{ isSameStep }] : []))
  }

  debouncedSetParamsForTile = (params, callback) => {
    if (!this._isMounted) {
      clearTimeout(this.setParamsForTileTimeout)
      return
    }

    this.paramsToSet = {
      ...this.paramsToSet,
      ...params,
    }

    if (typeof callback === CustomColumnTypes.FUNCTION) {
      this.callbackArray = [...this.callbackArray, callback]
    }

    clearTimeout(this.setParamsForTileTimeout)
    const flush = () => {
      if (!this._isMounted) return
      this.setParamsNow(this.paramsToSet, _cloneDeep(this.callbackArray))
      this.paramsToSet = {}
      this.callbackArray = []
    }

    // queryId must reach the parent immediately so an in-flight dashboard save doesn't ship a stale value.
    if ('queryId' in params) {
      flush()
    } else {
      this.setParamsForTileTimeout = setTimeout(flush, this.debounceTime)
    }
  }

  getFilteredProps = (props) => {
    return {
      ...props,
      children: undefined,
      tileRef: undefined,
    }
  }

  // autoQLConfig scoped to this tile's own project, if it has one (multi-project dashboards)
  getTileAutoQLConfig = () => getTileScopedAutoQLConfig(this.props.autoQLConfig, this.props.tile)

  // authentication scoped to this tile's own project, if it has one and a token is cached for it (multi-project dashboards)
  getTileAuthentication = (props = this.props) =>
    getTileScopedAuthentication({
      authentication: props.authentication,
      tile: props.tile,
      getAuthenticationForProject: props.getAuthenticationForProject,
    })

  // Resolves true once this tile's per-project auth token is available (or not needed), false if it never arrives in time.
  // staleToken: a token matching it doesn't count as ready - used after onTileAuthExpired so we wait for an actual refresh.
  waitForTileAuthentication = (staleToken) => {
    const projectId = this.props.tile?.projectId
    if (projectId == null || !this.props.getAuthenticationForProject) {
      return Promise.resolve(true)
    }

    const isFreshAuth = (auth) => !!auth && (staleToken === undefined || auth.token !== staleToken)

    if (isFreshAuth(this.props.getAuthenticationForProject(projectId))) {
      return Promise.resolve(true)
    }

    const POLL_INTERVAL_MS = 100
    const MAX_WAIT_MS = 15000
    return new Promise((resolve) => {
      const start = Date.now()
      const check = () => {
        if (!this._isMounted) {
          resolve(true) // unmounted mid-wait - resolve so the promise doesn't dangle; callers re-check _isMounted
          return
        }
        if (isFreshAuth(this.props.getAuthenticationForProject?.(projectId))) {
          resolve(true)
          return
        }
        if (Date.now() - start >= MAX_WAIT_MS) {
          resolve(false)
          return
        }
        setTimeout(check, POLL_INTERVAL_MS)
      }
      check()
    })
  }

  // Another project's token, for a combined tile's other sources: waits for it as a tile waits for its own
  // (waitForTileAuthentication), and resolves undefined if it never arrives. Never falls back to the tile's own
  // token, which would ask the tile's own project instead. staleToken: one that was turned away doesn't count.
  waitForProjectAuthentication = (projectId, staleToken) => {
    const readAuthentication = () => {
      const authentication = this.props.getAuthenticationForProject?.(projectId)
      return authentication?.token && authentication.token !== staleToken ? authentication : undefined
    }

    const ready = readAuthentication()
    if (ready || !this.props.getAuthenticationForProject) {
      return Promise.resolve(ready)
    }

    return new Promise((resolve) => {
      const start = Date.now()
      const check = () => {
        const authentication = this._isMounted ? readAuthentication() : undefined
        if (authentication || !this._isMounted || Date.now() - start >= PROJECT_AUTH_MAX_WAIT_MS) {
          resolve(authentication)
          return
        }
        setTimeout(check, PROJECT_AUTH_POLL_INTERVAL_MS)
      }
      check()
    })
  }

  // Surface a clear auth error instead of firing a query that's guaranteed to 403
  handleUnavailableTileAuth = () => {
    const response = {
      data: {
        message: UNAUTHENTICATED_ERROR,
        reference_id: '1.1.401',
      },
    }
    return this.endTopQuery({ response })
  }

  // Wraps any query-firing call so it waits for this tile's per-project auth first (multi-project dashboards)
  runWithTileAuthGuard = (fireQuery) => {
    const attempt = (this._authGuardAttempt = (this._authGuardAttempt ?? 0) + 1)

    // Show the loading state while we wait for this tile's per-project token (if any) to resolve
    this.setTopExecutingState(true)

    return this.waitForTileAuthentication().then((authReady) => {
      if (!this._isMounted) {
        return undefined
      }
      if (authReady) {
        return fireQuery()
      }

      // Auth never arrived in time: surface the error now, but keep waiting one more window so a late
      // token replaces it with real data instead of leaving the tile stuck until a manual refresh.
      const errorResult = this.handleUnavailableTileAuth()
      this.waitForTileAuthentication().then((lateAuthReady) => {
        // A newer guard call (e.g. a manual refresh) supersedes this watcher, so the query never fires twice
        if (lateAuthReady && this._isMounted && this._authGuardAttempt === attempt) {
          fireQuery()
        }
      })
      return errorResult
    })
  }

  isQueryValid = (query) => {
    return !!query && !!query.trim()
  }

  // Only path that should write `isTopExecuting` — guarantees the parent is always notified of the transition.
  setTopExecutingState = (isTopExecuting, extraState = {}, callback) => {
    if (!this._isMounted) return
    this.setState(
      (prevState) => ({
        ...(typeof extraState === 'function' ? extraState(prevState) : extraState),
        isTopExecuting,
      }),
      () => {
        this.props.onExecutionStatusChange?.(isTopExecuting)
        callback?.()
      },
    )
  }

  setTopExecuted = () => {
    if (this._isMounted) {
      if (this.sourcesStep) {
        this.sourcesStep = { endsAt: Date.now() + SOURCES_STEP_SETTLE_MS }
      }
      // Applied here (once the refetch settles) since componentDidUpdate's isTopExecuting-gated branch never fires for it.
      const shouldForceRemount = this._forceRemountOnNextResponse
      this._forceRemountOnNextResponse = false
      this.setTopExecutingState(false, (prevState) => ({
        isTopExecuted: true,
        queryResponseVersion: shouldForceRemount ? prevState.queryResponseVersion + 1 : prevState.queryResponseVersion,
      }))
    }
  }

  // Helper function to detect error responses (matches QueryOutput.hasError logic)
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

  shouldHideOptions = (response) => {
    if (response?.data?.data?.replacements) return true
    if (response?.data?.data?.items) return true
    if (!response?.data?.reference_id) return false
    return this.hasError(response)
  }

  shouldShowDirtyBadge = () => {
    if (!this.props.isEditing || this.props.isFailed) return false
    if (!this.props.isDirty) return false
    if (this.props.tile?.splitView) return false // split view uses per-pane banners
    const { tile } = this.props
    if (tile?.queryId) return true
    if (tile?.queryResponse?.data?.data?.replacements) return true
    if (tile?.queryResponse?.data?.data?.items) return true
    return false
  }

  // Returns 'dirty', 'failed', or null for a split-view pane (isTopHalf=true → top query).
  getPaneBannerType = (isTopHalf) => {
    if (!this.props.isEditing) return null
    const { tile } = this.props
    if (!tile?.splitView) return null

    const response = isTopHalf ? tile?.queryResponse : tile?.secondQueryResponse

    if (this.props.isFailed && this.hasError(response)) return 'failed'

    if (!this.props.isDirty) return null

    if (response?.data?.data?.replacements) return 'dirty'
    if (response?.data?.data?.items) return 'dirty'

    if (!isTopHalf && !!tile.secondQuery && !tile.secondQueryId) return 'dirty'

    // Top fallback: if isDirty has no attributable bottom reason, show on top
    if (isTopHalf) {
      const bottomHasOwnReason =
        !!tile?.secondQueryResponse?.data?.data?.replacements ||
        !!tile?.secondQueryResponse?.data?.data?.items ||
        (!!tile.secondQuery && !tile.secondQueryId)
      if (!bottomHasOwnReason) return 'dirty'
    }

    return null
  }

  // Return true only for query translation errors (29.9.502) that warrant a force-retry
  isServerError = (resp) => {
    try {
      const ref = String(resp?.data?.reference_id || resp?.data?.referenceId || resp?.reference_id || '')
      if (ref.endsWith('.502')) return true
    } catch (e) {
      // treat unknown shapes as non-retryable
    }
    return false
  }

  // formatErrorResponse strips the status off a bare 401, leaving only the UNAUTHENTICATED_ERROR message
  isAuthError = (resp) => {
    return resp?.status === 401 || resp?.response?.status === 401 || resp?.data?.message === UNAUTHENTICATED_ERROR
  }

  normalizeAxisSorts = (v) => normalizeTileAxisSorts(v)

  // Helper to check if dataConfig has valid values
  hasValidDataConfig = (dataConfig) => {
    return dataConfig && (dataConfig.tableConfig != null || dataConfig.pivotTableConfig != null)
  }

  // Helper to filter out null/undefined values from config object
  filterValidConfig = (config) => {
    const filtered = {}

    this.configKeys.forEach((key) => {
      const value = config[key]
      // For dataConfig, check if it has valid values
      if (key === 'dataConfig') {
        if (this.hasValidDataConfig(value)) {
          filtered[key] = value
        }
      }
      // For tableFilters, allow empty arrays but not null/undefined
      else if (key === 'tableFilters') {
        if (value != null) {
          filtered[key] = value
        }
      }
      // For other fields, only include if truthy
      else if (value) {
        filtered[key] = value
      }
    })

    return filtered
  }

  // Save original tile config from DB for restoration after errors
  saveOriginalTileConfig = (tile) => {
    if (!tile) return

    // Only save if we have valid saved data (not just error responses)
    const hasValidResponse = tile.queryResponse && !this.hasError(tile.queryResponse)
    const hasSavedConfig = tile.displayType || tile.dataConfig || tile.aggConfig

    if (hasValidResponse || hasSavedConfig) {
      this.savedTileConfig = {
        displayType: tile.displayType,
        dataConfig: tile.dataConfig,
        aggConfig: tile.aggConfig,
        columns: tile.columns,
        tableFilters: tile.tableFilters,
        axisSorts: tile.axisSorts,
        networkColumnConfig: tile.networkColumnConfig,
        columnOrder: tile.columnOrder,
        frozenColumns: tile.frozenColumns,
        columnVisibility: tile.columnVisibility,
      }
    }
  }

  // Restore saved tile config after error
  restoreSavedTileConfig = () => {
    const configToRestore = this.filterValidConfig(this.savedTileConfig)
    if (Object.keys(configToRestore).length > 0) {
      this.debouncedSetParamsForTile(configToRestore)
    }
  }

  getNetworkColumnConfig = (response) => {
    try {
      let cols = response?.data?.data?.columns || []
      if (!cols.length && Array.isArray(response?.data?.data?.rows) && response.data.data.rows.length > 0) {
        const firstRow = response.data.data.rows[0]
        cols = Array.isArray(firstRow)
          ? firstRow.map((_, i) => ({ name: `col${i}` }))
          : Object.keys(firstRow || {}).map((k) => ({ name: k }))
      }
      const detected = typeof findNetworkColumns === 'function' ? findNetworkColumns(cols) : null
      if (detected && detected.sourceColumnIndex !== -1 && detected.targetColumnIndex !== -1) {
        return {
          sourceColumnIndex: detected.sourceColumnIndex,
          targetColumnIndex: detected.targetColumnIndex,
          weightColumnIndex: detected.weightColumnIndex,
        }
      }
      return null
    } catch (e) {
      return null
    }
  }

  endTopQuery = ({ response, isReset = false, queryChanged = true, isCachedRefresh = false }) => {
    if (response?.data?.message !== REQUEST_CANCELLED_ERROR) {
      const isError = this.hasError(response)

      // Build params to set - always include queryResponse
      const paramsToSet = {
        queryResponse: response,
        defaultSelectedSuggestion: undefined,
      }

      if (isError) {
        // If there's an error, restore the saved tile config
        // Merge restoration directly into the same debounced call to avoid timing issues
        Object.assign(paramsToSet, this.filterValidConfig(this.savedTileConfig))
      } else {
        if (queryChanged || !this.props.tile?.queryId || !isCachedRefresh) {
          const queryId = this.getQueryIdAfterRun(response, { isCachedRefresh })
          if (queryId) {
            paramsToSet.queryId = queryId
          }
        }
        // If successful, update saved config with current tile config (preserve user's saved settings)
        const currentTile = this.props.tile
        if (currentTile) {
          // Only update dataConfig if it has valid values (not just an object with undefined properties)
          const hasValidCurrentDataConfig = this.hasValidDataConfig(currentTile.dataConfig)

          if (isReset) {
            // props.tile is stale during reset — only take its display type; everything a reset clears stays cleared.
            this.savedTileConfig = getResetTile({
              ...this.savedTileConfig,
              displayType: currentTile.displayType || this.savedTileConfig.displayType,
            })
          } else {
            this.savedTileConfig = {
              ...this.savedTileConfig,
              displayType: currentTile.displayType || this.savedTileConfig.displayType,
              dataConfig: hasValidCurrentDataConfig ? currentTile.dataConfig : this.savedTileConfig.dataConfig,
              aggConfig: currentTile.aggConfig || this.savedTileConfig.aggConfig,
              columns: currentTile.columns || this.savedTileConfig.columns,
              tableFilters:
                currentTile.tableFilters != null ? currentTile.tableFilters : this.savedTileConfig.tableFilters,
              axisSorts: currentTile.axisSorts || this.savedTileConfig.axisSorts,
              networkColumnConfig: currentTile.networkColumnConfig || this.savedTileConfig.networkColumnConfig,
              columnOrder: currentTile.columnOrder || this.savedTileConfig.columnOrder,
              frozenColumns: currentTile.frozenColumns || this.savedTileConfig.frozenColumns,
              columnVisibility: currentTile.columnVisibility ?? this.savedTileConfig.columnVisibility,
            }
          }
        }
        // After the bookkeeping above, which an answer with other columns undoes (and before what's worked out from
        // the answer's own columns)
        Object.assign(paramsToSet, this.getCombinedViewParams(response))
        paramsToSet.networkColumnConfig = this.getNetworkColumnConfig(response)
      }

      // Update component key after getting new response
      // so QueryOutput completely resets
      this.debouncedSetParamsForTile(paramsToSet, this.setTopExecuted)
      return response
    } else {
      return Promise.reject(REQUEST_CANCELLED_ERROR)
    }
  }

  getDashboardSource = () => {
    const { dashboardId, isProjectDashboard, isEditing } = this.props
    return buildDashboardSource({ dashboardId, isProjectDashboard, isEditing })
  }

  // The query id a tile keeps after a run (getTileQueryIdAfterRun). A combined answer's own id is made up in the
  // browser, so a combined tile keeps its own source's: the next run sends it as the source query, and only the
  // tile's own project knows it.
  getQueryIdAfterRun = (response, { isCachedRefresh } = {}) => {
    if (isCombinedResponse(response)) {
      return this.combinedOwnQueryId
    }
    return getTileQueryIdAfterRun(response, { isCachedRefresh, savedQueryId: this.props.tile?.queryId })
  }

  // ----- Combined tiles (combineTile.js) -----

  // The tile's combine spec while combined tiles are on (enableCombinedTiles), else null: the tile is a plain one
  getCombineSpec = (combine = this.props.tile?.combine) =>
    this.props.enableCombinedTiles
      ? getCombineSpec({ combine }, { projectSelectList: this.props.projectSelectList })
      : null

  // Whether the tile was given other sources, or other pairs of their columns: by the data sources window, or by the host
  // (undo, redo). Another view isn't one, nor is a spec the tile's own run put on it (processTileTop).
  hasOtherSources = (prevTile) => {
    const { enableCombinedTiles, tile } = this.props
    if (!enableCombinedTiles) {
      return false
    }
    const isApplied =
      !!this.appliedSources &&
      isSameCombine(tile?.combine, this.appliedSources.combine) &&
      this.projectIdsEqual(tile?.projectId, this.appliedSources.projectId)
    return (
      isApplied || (!isSameCombine(tile?.combine, prevTile?.combine) && !isSameCombine(tile?.combine, this.ranCombine))
    )
  }

  // Whether the tile shows a combined answer now, and so its table, columns and query id are made in the browser
  isShowingCombinedAnswer = () => !!this.getCombineSpec() && isCombinedResponse(this.props.tile?.queryResponse)

  getCombineOwnProjectId = (spec) =>
    getOwnCombineProjectId({
      spec,
      tileProjectId: this.props.tile?.projectId,
      defaultProjectId: getAutoQLConfig(this.props.autoQLConfig).projectId,
    })

  // The tile's own query, through the tile query as for any tile. A stored answer saved from a combined tile isn't
  // its own source's answer: then it asks the source itself.
  runOwnQuery = (requestData, queryFunction) =>
    this.executeQueryWithForceRetry(requestData, queryFunction).then((response) =>
      isCombinedResponse(response) ? this.executeQueryWithForceRetry(requestData, runQuery) : response,
    )

  // Asks another source of a combined tile, with that source's own token (run(authentication) makes the request).
  // When the source turns the token away (it expired), asks the host for a fresh one and asks once more, as the tile
  // does for its own source (retryWithFreshAuth).
  runWithSourceAuthentication = (source, run, { staleToken } = {}) =>
    this.waitForProjectAuthentication(source.projectId, staleToken).then((authentication) => {
      if (!authentication) {
        return Promise.reject(getMissingTokenResponse(source))
      }
      return run(authentication).catch((error) => {
        const canRetry = staleToken === undefined && typeof this.props.onTileAuthExpired === 'function'
        if (canRetry && this._isMounted && this.isAuthError(error?.response || error)) {
          this.props.onTileAuthExpired(source.projectId)
          return this.runWithSourceAuthentication(source, run, { staleToken: authentication.token })
        }
        return Promise.reject(error)
      })
    })

  runOtherCombinedSource = (source, requestData) =>
    this.runWithSourceAuthentication(source, (authentication) =>
      runQuery({
        ...requestData,
        ...getAuthentication(authentication),
        ...getTileScopedAutoQLConfig(this.props.autoQLConfig, { projectId: source.projectId }),
        // The values the user picked for the tile's own source belong to its model; another model has its own
        enableQueryValidation: false,
        skipQueryValidation: true,
        userSelection: undefined,
        // The tile's saved query id is its own source's
        sourceQuery: undefined,
        // A source that can't answer is named under the tile; suggestions of other questions have nowhere to show
        allowSuggestions: false,
      }),
    )

  // Runs the tile's question on every source of its combine spec at once, then lines up and stacks the answers.
  // `answers` holds those the data sources window asked for already, as promises by project key.
  // Resolves with the combined answer, or with the own source's answer when it asks the user to choose (query
  // validation, suggestions); rejects like a single query when no source answered.
  processCombinedQuery = ({ combine, requestData, queryFunction, isCachedRefresh, answers }) => {
    const spec = this.getCombineSpec(combine)
    // Answers combined before belong to the answer this run replaces: clicks wait for this run's (ensureCombinedAnswers)
    const replaced = this.combined
    this.combined = undefined
    const runId = (this.combinedRunId = (this.combinedRunId ?? 0) + 1)
    const ownProjectId = this.getCombineOwnProjectId(spec)
    const runs = spec.sources.map((source) => {
      const answer = answers?.[projectKey(source.projectId)]
      if (answer) {
        return answer
      }
      return sameProjectId(source.projectId, ownProjectId)
        ? this.runOwnQuery(requestData, queryFunction)
        : this.runOtherCombinedSource(source, requestData)
    })

    const run = Promise.allSettled(runs).then((results) => {
      const outcomes = results.map((result, i) => ({ ...spec.sources[i], response: getSettledResponse(result) }))
      const cancelled = outcomes.find((outcome) => outcome.response?.data?.message === REQUEST_CANCELLED_ERROR)
      if (cancelled) {
        return Promise.reject(cancelled.response)
      }

      const own = outcomes.find((outcome) => sameProjectId(outcome.projectId, ownProjectId))
      const ownData = own?.response?.data?.data
      if (ownData?.replacements || ownData?.items) {
        return own.response
      }

      const combined = combineAnswers({ spec, outcomes, ownProjectId })
      if (!combined) {
        return Promise.reject(own?.response ?? outcomes[0]?.response)
      }

      // Each source's whole answer stays here, with its own query id, for other views and drilldowns by source, and
      // with what they answer, for the data sources window. A run a newer one has replaced leaves them to the newer one.
      if (runId === this.combinedRunId) {
        const answered = Object.fromEntries(
          outcomes.map(({ projectId, response }) => [projectKey(projectId), response]),
        )
        this.combined = { ...combined, query: requestData.query, combine, answers: answered }
        // An own answer the tile had already keeps the id it came with: a cached one's own can't be drilled
        // (getTileQueryIdAfterRun)
        const isSameOwnAnswer =
          !!own &&
          sameProjectId(replaced?.ownProjectId, ownProjectId) &&
          replaced.answers[projectKey(ownProjectId)] === own.response
        if (!isSameOwnAnswer) {
          this.combinedOwnQueryId =
            own && isDataAnswer(own.response)
              ? getTileQueryIdAfterRun(own.response, { isCachedRefresh, savedQueryId: this.props.tile?.queryId })
              : this.props.tile?.queryId
        }
      }

      const view = COMBINE_VIEWS.includes(combine.view) ? combine.view : getOpeningView(combined)
      return buildCombinedResponse({ combined, view, query: requestData.query })
    })

    this.combinedRun = run
    const settle = () => {
      if (this.combinedRun === run) {
        this.combinedRun = undefined
      }
    }
    run.then(settle, settle)
    return run
  }

  // The sources' answers behind the combined answer the tile shows. A combined answer shown as it was saved (the
  // dashboard didn't run its tiles, or undo brought it back) has none here: then the sources are asked again, as a run
  // asks them, or the run already under way is waited for. Resolves with them, or with undefined when they can't be
  // combined now.
  ensureCombinedAnswers = () => {
    const { combined } = this
    if (combined?.query === this.viewQuery && isSameCombine(combined?.combine, this.props.tile?.combine)) {
      return Promise.resolve(combined)
    }
    const run = this.combinedRun ?? this.processQuery({ query: this.viewQuery, skipQueryValidation: true })
    return run.then(
      () => this.combined,
      () => this.combined,
    )
  }

  // The view the tile shows: the one its combined answer was built as (a total that can't be shown shows each
  // source), else the one its spec asks for
  getShownCombineView = (spec) =>
    (this.isShowingCombinedAnswer() && getCombinedInfo(this.props.tile?.queryResponse)?.effectiveView) || spec?.view

  // The view settings that go with an answer when a combined answer is in play. A combined answer's view gets its own
  // display type and clean settings when its columns differ from the ones the tile's settings were made for (another
  // view, or a source dropped out). A plain answer after a combined one (combined tiles turned off) gets clean settings
  // too: the tile's were made for the combined columns. Nothing changes between two plain answers.
  getCombinedViewParams = (response) => {
    const previous = this.props.tile?.queryResponse ?? this.sourcesStep?.replacedAnswer
    const isCombined = isCombinedResponse(response)
    if (!isCombined && !isCombinedResponse(previous)) {
      return {}
    }
    const columnsOf = (r) => (r?.data?.data?.columns ?? []).map((column) => `${column.name}:${column.type}`).join('|')
    if (
      isCombined &&
      isCombinedResponse(previous) &&
      columnsOf(previous) === columnsOf(response) &&
      this.props.tile?.displayType
    ) {
      return {}
    }
    this.savedTileConfig = getResetTile(this.savedTileConfig)
    return {
      ...getTileResetClears(this.props.tile),
      ...(isCombined ? { displayType: getCombinedViewDisplayType(response) } : {}),
    }
  }

  onCombineViewChange = (view) => {
    const spec = this.getCombineSpec()
    if (!spec) {
      return
    }

    const combine = { ...this.props.tile.combine, view }
    const keepChoice = () => {
      if (view !== spec.view) {
        this.props.setParamsForTile({ combine }, this.props.tile.i, [])
      }
    }
    // The view already shown (a total that can't be shown shows each source), or no combined answer to show it with
    // (the tile's answer isn't one): the choice is kept for the tile's next answer, and nothing else changes
    if (view === this.getShownCombineView(spec) || !this.isShowingCombinedAnswer()) {
      keepChoice()
      return
    }

    this.ensureCombinedAnswers().then((combined) => {
      if (!this._isMounted) {
        return
      }
      if (!combined) {
        keepChoice()
        return
      }
      const queryResponse = buildCombinedResponse({ combined, view, query: combined.query })
      // The view settings go only when the view's columns differ from those they were made for
      this.debouncedSetParamsForTile({ ...this.getCombinedViewParams(queryResponse), combine, queryResponse })
    })
  }

  // Asks the tile's own source with the tile's token. When the source turns it away (it expired), asks the host for a
  // fresh one and asks once more, as a tile's query does (retryWithFreshAuth).
  runWithTileAuthentication = (run) =>
    run(this.getTileAuthentication()).catch((error) => {
      const projectId = this.props.tile?.projectId
      const canRetry = projectId != null && typeof this.props.onTileAuthExpired === 'function' && this._isMounted
      if (!canRetry || !this.isAuthError(error?.response || error)) {
        return Promise.reject(error)
      }
      const staleToken = this.getTileAuthentication()?.token
      this.props.onTileAuthExpired(projectId)
      return this.waitForTileAuthentication(staleToken).then((authReady) =>
        authReady && this._isMounted ? run(this.getTileAuthentication()) : Promise.reject(error),
      )
    })

  // A click on a combined answer drills into the sources its row comes from, each with its own token and query id, and
  // with the table's filters as each source names them (getCombinedDrilldowns). `columnName`: the clicked value
  // column, which in the table view says whose value it is. One source's answer comes back named with its source, so
  // the drilldown window asks that source for more (see Dashboard); several are stacked into one answer made in the
  // browser (stackDrilldownAnswers).
  runCombinedDrilldown = ({ groupBys, pageSize, tableFilters, columnName }) =>
    this.ensureCombinedAnswers().then((combined) => {
      if (!combined) {
        return Promise.reject(new Error("This combined tile's sources can't be drilled into now"))
      }

      const view = this.getShownCombineView(this.getCombineSpec())
      const drilldowns = getCombinedDrilldowns({ combined, groupBys, tableFilters, columnName, view })
      const runs = drilldowns.map((drilldown) => {
        const isOwn = sameProjectId(drilldown.projectId, combined.ownProjectId)
        const run = (authentication) =>
          runDrilldown({
            ...getAuthentication(authentication),
            ...getTileScopedAutoQLConfig(this.props.autoQLConfig, { projectId: drilldown.projectId }),
            // A cached run's own query id can't be drilled; the tile keeps the one that can (getTileQueryIdAfterRun)
            queryID: isOwn ? this.combinedOwnQueryId : drilldown.queryId,
            source: this.getDashboardSource(),
            groupBys: drilldown.groupBys,
            tableFilters: drilldown.tableFilters,
            pageSize,
          })
        return isOwn ? this.runWithTileAuthentication(run) : this.runWithSourceAuthentication(drilldown, run)
      })

      return Promise.allSettled(runs).then((results) =>
        stackDrilldownAnswers({
          combined,
          results: results.map((result, i) => ({
            projectId: drilldowns[i].projectId,
            label: drilldowns[i].label,
            response: getSettledResponse(result),
          })),
        }),
      )
    })

  // The combine spec a run of this question goes by. A new question drops the column pairs and renames, which were made
  // for the old question's columns.
  getCombineForQuery = (query) => {
    const combine = this.props.tile?.combine
    return this.props.enableCombinedTiles && query !== this.viewQuery ? getCombineForNewQuestion(combine) : combine
  }

  // ----- The data sources window (TileSourcesModal.js) -----

  // What it opens with: the question a run would ask, the tile's sources and spec, and the answers it has to that
  // question
  getTileSources = () => {
    const { tile } = this.props
    const query = tile?.defaultSelectedSuggestion || this.state.query
    const spec = this.getCombineSpec()
    const ownProjectId = this.getCombineOwnProjectId(spec)
    const ownLabel = this.findProjectInList(ownProjectId)?.displayName ?? this.getSelectedProjectName()
    // None for a tile that names no project on a dashboard that names none either
    const ownSources = ownProjectId === undefined ? [] : [{ projectId: ownProjectId, label: ownLabel }]

    return {
      query: this.isQueryValid(query) ? query : undefined,
      sources: spec?.sources ?? ownSources,
      combine: spec ? this.getCombineForQuery(query) : undefined,
      ownProjectId,
      answers: (this.combined?.query === query && this.combined?.answers) || {},
      // A combined tile's settings were made for its sources' stacked columns, not for one source's
      clearingNote: getClearingNote(tile, spec ? undefined : ownLabel),
    }
  }

  // Asks the host for a source's token when it has none: no tile may be on that source yet
  requestMissingToken = (projectId) => {
    const { getAuthenticationForProject, onTileAuthExpired } = this.props
    const isNamed = projectId !== undefined && projectId !== null
    if (isNamed && getAuthenticationForProject && !getAuthenticationForProject(projectId)?.token) {
      onTileAuthExpired?.(projectId)
    }
  }

  // Asks a ticked source the question as a run of the combined tile asks it, except that the window has nowhere to
  // choose from suggestions or validated values
  askSource = (source, { query, axiosSource }) => {
    const isOwn = sameProjectId(source.projectId, this.getCombineOwnProjectId(this.getCombineSpec()))
    this.requestMissingToken(isOwn ? this.props.tile?.projectId : source.projectId)

    const getRequestData = () =>
      this.getRequestData({
        query,
        userSelection: query === this.viewQuery ? this.props.tile?.queryValidationSelections : undefined,
        skipQueryValidation: true,
        axiosSource,
        isCombined: true,
      })
    if (!isOwn) {
      return this.runOtherCombinedSource(source, getRequestData())
    }
    return this.waitForTileAuthentication().then((authReady) =>
      authReady
        ? this.runOwnQuery({ ...getRequestData(), allowSuggestions: false }, runQuery)
        : Promise.reject(getMissingTokenResponse(source)),
    )
  }

  // Puts the chosen sources on the tile, which then runs them with the answers the window has (onOtherSources). What was
  // made for the columns the tile had goes, with the answer it had: its filters, sorts, added columns and other view
  // settings.
  applySources = ({ projectId, combine, query, answers, axiosSource }) => {
    this.closeProjectModal()
    const { tile, setParamsForTile } = this.props
    if (!combine && !this.getCombineSpec()) {
      this.onProjectSelectChange(projectId)
      return
    }

    const clears = getTileResetClears(tile, this.savedTileConfig)
    this.savedTileConfig = {}
    this.appliedSources = { projectId, combine, query, answers, axiosSource, replacedAnswer: tile.queryResponse }
    // The display type was picked for the combined columns; a plain tile picks its own
    const displayType = combine ? {} : { displayType: undefined }
    setParamsForTile({ ...clears, ...displayType, projectId, combine, queryResponse: null }, tile.i, [])
  }

  // Runs the sources the tile was given: those just applied with the answers the window has. Undo and redo bring the
  // sources' answer back with them, so then the tile only stops what it was asking. What the tile gets from either, its
  // answer and its chart's settings, belongs to the undo step that gave it the sources: undo would stop halfway, at an
  // answer that isn't theirs, if they were steps of their own.
  onOtherSources = (prevTile) => {
    const { tile } = this.props
    const applied = this.appliedSources
    this.appliedSources = undefined
    this.ranCombine = tile.combine

    if (!applied) {
      // The settings of the sources it had until now are no fallback for these
      this.savedTileConfig = {}
      this.saveOriginalTileConfig(tile)

      const getAnswerId = ({ queryResponse } = {}) => queryResponse?.data?.data?.query_id
      if (tile.queryResponse && getAnswerId(tile) !== getAnswerId(prevTile)) {
        this.cancelAllQueries()
        this.sourcesStep = { endsAt: Date.now() + SOURCES_STEP_SETTLE_MS }
        if (this.state.isTopExecuting) {
          this.setTopExecuted()
        }
        return
      }
    }

    const run = applied ? { ...applied, isReset: true } : { query: tile.query }
    if (this.isQueryValid(run.query)) {
      this.processTile(run)?.catch?.(() => {}) // errors already surface via tile state
      this.sourcesStep = { endsAt: Infinity, replacedAnswer: applied?.replacedAnswer }
    }
  }

  // A combined tile sorts and filters in the browser and adds no columns, so none of its own sorts, filters or
  // added columns goes with a request (the filters of one source's model mean nothing to another's). The
  // dashboard's slicers do, to every source, as they go to every tile. Each source gets its whole answer.
  getCombinedRequestParams = () => ({
    newColumns: [],
    displayOverrides: [],
    filters: [...(this.props.dashboardSlicers ?? [])],
    orders: [],
    tableFilters: [],
    pageSize: undefined,
  })

  // The request for a run on the tile's own project. isCombined: for a run of several sources (processCombinedQuery).
  getRequestData = ({ query, userSelection, skipQueryValidation, isReset, axiosSource, isCombined }) => ({
    ...getAuthentication(this.getTileAuthentication()),
    ...this.getTileAutoQLConfig(),
    enableQueryValidation: !this.props.isEditing
      ? false
      : getAutoQLConfig(this.props.autoQLConfig).enableQueryValidation,
    skipQueryValidation: skipQueryValidation,
    // Columns, overrides, filters (plus dashboard slicers, applied even during reset), orders,
    // page size and source query, all from the tile's saved config.
    ...getTileRequestParams({
      tile: this.props.tile,
      isReset,
      dashboardSlicers: this.props.dashboardSlicers,
      dataPageSize: this.props.dataPageSize,
    }),
    source: this.getDashboardSource(),
    scope: 'dashboards',
    userSelection,
    cancelToken: axiosSource?.token,
    query,
    force: false,
    ...(isCombined ? this.getCombinedRequestParams() : {}),
  })

  processQuery = ({
    query,
    userSelection,
    skipQueryValidation,
    source,
    isCachedRefresh,
    isReset = false,
    axiosSource = this.axiosSource,
    combine = this.props.tile?.combine,
    answers,
  }) => {
    if (this.isQueryValid(query)) {
      this.ranCombine = combine
      const isCombined = !!this.getCombineSpec(combine)
      const requestData = this.getRequestData({
        query,
        userSelection,
        skipQueryValidation,
        isReset,
        axiosSource,
        isCombined,
      })

      // For Nikki: using GET (`runCachedDashboardQuery`) until backend supports POST. When ready, use `runCachedDashboardQueryPost` here instead.
      const queryFunction = isCachedRefresh ? runCachedDashboardQueryPost : runQuery

      if (isCachedRefresh) {
        requestData.dashboardId = this.props.dashboardId
        requestData.tileKey = this.props.tileKey
        requestData.queryIndex = 0
      }

      if (isCombined) {
        return this.processCombinedQuery({ combine, requestData, queryFunction, isCachedRefresh, answers }).then(
          (response) => {
            this.topRequestData = requestData
            return response
          },
        )
      }

      // Answers combined before belong to no answer of this tile now
      this.combined = undefined
      return this.runOwnQuery(requestData, queryFunction)
        .then((response) => {
          this.topRequestData = requestData
          return Promise.resolve(response)
        })
        .catch((error) => Promise.reject(error))
    }
    return Promise.reject()
  }

  executeQueryWithForceRetry(requestData, queryFunction, { authRetried = false } = {}) {
    const tryRequest = (data) => queryFunction(data)

    return tryRequest(requestData).catch((err) => {
      const resp = err?.response || err

      try {
        // Only force-retry on custom dashboards. Project-based dashboards should never force a fresh (uncached) query.
        if (this.isServerError(resp) && !requestData.force && !this.props.isProjectDashboard) {
          const retryData = { ...requestData, force: true }

          // Emit telemetry (prefer `onRetry`, fallback to `onErrorCallback`).
          try {
            const payload = { type: 'retry', retryData }
            if (typeof this.props?.onRetry === 'function') this.props.onRetry(payload)
            else if (typeof this.props?.onErrorCallback === 'function') this.props.onErrorCallback(payload)
          } catch (e) {
            // ignore
          }

          // Immediate retry using the original query function
          return tryRequest(retryData)
        }

        // A real 401 usually means this tile's token expired mid-session - ask the host for a fresh one and retry once.
        if (!authRetried && this.isAuthError(resp)) {
          return this.retryWithFreshAuth(requestData, queryFunction, err)
        }
      } catch (e) {
        // detection error - fall through to rethrow original
      }

      return Promise.reject(err)
    })
  }

  retryWithFreshAuth = (requestData, queryFunction, originalError) => {
    const projectId = this.props.tile?.projectId
    if (projectId == null || typeof this.props.onTileAuthExpired !== 'function') {
      return Promise.reject(originalError)
    }

    const staleToken = this.props.getAuthenticationForProject?.(projectId)?.token
    this.props.onTileAuthExpired(projectId)

    return this.waitForTileAuthentication(staleToken).then((authReady) => {
      if (!authReady || !this._isMounted) {
        return Promise.reject(originalError)
      }

      const retryData = { ...requestData, ...getAuthentication(this.getTileAuthentication()) }
      return this.executeQueryWithForceRetry(retryData, queryFunction, { authRetried: true })
    })
  }

  processTileTop = ({
    query,
    userSelection,
    skipQueryValidation,
    source,
    pageSize,
    isCachedRefresh,
    isReset = false,
    axiosSource,
    combine = this.getCombineForQuery(query),
    answers,
  }) => {
    this.setTopExecutingState(true, { queryResponse: null })
    const queryChanged = this.props.tile.query !== query
    const skipValidation = skipQueryValidation || (this.props.tile.skipQueryValidation && !queryChanged)

    // A new query gets a clean tile, same as a reset: every view setting was made for the old query's columns.
    const clearsView = isReset || query !== this.viewQuery
    this.viewQuery = query

    const queryValidationSelections =
      userSelection || (queryChanged ? undefined : this.props.tile?.queryValidationSelections)

    // New query is running, reset temporary state fields
    const paramsToSet = {
      query,
      skipQueryValidation: skipValidation,
      defaultSelectedSuggestion: undefined,
      queryValidationSelections,
      ...(combine === this.props.tile.combine ? {} : { combine }),
    }

    if (clearsView) {
      // props.tile and savedTileConfig are stale here, so clear every field a reset clears from either.
      Object.assign(paramsToSet, getTileResetClears(this.props.tile, this.savedTileConfig, paramsToSet))
      // Cut the saved config too, so an error doesn't restore the cleared settings.
      this.savedTileConfig = getResetTile(this.savedTileConfig)
    } else {
      // Use saved config as fallback if props haven't been updated yet (e.g., after error restoration)
      // Only include dataConfig if it has valid values (not just an object with undefined properties)
      const dataConfig = this.hasValidDataConfig(this.props.tile.dataConfig)
        ? this.props.tile.dataConfig
        : this.savedTileConfig.dataConfig
      const tableFilters = this.props.tile.tableFilters || this.savedTileConfig.tableFilters

      paramsToSet.columns = this.props.tile.columns || this.savedTileConfig.columns
      if (this.hasValidDataConfig(dataConfig)) {
        paramsToSet.dataConfig = dataConfig
      }
      if (tableFilters != null) {
        paramsToSet.tableFilters = tableFilters
      }
    }

    this.debouncedSetParamsForTile(paramsToSet)

    return this.processQuery({
      query,
      userSelection: queryValidationSelections,
      skipQueryValidation: skipQueryValidation,
      source,
      isCachedRefresh,
      isReset: clearsView,
      axiosSource,
      combine,
      answers,
    })
      .then((response) => {
        return this.endTopQuery({ response, isReset: clearsView, queryChanged, isCachedRefresh })
      })
      .catch((response) => {
        if (response?.data?.message === REQUEST_CANCELLED_ERROR) {
          return undefined
        }

        return this.endTopQuery({ response, isReset: clearsView, isCachedRefresh })
      })
  }

  clearTopQueryResponse = (newState = {}) => {
    this.setTopExecutingState(false, {
      isTopExecuted: false,
      userSelection: undefined,
      ...newState,
    })

    this.debouncedSetParamsForTile({
      queryResponse: undefined,
    })
  }

  // combine, answers and axiosSource: from the data sources window (applySources), with what cancels its answers still on
  // their way.
  processTile = ({
    query,
    skipQueryValidation,
    source,
    isCachedRefresh,
    isReset = false,
    combine,
    answers,
    // Captured now, before the auth wait, so a request built after the wait uses its own token
    // instead of whatever this.axiosSource has since become.
    axiosSource = axios.CancelToken?.source(),
  } = {}) => {
    this.axiosSource?.cancel(REQUEST_CANCELLED_ERROR)
    this.axiosSource = axiosSource
    this.sourcesStep = undefined

    const q1 = query || this.props.tile.defaultSelectedSuggestion || this.state.query

    return this.runWithTileAuthGuard(() => {
      // Undo may have stopped it while it waited for its token, with no other run to follow it (onOtherSources)
      if (this.props.enableCombinedTiles && axiosSource?.token?.reason) {
        return undefined
      }
      return this.processTileTop({
        query: q1,
        skipQueryValidation,
        source,
        isCachedRefresh,
        isReset,
        axiosSource,
        combine,
        answers,
      })
    })
      .then((queryResponse) => {
        // Read queryId from the response since this.props.tile.queryId is stale until the debounce lands - except
        // that a cached refresh keeps the saved id (getTileQueryIdAfterRun). Hosts store what this resolves with.
        const queryId = this.getQueryIdAfterRun(queryResponse, { isCachedRefresh })
        return {
          ...this.props.tile,
          ...(queryId ? { queryId } : {}),
          queryResponse,
          defaultSelectedSuggestion: undefined,
        }
      })
      .catch(() => {
        return Promise.reject()
      })
  }

  debounceQueryInputChange = (query) => {
    if (query === this.state.query) {
      return
    }

    this.setState({ query, queryValidationSelections: undefined })

    clearTimeout(this.queryInputTimer)
    this.queryInputTimer = setTimeout(() => {
      const params = {
        query,
        pageSize: undefined,
        aggConfig: undefined,
        dataConfig: undefined,
        queryValidationSelections: undefined,
      }
      if (!query) {
        params.queryResponse = null
        params.queryId = undefined
      }
      this.debouncedSetParamsForTile(params)
    }, 600)
  }

  debounceTitleInputChange = (title) => {
    this.setState({ title })

    clearTimeout(this.titleInputTimer)
    this.titleInputTimer = setTimeout(() => {
      this.debouncedSetParamsForTile({ title })
    }, 600)
  }

  onQueryTextKeyDown = (e) => {
    if (e.key === 'Enter' && e.target.value) {
      this.processTile({ query: e.target.value })
      e.target.blur()
    }
  }

  onSuggestionClick = ({ query, userSelection, isButtonClick, source }) => {
    this.setState({ query })

    if (isButtonClick) {
      this.axiosSource?.cancel(REQUEST_CANCELLED_ERROR)
      // Captured now, before the auth wait, so a request built after the wait uses its own token
      // instead of whatever this.axiosSource has since become.
      const axiosSource = axios.CancelToken?.source()
      this.axiosSource = axiosSource

      this.runWithTileAuthGuard(() =>
        this.processTileTop({
          query,
          userSelection,
          skipQueryValidation: true,
          source,
          axiosSource,
        }),
      )
    } else {
      this.debouncedSetParamsForTile({ defaultSelectedSuggestion: query })
    }
  }

  onSuggestionsFetchRequested = ({ value }) => {
    if (this.autoCompleteTimer) {
      clearTimeout(this.autoCompleteTimer)
    }
    this.autoCompleteTimer = setTimeout(() => {
      fetchAutocomplete({
        suggestion: value,
        ...getAuthentication(this.getTileAuthentication()),
      })
        .then((response) => {
          if (this._isMounted) {
            const body = response?.data?.data

            const sortingArray = []
            let suggestionsMatchArray = []
            autoCompleteArray = []
            suggestionsMatchArray = body.matches

            for (let i = 0; i < suggestionsMatchArray.length; i++) {
              sortingArray.push(suggestionsMatchArray[i])

              if (i === 4) {
                break
              }
            }

            sortingArray.sort((a, b) => b.length - a.length)
            for (let idx = 0; idx < sortingArray.length; idx++) {
              const anObject = {
                name: sortingArray[idx],
              }
              autoCompleteArray.push(anObject)
            }

            this.setState({
              suggestions: autoCompleteArray,
            })
          }
        })
        .catch((error) => {
          console.error(error)
        })
    }, 300)
  }

  onSuggestionsClearRequested = () => {
    this.setState({
      suggestions: [],
    })
  }

  userSelectedSuggestionHandler = (userSelectedValueFromSuggestionBox) => {
    if (userSelectedValueFromSuggestionBox && userSelectedValueFromSuggestionBox.name && this._isMounted) {
      const newQuery = userSelectedValueFromSuggestionBox.name
      this.userSelectedValue = newQuery
      this.userSelectedSuggestion = true
      this.setState({ query: newQuery })
      this.debouncedSetParamsForTile({ query: newQuery })
    }
  }

  onQueryInputChange = (e) => {
    // If input change we want to start validating the new queries again
    if (this.props.tile.skipQueryValidation) {
      this.debouncedSetParamsForTile({ skipQueryValidation: false })
    }

    if (this.userSelectedSuggestion && (e.keyCode === 38 || e.keyCode === 40)) {
      // keyup or keydown
      return // return to let the component handle it...
    }

    if (e?.target?.value || e?.target?.value === '') {
      this.debounceQueryInputChange(e.target.value)
    } else {
      // User clicked on autosuggest item
      this.processTile({ query: this.userSelectedValue })
    }
  }

  onQueryValidationSelectOption = (queryText, selections) => {
    this.setState({ query: queryText })
    this.debouncedSetParamsForTile({
      query: queryText,
      queryValidationSelections: selections,
    })
  }

  onPageSizeChange = (pageSize, newRows = []) => {
    const queryResponse = this.props.tile?.queryResponse?.data?.data?.rows
      ? _cloneDeep(this.props.tile.queryResponse)
      : undefined

    queryResponse.data.data.rows = newRows

    this.debouncedSetParamsForTile({ pageSize, queryResponse })
  }

  onAggConfigChange = (aggConfig) => this.debouncedSetParamsForTile({ aggConfig })
  // Persist data config immediately so axis selector save actions are not lost
  // when users quickly save the dashboard before debounce flushes.
  onDataConfigChange = (dataConfig) => {
    this.setParamsNow({ dataConfig })
  }
  onDisplayTypeChange = (displayType) => this.debouncedSetParamsForTile({ displayType })
  onBucketSizeChange = (bucketSize) => this.debouncedSetParamsForTile({ bucketSize })
  onNetworkColumnChange = (networkColumnConfig) => this.debouncedSetParamsForTile({ networkColumnConfig })
  onLegendFilterChange = (legendFilterConfig) => this.debouncedSetParamsForTile({ legendFilterConfig })
  onAxisSortChange = (axisSorts) => this.debouncedSetParamsForTile({ axisSorts })
  // A combined answer's query id is made up in the browser: a combined tile keeps its own source's (getQueryIdAfterRun)
  onNewQueryId = (queryId) => queryId && !this.isShowingCombinedAnswer() && this.debouncedSetParamsForTile({ queryId })
  onColumnOrderChange = (columnOrder) => this.debouncedSetParamsForTile({ columnOrder })
  onFrozenColumnsChange = (frozenColumns) => this.debouncedSetParamsForTile({ frozenColumns })

  // Chart controls (including pivoted/raw data source) should apply immediately so the axis selectors
  // and chart data source update without waiting for the debounce timer.
  onChartControlsChange = (chartControls) => {
    this.props.setParamsForTile({ chartControls }, this.props.tile.i, [])
  }

  onTableParamsChange = (params, formattedParams) => {
    // A combined answer sorts and filters in the browser, and its columns are made there too. Saved on the tile, its
    // sorts and filters would be applied to the tile's own query when the dashboard service runs it, so they stay in
    // the browser.
    if (this.isShowingCombinedAnswer()) {
      return
    }
    if (!this.props.isEditing) {
      // Track whether view-mode header filters narrowed the rows below the tile's base filter (see componentDidUpdate).
      const viewModeFiltersDiffer = !_isEqual(formattedParams?.filters || [], this.props.tile?.tableFilters || [])
      if (viewModeFiltersDiffer !== this.state.viewModeFiltersDiffer) {
        this.setState({ viewModeFiltersDiffer })
      }
      return
    }
    this.debouncedSetParamsForTile({
      tableFilters: formattedParams.filters,
      orders: formattedParams.sorters,
    })
  }

  onColumnChange = (displayOverrides, columns, columnSelects, queryResponse, dataConfig, filters) => {
    if (!this.props.isEditing) return
    // Mark this query_id as self-reported so componentDidUpdate skips the remount bump (isSelfColumnChange)
    this._columnChangeQueryId = queryResponse?.data?.data?.query_id
    const columnVisibility = {}
    columns?.forEach((col) => {
      if (col.name && col.is_visible !== undefined) {
        columnVisibility[col.name] = col.is_visible
      }
    })
    if (isCombinedResponse(queryResponse)) {
      // Only how a combined answer's columns show is kept. Its query id is made up in the browser (the tile keeps its
      // own source's), and it has no added columns or filters for the dashboard service to apply.
      this.debouncedSetParamsForTile({ columns, queryResponse, dataConfig, columnVisibility })
      return
    }
    this.debouncedSetParamsForTile({
      columns,
      columnSelects,
      queryResponse,
      queryId: queryResponse?.data?.data?.query_id,
      dataConfig,
      displayOverrides,
      filters,
      columnVisibility,
    })
  }

  reportProblemCallback = () => {
    if (this.optionsToolbarRef?._isMounted) {
      this.optionsToolbarRef?.openReportProblemModal()
    }
  }

  // projectId can come from different sources (tile config, API response, select list) that don't agree on string vs number
  projectIdsEqual = (a, b) => {
    if (a == null || b == null) {
      return a == null && b == null
    }
    return `${a}` === `${b}`
  }

  findProjectInList = (projectId) => {
    return projectId == null
      ? undefined
      : this.props.projectSelectList?.find((p) => this.projectIdsEqual(p.projectId, projectId))
  }

  // Resolves projectId to the exact value/type used in projectSelectList, so Select's internal === match works
  resolveListProjectId = (projectId) => {
    const match = this.findProjectInList(projectId)
    return match ? match.projectId : projectId
  }

  // Project the tile's query was executed against: flat project_id/project_name on response.data.data (AQLP-585)
  getTileProject = (response) => {
    const data = response?.data?.data
    if (!data?.project_id && !data?.project_name) {
      return null
    }

    return {
      id: data.project_id,
      name: data.project_name,
    }
  }

  // Whether there's a project picker to show at all - hidden when the indicator is disabled or there's nothing to switch to.
  // A combined tile always has something: it can go back to one source.
  shouldShowProjectPicker = () => {
    return this.props.showProjectIndicator && (this.props.projectSelectList?.length > 1 || !!this.getCombineSpec())
  }

  renderProjectBadge = () => {
    // A combined tile names all its sources above its answer instead (renderCombineBar)
    if (!this.shouldShowProjectPicker() || this.getCombineSpec()) {
      return null
    }

    const projectFromList = this.findProjectInList(this.props.tile?.projectId)
    const project = projectFromList
      ? { id: projectFromList.projectId, name: projectFromList.displayName }
      : this.getTileProject(this.props.tile?.queryResponse)
    if (!project?.name) {
      return null
    }

    const currentProjectId = getAutoQLConfig(this.props.autoQLConfig).projectId
    if (this.projectIdsEqual(project.id, currentProjectId)) {
      return null
    }

    return (
      <span
        className='dashboard-tile-project-badge'
        data-tooltip-content={`Project: ${project.name}`}
        data-tooltip-id={this.props.tooltipID}
      >
        {project.name}
      </span>
    )
  }

  onProjectSelectChange = (projectId) => {
    this.props.setParamsForTile({ projectId }, this.props.tile.i, [])
  }

  getSelectedProjectName = () => {
    const match = this.findProjectInList(this.props.tile?.projectId)
    return match?.displayName || this.getTileProject(this.props.tile?.queryResponse)?.name
  }

  openProjectModal = () => {
    this.setState({
      isProjectModalOpen: true,
      pendingProjectId: this.resolveListProjectId(this.props.tile?.projectId),
    })
  }

  closeProjectModal = () => {
    this.setState({ isProjectModalOpen: false })
  }

  confirmProjectChange = () => {
    this.onProjectSelectChange(this.state.pendingProjectId)
    this.closeProjectModal()
  }

  // True when this tile's project differs from the dashboard's default project (edit mode indicator)
  hasNonDefaultProject = () => {
    const tileProjectId = this.props.tile?.projectId
    if (tileProjectId == null) {
      return false
    }
    const currentProjectId = getAutoQLConfig(this.props.autoQLConfig).projectId
    return !this.projectIdsEqual(tileProjectId, currentProjectId)
  }

  // What the project button says: with combined tiles on, it takes several sources
  getProjectButtonText = () => {
    const projectName = this.getSelectedProjectName()
    if (!this.props.enableCombinedTiles) {
      return {
        label: 'Change project',
        tooltip: projectName ? `Change project (current: ${projectName})` : 'Change project',
      }
    }
    const names = this.getCombineSpec()?.sources.map((source) => source.label) ?? [projectName].filter(Boolean)
    return { label: 'Data sources', tooltip: ['Data sources', names.join(' + ')].filter(Boolean).join(': ') }
  }

  // Opens a modal to change the tile's project; dot badge shows when it differs from the dashboard default.
  renderProjectButton = () => {
    if (!this.shouldShowProjectPicker()) {
      return null
    }

    const { label, tooltip } = this.getProjectButtonText()

    return (
      <button
        type='button'
        className='dashboard-tile-project-button'
        aria-label={label}
        data-tooltip-content={tooltip}
        data-tooltip-id={this.props.tooltipID}
        onClick={this.openProjectModal}
      >
        <Icon type='database' />
        {(this.hasNonDefaultProject() || !!this.getCombineSpec()) && (
          <span className='dashboard-tile-project-button-indicator' />
        )}
      </button>
    )
  }

  renderProjectModal = () => {
    if (!this.shouldShowProjectPicker()) {
      return null
    }

    if (this.props.enableCombinedTiles) {
      return (
        <TileSourcesModal
          isVisible={this.state.isProjectModalOpen}
          projectSelectList={this.props.projectSelectList}
          getTileSources={this.getTileSources}
          askSource={this.askSource}
          onApply={this.applySources}
          onClose={this.closeProjectModal}
        />
      )
    }

    return (
      <Modal
        isVisible={this.state.isProjectModalOpen}
        title='Change Project'
        subtitle='Choose which project this tile should query.'
        width='400px'
        confirmText='Change Project'
        confirmDisabled={
          this.state.pendingProjectId == null ||
          this.projectIdsEqual(this.state.pendingProjectId, this.props.tile?.projectId)
        }
        onClose={this.closeProjectModal}
        onConfirm={this.confirmProjectChange}
      >
        <Select
          fullWidth
          placeholder='Select a project'
          options={this.props.projectSelectList.map((project) => ({
            value: project.projectId,
            label: project.displayName,
          }))}
          value={this.state.pendingProjectId}
          onChange={(projectId) => this.setState({ pendingProjectId: projectId })}
          color='text'
        />
      </Modal>
    )
  }

  renderRTPopoverContent = (queryResponse) => {
    const response = queryResponse || this.props.tile?.queryResponse
    if (!response) return null

    const parsedInterpretation = response?.data?.data?.parsed_interpretation
    const interpretation = response?.data?.data?.interpretation

    const renderChunk = (chunk) => {
      switch (chunk?.c_type) {
        case 'VALIDATED_VALUE_LABEL':
        case 'VALIDATED_GROUP_BY':
        case 'VALIDATED_SEED':
        case 'DATE':
        case 'TEXT':
        case 'FILTER':
          return chunk.eng
        case 'SEED':
        case 'GROUP_BY':
        case 'PREFIX':
          return titlelizeString(chunk.eng)
        default:
          return chunk.eng
      }
    }

    const rtArray = parsedInterpretation ? constructRTArray(parsedInterpretation) : []

    return (
      <div className='react-autoql-reverse-translation-popover-content'>
        <div className='react-autoql-reverse-translation'>
          <div className='react-autoql-reverse-translation-header'>
            <Icon
              type='info'
              data-tooltip-content={
                'This statement reflects how your query was interpreted in order to return this data response.'
              }
              data-tooltip-id={this.props.tooltipID}
            />
            <strong> Interpreted as: </strong>
          </div>
          <div className='react-autoql-reverse-translation-content'>
            {parsedInterpretation && rtArray.length > 0 ? (
              <>
                {rtArray.map((chunk, i) => (
                  <div className='react-autoql-reverse-translation-chunk' key={i}>
                    {renderChunk(chunk)}
                  </div>
                ))}
              </>
            ) : (
              <div>{interpretation}</div>
            )}
          </div>
        </div>
      </div>
    )
  }

  renderHeader = () => {
    if (this.props.isEditing) {
      return (
        <div className='dashboard-tile-edit-wrapper'>
          <div
            className={`dashboard-tile-input-container
            ${this.state.isQueryInputFocused ? 'query-focused' : ''}
            ${this.state.isTitleInputFocused ? 'title-focused' : ''}`}
          >
            <div className='dashboard-tile-left-input-container'>
              <div className='query-input-icon-wrapper'>
                <Icon
                  className='query-input-icon'
                  type='react-autoql-bubbles-outlined'
                  tooltip='Query'
                  tooltipID={this.props.tooltipID}
                />
                {this.props.tile?.queryResponse &&
                  (this.props.tile.queryResponse?.data?.data?.parsed_interpretation ||
                    this.props.tile.queryResponse?.data?.data?.interpretation) && (
                    <Popover
                      isOpen={this.state.isRTHovered}
                      positions={['top', 'bottom']}
                      align='start'
                      padding={8}
                      onClickOutside={() => this.setState({ isRTHovered: false })}
                      content={this.renderRTPopoverContent()}
                    >
                      <div
                        className='query-input-interpretation-badge'
                        onMouseEnter={() => this.setState({ isRTHovered: true })}
                        onMouseLeave={() => this.setState({ isRTHovered: false })}
                      >
                        <Icon type='thinking-bubble' />
                      </div>
                    </Popover>
                  )}
              </div>
              {getAutoQLConfig(this.props.autoQLConfig).enableAutocomplete ? (
                <Autosuggest
                  onSuggestionsFetchRequested={this.onSuggestionsFetchRequested}
                  onSuggestionsClearRequested={this.onSuggestionsClearRequested}
                  getSuggestionValue={this.userSelectedSuggestionHandler}
                  suggestions={this.state.suggestions}
                  ref={(ref) => {
                    this.autoSuggest = ref
                  }}
                  renderSuggestion={(suggestion) => {
                    return <>{suggestion.name}</>
                  }}
                  inputProps={{
                    className: 'dashboard-tile-autocomplete-input',
                    placeholder: 'Type a query in your own words',
                    value: this.state.query,
                    onFocus: (e) => {
                      e.stopPropagation()
                      this.setState({ isQueryInputFocused: true })
                    },
                    onChange: this.onQueryInputChange,
                    onKeyDown: this.onQueryTextKeyDown,
                    onBlur: () => this.setState({ isQueryInputFocused: false }),
                  }}
                />
              ) : (
                <input
                  className='dashboard-tile-input query'
                  placeholder='Type a query in your own words'
                  value={this.state.query}
                  data-tooltip-content='Query'
                  data-tooltip-id={this.props.tooltipID}
                  data-place='bottom'
                  spellCheck={false}
                  onChange={this.onQueryInputChange}
                  onKeyDown={this.onQueryTextKeyDown}
                  onFocus={() => this.setState({ isQueryInputFocused: true })}
                  onBlur={() => this.setState({ isQueryInputFocused: false })}
                />
              )}
              {this.props.tile?.queryResponse && (
                <div
                  className='dashboard-tile-rt-container'
                  onMouseEnter={() => this.setState({ isRTHovered: true })}
                  onMouseLeave={() => this.setState({ isRTHovered: false })}
                >
                  <ReverseTranslation
                    authentication={this.getTileAuthentication()}
                    queryResponse={this.props.tile.queryResponse}
                    tooltipID={this.props.tooltipID}
                    enableEditReverseTranslation={this.props.autoQLConfig?.enableEditReverseTranslation}
                    compact={true}
                    isHovered={this.state.isRTHovered}
                  />
                </div>
              )}
              <button
                className='dashboard-tile-send-button'
                onClick={() => this.processTile()}
                disabled={!this.isQueryValid(this.state.query)}
                type='button'
              >
                <Icon type='send' />
              </button>
            </div>

            <div className='dashboard-tile-right-input-container'>
              <Icon className='title-input-icon' type='title' tooltip='Title' tooltipID={this.props.tooltipID} />
              <input
                className='dashboard-tile-input title'
                placeholder='Add descriptive title (optional)'
                value={this.state.title}
                onChange={(e) => this.debounceTitleInputChange(e.target.value)}
                onFocus={() => this.setState({ isTitleInputFocused: true })}
                onBlur={() => this.setState({ isTitleInputFocused: false })}
              />
            </div>

            {this.renderProjectButton()}
          </div>
          {this.renderProjectModal()}
        </div>
      )
    }

    const fullTitle = this.props.tile.title || this.props.tile.query || 'Untitled'
    return (
      <div className='dashboard-tile-title-container dashboard-tile-title-wrap'>
        <span
          ref={(r) => (this.dashboardTileTitleRef = r)}
          className='dashboard-tile-title'
          id={`dashboard-tile-title-${this.COMPONENT_KEY}`}
        >
          {fullTitle}
        </span>
        {this.renderProjectBadge()}
        <div className='dashboard-tile-title-divider'></div>
      </div>
    )
  }

  renderContentPlaceholder = ({ isExecuting, isExecuted } = {}) => {
    if (isExecuting) {
      // This should always take priority over the other conditions below
      return (
        <div className='loading-container-centered'>
          <LoadingDots />
        </div>
      )
    }

    if (!this.state.query?.trim()) {
      return (
        <div className='loading-container-centered'>
          <div className='dashboard-tile-placeholder-text'>
            {this.props.isEditing ? (
              <span>
                To get started, enter a query and click <Icon className='send-icon' type='send' />
              </span>
            ) : (
              <span>No query was supplied for this tile.</span>
            )}
          </div>
        </div>
      )
    }

    return (
      <div className='loading-container-centered'>
        <div className='dashboard-tile-placeholder-text'>
          {this.props.isEditing ? (
            <span>
              Hit <Icon className='edit-mode-placeholder-icon' type='send' /> to run this tile
            </span>
          ) : (
            <span>{this.props.notExecutedText}</span>
          )}
        </div>
      </div>
    )
  }

  onCSVDownloadStart = (params) =>
    this.props.onCSVDownloadStart({
      ...params,
      tileId: this.props.tile.i,
    })

  onCSVDownloadProgress = (params) =>
    this.props.onCSVDownloadProgress({
      ...params,
      tileId: this.props.tile.i,
    })

  onCSVDownloadFinish = (params) =>
    this.props.onCSVDownloadFinish({
      ...params,
      tileId: this.props.tile.i,
    })

  onPNGDownloadFinish = () => this.props.onPNGDownloadFinish({ tileId: this.props.tile.i })

  onDrilldownStart = (activeKey) =>
    this.props.onDrilldownStart({
      tileId: this.props.tile.i,
      activeKey,
      queryOutputRef: this.state.responseRef,
    })

  // What this tile shows now, captured for a report: the same capture "Add to Report…" makes of it
  // (QueryOutput.captureForReport). While the tile has no finished answer on screen (running, not run yet,
  // or its answer still mounting) it returns { ok: false, reason: 'loading' }.
  captureForReport = (options) => {
    const responseRef = this.topQueryOutputRef
    const isShown =
      !!this.props.tile?.queryResponse &&
      this.state.isTopExecuted &&
      !this.state.isTopExecuting &&
      !!responseRef?._isMounted &&
      typeof responseRef.captureForReport === 'function'

    if (!isShown) {
      return { ok: false, reason: this.props.tile?.query ? 'loading' : 'no-data' }
    }

    return responseRef.captureForReport(options)
  }

  // Custom toolbar options, told which tile they were chosen on: the payload OptionsToolbar hands their
  // callback gets this tile's `tileKey` and `dashboardId`, so a host can refer to the tile rather than copy
  // it. Cached so the toolbar gets the same array while nothing it depends on changes.
  getCustomToolbarOptions = () => {
    const options = this.props.customToolbarOptions
    if (!Array.isArray(options) || !options.length) {
      return options
    }
    const tileKey = this.props.tileKey ?? this.props.tile?.key ?? this.props.tile?.i
    const { dashboardId } = this.props
    const cached = this.customToolbarOptionsCache
    if (cached && cached.options === options && cached.tileKey === tileKey && cached.dashboardId === dashboardId) {
      return cached.wrapped
    }
    const wrapped = options.map((option) =>
      typeof option?.callback === 'function'
        ? { ...option, callback: (data, extra) => option.callback({ ...data, tileKey, dashboardId }, extra) }
        : option,
    )
    this.customToolbarOptionsCache = { options, tileKey, dashboardId, wrapped }
    return wrapped
  }

  renderToolbars = ({ queryOutputProps, vizToolbarProps, optionsToolbarProps }) => {
    const { hideOnError, ...toolbarProps } = optionsToolbarProps
    return (
      <div className='dashboard-tile-toolbars-container'>
        <div className='dashboard-tile-toolbars-left-container'>
          {this.props.isEditing && (
            <VizToolbar
              {...vizToolbarProps}
              shouldRender={!this.props.isDragging}
              tooltipID={this.props.tooltipID}
              compact={true}
            />
          )}
        </div>
        <div className='dashboard-tile-toolbars-right-container'>
          {!hideOnError && (
            <OptionsToolbar
              authentication={this.getTileAuthentication()}
              autoQLConfig={this.getTileAutoQLConfig()}
              onErrorCallback={this.props.onErrorCallback}
              onSuccessAlert={this.props.onSuccessCallback}
              onCSVDownloadStart={this.onCSVDownloadStart}
              onCSVDownloadProgress={this.onCSVDownloadProgress}
              onCSVDownloadFinish={this.onCSVDownloadFinish}
              onPNGDownloadFinish={this.onPNGDownloadFinish}
              shouldRender={!this.props.isDragging}
              tooltipID={this.props.tooltipID}
              popoverPositions={['top', 'left', 'bottom', 'right']}
              customOptions={this.getCustomToolbarOptions()}
              popoverAlign='end'
              enableMagicWand={this.props.enableMagicWand}
              showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
              enableBillingGate={this.props.enableBillingGate}
              onQuotaExceeded={this.props.onQuotaExceeded}
              isEditing={this.props.isEditing}
              source={this.getDashboardSource()}
              scope={this.props.scope}
              {...toolbarProps}
            />
          )}
        </div>
      </div>
    )
  }

  renderResponseContent = ({ queryOutputProps, isExecuting, isExecuted, renderPlaceholder }) => {
    if (renderPlaceholder) {
      return this.renderContentPlaceholder({
        isExecuting,
        isExecuted,
      })
    }

    return (
      <QueryOutput
        authentication={this.getTileAuthentication()}
        autoQLConfig={this.getTileAutoQLConfig()}
        dataFormatting={this.props.dataFormatting}
        valueActionCallbacks={this.props.valueActionCallbacks}
        renderTooltips={false}
        autoSelectQueryValidationSuggestion={false}
        autoChartAggregations={this.props.autoChartAggregations}
        isResizing={this.props.isDragging || this.state.isDraggingSplitter}
        renderSuggestionsAsDropdown={this.props.tile.h < 4}
        enableDynamicCharting={this.props.enableDynamicCharting}
        backgroundColor={document.documentElement.style.getPropertyValue('--react-autoql-background-color-secondary')}
        showQueryInterpretation={false}
        reverseTranslationPlacement='bottom'
        reverseTranslationCompact={false}
        tooltipID={this.props.tooltipID}
        chartTooltipID={this.props.chartTooltipID}
        shouldRender={!this.props.isDragging}
        allowColumnAddition={this.props.isEditing}
        enableTableContextMenu={this.props.isEditing}
        source={this.getDashboardSource()}
        scope='dashboards'
        autoHeight={false}
        height='100%'
        width='100%'
        onUpdateFilterResponse={this.onUpdateFilterResponse}
        localRTFilterResponse={this.state.localRTFilterResponse}
        enableCustomColumns={this.props.enableCustomColumns}
        preferRegularTableInitialDisplayType={this.props.preferRegularTableInitialDisplayType}
        useInfiniteScroll={this.props.useInfiniteScroll}
        enableCyclicalDates={this.props.enableCyclicalDates}
        {...queryOutputProps}
      />
    )
  }

  renderResponse = ({
    queryOutputProps = {},
    vizToolbarProps = {},
    optionsToolbarProps = {},
    isExecuting,
    isExecuted,
    renderPlaceholder,
  }) => {
    return (
      <div className='loading-container-centered' id={queryOutputProps.key}>
        {this.renderResponseContent({
          queryOutputProps,
          isExecuting,
          isExecuted,
          renderPlaceholder,
        })}
        {this.renderToolbars({
          queryOutputProps,
          vizToolbarProps,
          optionsToolbarProps,
        })}
      </div>
    )
  }

  renderTopResponse = () => {
    const isExecuting = this.state.isTopExecuting
    const isExecuted = this.state.isTopExecuted
    const isCombined = this.isShowingCombinedAnswer()
    // A combined answer saved with the tile, while combined tiles are off: the tile asks its own source instead
    // (runOwnQuery), and doesn't show the stacked rows as if they were one source's meanwhile
    const isUnshownCombinedAnswer = !isCombined && isCombinedResponse(this.props.tile?.queryResponse)

    const renderPlaceholder = !this.props.tile?.queryResponse || isExecuting || !isExecuted || isUnshownCombinedAnswer

    return this.renderResponse({
      renderPlaceholder,
      isExecuting,
      isExecuted,
      queryOutputProps: {
        ref: (ref) => {
          // For captureForReport: state.responseRef is only set on a render after mounting, and a tile whose
          // props don't change never gets one.
          this.topQueryOutputRef = ref
          if (ref && ref !== this.state.responseRef && this._isMounted) this.setState({ responseRef: ref })
        },
        optionsToolbarRef: this.optionsToolbarRef,
        vizToolbarRef: this.vizToolbarRef,
        key: `dashboard-tile-query-top-${this.FIRST_QUERY_RESPONSE_KEY}-${this.state.queryResponseVersion}`,
        // Display type, response, query id, table/agg/chart config, axis sorts, column order,
        // frozen columns, filters and page size, all from the tile's saved config.
        ...getTileQueryOutputProps(this.props.tile),
        onTableConfigChange: this.onDataConfigChange,
        onTableParamsChange: this.onTableParamsChange,
        onAggConfigChange: this.onAggConfigChange,
        onColumnChange: this.onColumnChange,
        onSuggestionClick: this.onSuggestionClick,
        onNoneOfTheseClick: this.onNoneOfTheseClick,
        onDrilldownStart: this.onDrilldownStart,
        onDrilldownEnd: this.props.onDrilldownEnd,
        onQueryValidationSelectOption: this.onQueryValidationSelectOption,
        reportProblemCallback: this.reportProblemCallback,
        queryRequestData: this.topRequestData,
        onDisplayTypeChange: this.onDisplayTypeChange,
        onPageSizeChange: this.onPageSizeChange,
        onBucketSizeChange: this.onBucketSizeChange,
        onNetworkColumnChange: this.onNetworkColumnChange,
        onLegendFilterChange: this.onLegendFilterChange,
        onAxisSortChange: this.onAxisSortChange,
        onColumnOrderChange: this.onColumnOrderChange,
        onFrozenColumnsChange: this.onFrozenColumnsChange,
        disableAggregationMenu: this.props.disableAggregationMenu,
        allowCustomColumnsOnDrilldown: this.props.allowCustomColumnsOnDrilldown,
        enableChartControls: true,
        onChartControlsChange: this.onChartControlsChange,
        isDashboardEditing: this.props.isEditing,
        skipInitialFilters: true,
        onNewQueryId: this.onNewQueryId,
        initialIsFiltering: this.wasFilteringBeforeRemount,
        ...(isCombined ? this.getCombinedQueryOutputProps() : {}),
      },
      vizToolbarProps: {
        ref: (r) => (this.vizToolbarRef = r),
        responseRef: this.state.responseRef,
        key: `dashboard-tile-viz-toolbar-${this.FIRST_QUERY_RESPONSE_KEY}${this.props.isEditing ? '-editing' : ''}`,
      },
      optionsToolbarProps: {
        ref: (r) => (this.optionsToolbarRef = r),
        responseRef: this.state.responseRef,
        key: `dashboard-tile-options-toolbar-${this.FIRST_QUERY_RESPONSE_KEY}${this.props.isEditing ? '-editing' : ''}`,
        initialIsFiltering: this.wasFilteringBeforeRemount,
        onRefreshClick: () => this.props.executeSingleTile(this.props.tile.i),
        onResetClick: () => this.props.resetTile?.(this.props.tile.i),
        showRefreshInEdit:
          this.props.isEditing &&
          this.props.tile?.displayType !== 'single-value' &&
          !this.hasError(this.props.tile?.queryResponse),
        showResetQueryOption:
          this.props.showResetQueryOption && !!this.props.tile?.query && !!this.props.tile?.queryResponse,
        hideReportProblem: this.hasError(this.props.tile?.queryResponse),
        hideOnError: this.shouldHideOptions(this.props.tile?.queryResponse),
      },
    })
  }

  // The sources a combined tile asks, and its three views of their stacked answers
  renderCombineBar = (spec) => {
    const sources = getCombinedInfo(this.props.tile?.queryResponse)?.sources
    const missing = new Set((sources ?? []).filter((source) => !source.ok).map((source) => `${source.projectId}`))
    // Pressed: the view shown, which isn't the one asked for when a total can't be shown
    const shownView = this.getShownCombineView(spec)
    const tooltip = spec.sources
      .map((source) => `${source.label}${missing.has(`${source.projectId}`) ? ' (not shown)' : ''}`)
      .join(' + ')

    return (
      <div className='dashboard-tile-combine-bar'>
        <span
          className='dashboard-tile-combine-badge'
          data-tooltip-content={`Combines ${tooltip}`}
          data-tooltip-id={this.props.tooltipID}
        >
          {spec.sources.map((source) => (
            <span
              key={`${source.projectId}`}
              className={`dashboard-tile-combine-source${missing.has(`${source.projectId}`) ? ' missing' : ''}`}
            >
              {source.label}
            </span>
          ))}
        </span>
        <div className='dashboard-tile-combine-views' role='group' aria-label='Combined view'>
          {COMBINE_VIEWS.map((view) => (
            <button
              key={view}
              type='button'
              className='dashboard-tile-combine-view'
              aria-pressed={shownView === view}
              onClick={() => this.onCombineViewChange(view)}
            >
              {COMBINE_VIEW_LABELS[view]}
            </button>
          ))}
        </div>
      </div>
    )
  }

  // What a combined answer leaves out, and why: a source that's missing, a total that can't be shown
  renderCombineNotes = () => {
    if (this.state.isTopExecuting) {
      return null
    }
    return <CombinedNotes notes={getCombinedInfo(this.props.tile?.queryResponse)?.notes} />
  }

  // A combined answer lives in the browser: its table sorts and filters there (not on the server, as an edited
  // tile's does), a click drills into the sources its row comes from, and nothing adds columns to it. The options
  // toolbar knows such an answer by itself (isCombinedResponse): its CSV comes from the rows on screen, and what needs
  // one query id (report a problem, data alerts, the summary) is left off.
  getCombinedQueryOutputProps = () => ({
    isDashboardEditing: false,
    allowColumnAddition: false,
    enableTableContextMenu: false,
    enableCustomColumns: false,
    drilldownFn: this.runCombinedDrilldown,
  })

  renderContent = () => {
    const spec = this.getCombineSpec()
    return (
      <div
        className={`dashboard-tile-response-wrapper
      ${this.props.isEditing ? ' editing' : ''}
      ${this.props.tile.h < 4 ? ' small' : ''}`}
      >
        <div className={`dashboard-tile-response-container${spec ? ' combined' : ''}`}>
          {spec && this.renderCombineBar(spec)}
          {this.renderTopResponse()}
          {spec && this.renderCombineNotes()}
        </div>
      </div>
    )
  }

  renderDragHandle = (props, placement) => {
    return <div {...props} className={`react-autoql-dashboard-tile-drag-handle ${placement}`} />
  }

  renderDragHandles = () => {
    const propsToPassToDragHandle = {
      onMouseDown: (e) => {
        e.stopPropagation()
        return this.props.onMouseDown(e)
      },
      onMouseUp: (e) => {
        e.stopPropagation()
        return this.props.onMouseUp(e)
      },
      onTouchStart: (e) => {
        e.stopPropagation()
        return this.props.onTouchStart(e)
      },
      onTouchEnd: (e) => {
        e.stopPropagation()
        return this.props.onTouchEnd(e)
      },
    }

    return (
      <>
        {this.renderDragHandle(propsToPassToDragHandle, 'top')}
        {this.renderDragHandle(propsToPassToDragHandle, 'bottom')}
        {this.renderDragHandle(propsToPassToDragHandle, 'left')}
        {this.renderDragHandle(propsToPassToDragHandle, 'right')}
      </>
    )
  }

  renderDeleteBtn = () => {
    return (
      <button
        className='dashboard-tile-delete-button'
        onClick={() => this.props.deleteTile(this.props.tile.i)}
        type='button'
        aria-label='Delete tile'
      >
        <Icon type='close' />
      </button>
    )
  }

  render = () => {
    const style = {}
    if (this.props.isDragging) {
      style.pointerEvents = 'none'
    }

    return (
      <ErrorBoundary>
        <div
          ref={(r) => (this.ref = r)}
          className={`${this.props.className}${this.shouldShowDirtyBadge() ? ' dirty' : ''}${
            this.props.isEditing && this.props.isFailed && !this.props.tile?.splitView ? ' failed' : ''
          }`}
          style={{ ...this.props.style }}
          data-grid={this.props.tile}
          data-test='react-autoql-dashboard-tile'
        >
          {this.props.children}
          <div
            id={`react-autoql-dashboard-tile-inner-div-${this.COMPONENT_KEY}`}
            ref={(r) => (this.tileInnerDiv = r)}
            className='react-autoql-dashboard-tile-inner-div'
            style={style}
          >
            <>
              {this.renderHeader()}
              {this.renderContent()}
            </>
          </div>
          {this.shouldShowDirtyBadge() && (
            <div
              className='react-autoql-dashboard-tile-dirty-badge'
              data-tooltip-content='Re-execute this query before saving the dashboard'
              data-tooltip-id={this.props.tooltipID}
            >
              !
            </div>
          )}
          {this.props.isEditing && this.props.isFailed && !this.props.tile?.splitView && (
            <div
              className='react-autoql-dashboard-tile-failed-badge'
              data-tooltip-content='This query has failed'
              data-tooltip-id={this.props.tooltipID}
            >
              !
            </div>
          )}
          {this.props.isEditing && this.renderDragHandles()}
          {this.props.isEditing && this.renderDeleteBtn()}
        </div>
      </ErrorBoundary>
    )
  }
}

// React-Grid-Layout needs the forwarded original ref
// we can forward our own ref down to DashboardTile as a prop
export default React.forwardRef(({ style, className, key, ...props }, ref) => (
  <div style={{ ...style }} className={className} ref={ref}>
    <DashboardTile
      {...props}
      rglRef={ref}
      ref={props.tileRef}
      className={`${props.innerDivClass} ${props.isEditing ? 'editing' : ''}`}
    />
  </div>
))
