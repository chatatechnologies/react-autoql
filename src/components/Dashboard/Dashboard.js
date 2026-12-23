import React from 'react'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import _isEqual from 'lodash.isequal'
import _cloneDeep from 'lodash.clonedeep'
import RGL, { WidthProvider } from 'react-grid-layout'
import pako from 'pako'

import {
  deepEqual,
  mergeSources,
  authenticationDefault,
  autoQLConfigDefault,
  dataFormattingDefault,
  getAutoQLConfig,
  isChartType,
  isTableType,
} from 'autoql-fe-utils'

import { Tooltip, ChartTooltip } from '../Tooltip'
import DrilldownModal from './DrilldownModal'
import { DashboardToolbar } from '../DashboardToolbar'
import { DashboardTile } from './DashboardTile'
import { ErrorBoundary } from '../../containers/ErrorHOC'

import { withTheme } from '../../theme'
import { authenticationType, autoQLConfigType, dataFormattingType, valueActionCallbacksType } from '../../props/types'
import { buildDashboardSource } from './dashboardSource'
import { getResetTile, getTileScopedAuthentication, getTileScopedAutoQLConfig } from './tileQueryConfig'
import { getCombinedDrilldownSource } from './combineTile'
import { isSm, subscribeToScreenSize } from '../../js/breakpoints'

import './Dashboard.scss'
import 'react-grid-layout/css/styles.css'
import 'react-splitter-layout/lib/index.css'

const ReactGridLayout = WidthProvider(RGL)

export const isResponseFailed = (response) => {
  if (!response) return false
  if (response?.data?.data?.items) return true
  const referenceId = String(response?.data?.reference_id || '')
  const refId = Number(referenceId.split('.')[2])
  return !(refId >= 200 && refId < 300)
}

export const isTileFailed = (tile) => {
  if (isResponseFailed(tile.queryResponse)) return true
  if (tile.secondQuery && isResponseFailed(tile.secondQueryResponse)) return true
  return false
}

export const isTileDirty = (tile, savedTile, baseline = {}) => {
  if (!savedTile) return false
  if (
    tile.queryResponse?.data?.data?.replacements ||
    tile.queryResponse?.data?.data?.items ||
    tile.secondQueryResponse?.data?.data?.replacements ||
    tile.secondQueryResponse?.data?.data?.items
  )
    return true
  return savedTile.query ? tile.query !== savedTile.query && tile.queryId === baseline.queryId : false
}

// How long the chart of a new tile may still be setting itself up once its first answer is on screen
const TILE_SETUP_MS = 1000

// What running a tile's question sets on the tile, with the chart that draws the answer
const RUN_FIELDS = new Set([
  'queryResponse',
  'queryId',
  'skipQueryValidation',
  'queryValidationSelections',
  'defaultSelectedSuggestion',
  'networkColumnConfig',
  'aggConfig',
  'dataConfig',
  'displayType',
])

// Whether a change to a tile comes from running its question, not from the user
const isFromRun = (params, tile) =>
  Object.keys(params).every((field) => {
    // The answer is drawn already, so another chart type is the user's pick
    if (field === 'displayType' && (isChartType(tile.displayType) || isTableType(tile.displayType))) {
      return params.displayType === tile.displayType
    }
    return RUN_FIELDS.has(field) || _isEqual(params[field], tile[field])
  })

// Whether a tile has an answer, not an error or a question back to the user (suggestions, words to confirm)
const hasAnswer = (tile) => !!tile.queryResponse && !isTileFailed(tile) && !tile.queryResponse.data?.data?.replacements

const findTile = (tiles, id) => tiles?.find((tile) => tile.i === id)

class DashboardWithoutTheme extends React.Component {
  constructor(props) {
    super(props)

    this.COMPONENT_KEY = uuid()
    this.SOURCE = mergeSources(props.source, 'dashboards')
    this.TOOLTIP_ID = `react-autoql-dashboard-toolbar-btn-tooltip-${this.COMPONENT_KEY}`
    this.CHART_TOOLTIP_ID = `react-autoql-dashboard-chart-tooltip-${this.COMPONENT_KEY}`
    this.tileRefs = {}
    this.debounceTime = 50
    this.onChangeTiles = null
    this.callbackSubsciptions = []
    this.userCallbackSubscriptions = []
    this.tileLog = [this.cloneTilesForLog(props.tiles)]
    this.currentLogIndex = 0
    this.tileSetups = new Map()
    this.isResettingTile = false
    this.resettingTileId = null
    this.pendingResetTiles = null
    this.isDiscardingResetChanges = false
    this.discardResetTileId = null
    this.baselineQueryIds = new Map()
    this.isDragging = false

    if (props.enableAjaxTableData !== undefined) {
      console.warn(
        'enableAjaxtableData is deprecated - the provided prop will be ignored and the default value of "true" will be used instead.',
      )
    }

    // initialSlicers comes from API and is in format: [{ type: "VL", data: {...} }]
    const getSlicersArray = () => {
      if (Array.isArray(props.initialSlicers)) {
        return props.initialSlicers
      }
      return []
    }

    this.state = {
      isDragging: false,
      isReportProblemOpen: false,
      isResizingDrilldown: false,
      uneditedDashboardTiles: null,
      dashboardSlicers: getSlicersArray(),
      executingTileKeys: new Set(),
      isSmallScreen: isSm(),
    }
  }

  static propTypes = {
    // Global
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,

    tiles: PropTypes.arrayOf(PropTypes.shape({})),
    executeOnMount: PropTypes.bool,
    dataPageSize: PropTypes.number,
    executeOnStopEditing: PropTypes.bool,
    disableAggregationMenu: PropTypes.bool,
    allowCustomColumnsOnDrilldown: PropTypes.bool,
    isEditing: PropTypes.bool,
    isEditable: PropTypes.bool,
    notExecutedText: PropTypes.oneOfType([PropTypes.string, PropTypes.element]),
    onChange: PropTypes.func,
    enableDynamicCharting: PropTypes.bool,
    onErrorCallback: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    onSuccessCallback: PropTypes.func,
    autoChartAggregations: PropTypes.bool,
    onCSVDownloadStart: PropTypes.func,
    onCSVDownloadProgress: PropTypes.func,
    onCSVDownloadFinish: PropTypes.func,
    onPNGDownloadFinish: PropTypes.func,
    cancelQueriesOnUnmount: PropTypes.bool,
    startEditingCallback: PropTypes.func,
    stopEditingCallback: PropTypes.func,
    onSaveCallback: PropTypes.func,
    onDeleteCallback: PropTypes.func,
    showToolbar: PropTypes.bool,
    refreshInterval: PropTypes.number,
    dashboardId: PropTypes.string,
    enableAutoRefresh: PropTypes.bool,
    slicerSuggestion: PropTypes.string,
    initialSlicers: PropTypes.arrayOf(
      PropTypes.shape({
        type: PropTypes.string,
        data: PropTypes.shape({}),
      }),
    ),
    enableSlicers: PropTypes.bool,
    enableCyclicalDates: PropTypes.bool,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    enableResetQuery: PropTypes.bool,
    // List of projects tiles can be assigned to (multi-project dashboards). When omitted, no per-tile project picker is shown.
    projectSelectList: PropTypes.arrayOf(
      PropTypes.shape({
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
        displayName: PropTypes.string.isRequired,
      }),
    ),
    // Resolves an authentication object scoped to a given projectId (multi-project dashboards). See DashboardTile for details.
    getAuthenticationForProject: PropTypes.func,
    // Called with a tile's projectId when a query gets a real 401, so the host can force a fresh token exchange
    onTileAuthExpired: PropTypes.func,
    // Whether to surface the project picker (edit-mode button + modal) for multi-project dashboards
    showProjectIndicator: PropTypes.bool,
    // Whether this dashboard is project-based (PROJECT type), as opposed to a CUSTOM dashboard
    isProjectDashboard: PropTypes.bool,
    // Whether a tile with a `combine` spec asks its question on each data source (project) the spec lists and combines
    // the answers: a total, a split by source, or the sources side by side (Dashboard/combineTile.js). Each source other
    // than the tile's own is asked with its token from getAuthenticationForProject. Off (the default), such a tile asks
    // only its own source, as a tile without a spec does, and keeps its spec.
    enableCombinedTiles: PropTypes.bool,
    // Text for the Options menu's delete item and its confirmation, for a host whose word for removing this dashboard
    // isn't "delete" (e.g. "Stop sharing" a shared copy). Fields left out keep the toolbar's default text.
    deleteDashboardText: PropTypes.shape({
      menuItem: PropTypes.string,
      title: PropTypes.string,
      body: PropTypes.string,
      confirmButton: PropTypes.string,
    }),
  }

  static defaultProps = {
    // Global
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,

    tiles: [],
    executeOnMount: false,
    dataPageSize: undefined,
    executeOnStopEditing: false,
    isEditing: false,
    isEditable: true,
    notExecutedText: undefined,
    enableDynamicCharting: true,
    autoChartAggregations: true,
    cancelQueriesOnUnmount: false,
    showToolbar: false,
    refreshInterval: 60,
    enableCyclicalDates: false,
    onErrorCallback: () => {},
    valueActionCallbacks: undefined,
    onSuccessCallback: () => {},
    onChange: () => {},
    onCSVDownloadStart: () => {},
    onCSVDownloadProgress: () => {},
    onCSVDownloadFinish: () => {},
    startEditingCallback: () => {},
    stopEditingCallback: () => {},
    onSaveClick: () => {},
    onDeleteCallback: () => {},
    deleteDashboardText: undefined,
    dashboardId: undefined,
    enableAutoRefresh: false,
    slicerSuggestion: undefined,
    enableSlicers: false,
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    enableResetQuery: false,
    projectSelectList: undefined,
    getAuthenticationForProject: undefined,
    onTileAuthExpired: undefined,
    showProjectIndicator: true,
    enableCombinedTiles: false,
  }

  static getDerivedStateFromProps(nextProps, prevState) {
    if (!prevState.wasEditing && nextProps.isEditing) {
      return {
        wasEditing: true,
        uneditedDashboardTiles: _cloneDeep(nextProps.tiles),
      }
    }
    if (prevState.wasEditing && !nextProps.isEditing) {
      return { wasEditing: false }
    }
    return null
  }

  componentDidMount = () => {
    this._isMounted = true
    if (this.props.executeOnMount) {
      this.executeDashboard()
    }
    window.addEventListener('resize', this.onWindowResize)
    window.addEventListener('reactAutoQLDiscardDashboard', this.handleDiscardEvent)

    // Not onWindowResize: that returns early on the first event of a burst
    // (currentWindowWidth is seeded from the already-resized innerWidth), so a
    // single event - a phone rotating, a window being maximized - never reached
    // the breakpoint check. matchMedia fires on the crossing itself instead.
    this.unsubscribeFromScreenSize = subscribeToScreenSize('sm', (isSmallScreen) => {
      if (this._isMounted && isSmallScreen !== this.state.isSmallScreen) {
        this.setState({ isSmallScreen })
      }
    })
  }

  getSlicersArrayFromProps = (props) => {
    if (Array.isArray(props.initialSlicers)) {
      return props.initialSlicers
    }
    return []
  }

  shouldComponentUpdate = (nextProps, nextState) => {
    return (
      // A new getAuthenticationForProject or onTileAuthExpired from the host (multi-project dashboards), such as one
      // holding a token that has just arrived, must reach the tiles: compared by identity, because deepEqual compares
      // functions by their source text, so to it the new one would look the same as the old. Tiles whose token hasn't
      // changed don't draw again (DashboardTile's shouldComponentUpdate).
      nextProps.getAuthenticationForProject !== this.props.getAuthenticationForProject ||
      nextProps.onTileAuthExpired !== this.props.onTileAuthExpired ||
      !deepEqual(this.props, nextProps) ||
      !deepEqual(this.state, nextState)
    )
  }

  componentDidUpdate = (prevProps, prevState) => {
    // Dashboard identity changed - clear previous dashboard's tile state so it can't leak into this one.
    if (this.props.dashboardId !== prevProps.dashboardId) {
      clearTimeout(this.onChangeTimer)
      this.onChangeTiles = null
      this.tileLog = [this.cloneTilesForLog(this.props.tiles)]
      this.currentLogIndex = 0
      this.baselineQueryIds = new Map((this.props.tiles || []).map((t) => [t.key, { queryId: t.queryId }]))
      this.isResettingTile = false
      this.resettingTileId = null
      this.pendingResetTiles = null
      this.isDiscardingResetChanges = false
      this.discardResetTileId = null
      if (this.state.uneditedDashboardTiles) {
        this.setState({ uneditedDashboardTiles: null })
      }
    }

    // Update slicers if initialSlicers prop changes, but preserve state slicers when entering edit mode
    const currentSlicers = this.getSlicersArrayFromProps(this.props)
    const prevSlicers = this.getSlicersArrayFromProps(prevProps)
    const isEnteringEditMode = !prevProps.isEditing && this.props.isEditing

    // Only update from props if:
    // 1. initialSlicers prop actually changed
    // 2. We're not entering edit mode (preserve user's slicer selections)
    // 3. State slicers are empty (don't override user changes)
    // Never update from props when entering edit mode to preserve any slicers user added
    if (!deepEqual(currentSlicers, prevSlicers) && !isEnteringEditMode && this.state.dashboardSlicers.length === 0) {
      this.setState({ dashboardSlicers: currentSlicers })
    }

    if (prevProps.isEditing && !this.props.isEditing && this.props.executeOnStopEditing) {
      this.executeDashboard()
    }

    if (!prevProps.isEditing && this.props.isEditing) {
      this.refreshTileLayouts()
      this.setState({ uneditedDashboardTiles: _cloneDeep(this.props.tiles) })
      this.baselineQueryIds = new Map(
        (this.props.tiles || []).map((t) => [t.key, { queryId: t.queryId }]),
      )
    }

    // Re-execute dashboard when slicers change (force execution to rerun all tiles)
    if (!deepEqual(prevState.dashboardSlicers, this.state.dashboardSlicers)) {
      this.props.enableAutoRefresh ? this.executeCachedDashboard() : this.executeDashboard(true)
      // Notify parent of slicer changes via onChange callback
      const tiles = this.getMostRecentTiles()
      this.debouncedOnChange(tiles, true, [])
    }

    if (this.props.isEditing !== prevProps.isEditing) {
      this.resetTileStateLog()
      // Brief isDragging toggle triggers resize in children; timeout avoids synchronous double-setState race
      this.setIsDragging(true)
      clearTimeout(this.stopDraggingTimeout)
      this.stopDraggingTimeout = setTimeout(() => {
        this.setIsDragging(false)
      }, 50)
    }

    // Prune stale tileRefs when tile keys change to prevent unbounded growth
    if (this.props.tiles !== prevProps.tiles) {
      const currentKeys = new Set((this.props.tiles || []).map((t) => t.key))
      Object.keys(this.tileRefs).forEach((key) => {
        if (!currentKeys.has(key)) {
          delete this.tileRefs[key]
        }
      })
    }
  }

  handleSlicerChange = (slicer) => {
    // Add new slicer to array
    if (slicer) {
      // Check if slicer already exists (by key or canonical_key)
      const slicerKey = slicer.key || slicer.canonical_key
      const exists = this.state.dashboardSlicers.some(
        (s) => (s.data?.key || s.data?.canonical_key) === slicerKey && (s.data?.value || '') === (slicer.value || ''),
      )

      if (!exists) {
        const newSlicer = {
          type: 'VL',
          data: slicer,
        }
        this.setState({
          dashboardSlicers: [...this.state.dashboardSlicers, newSlicer],
        })
      }
    }
  }

  handleRemoveSlicer = (slicerToRemove) => {
    // Remove slicer from array
    const slicerKey = slicerToRemove.key || slicerToRemove.canonical_key
    const slicerValue = slicerToRemove.value || ''

    this.setState({
      dashboardSlicers: this.state.dashboardSlicers.filter(
        (s) => !((s.data?.key || s.data?.canonical_key) === slicerKey && (s.data?.value || '') === slicerValue),
      ),
    })
  }

  componentWillUnmount = () => {
    try {
      this._isMounted = false
      window.removeEventListener('resize', this.onWindowResize)
      window.removeEventListener('reactAutoQLDiscardDashboard', this.handleDiscardEvent)
      this.unsubscribeFromScreenSize?.()
      clearTimeout(this.scrollToNewTileTimeout)
      clearTimeout(this.stopDraggingTimeout)
      clearTimeout(this.animationTimeout)
      clearTimeout(this.resetGuardTimer)
      clearTimeout(this.onChangeTimer)
      clearTimeout(this.callbackSubsciptionTimer)
      clearTimeout(this.windowResizeTimer)
      clearTimeout(this.discardResetChangesTimer)
      this.tileSetups.forEach((timer) => clearTimeout(timer))
      this.callbackSubsciptions = []
      this.userCallbackSubscriptions = []
      this.tileLog = []
      this.pendingResetTiles = null
      this.pendingResetUndoTiles = null
      this.pendingResetHistory = null
      this.isDiscardingResetChanges = false
      this.discardResetTileId = null
    } catch (error) {
      console.error(error)
    }
  }

  handleDiscardEvent = () => this.discardChanges()

  discardChanges = () => {
    try {
      const unedited = this.state.uneditedDashboardTiles || this.tileLog?.[0] || this.getMostRecentTiles()
      if (!unedited) return
      this.tileLog = [this.cloneTilesForLog(unedited)]
      this.currentLogIndex = 0
      this.debouncedOnChange(_cloneDeep(unedited), false)
      this.props.stopEditingCallback?.()
    } catch (error) {
      console.error('Error discarding dashboard changes:', error)
    }
  }

  resetTileStateLog = () => {
    this.tileLog = [_cloneDeep(this.getMostRecentTiles())]
    this.currentLogIndex = 0
  }

  getMostRecentTiles = () => {
    if (this.onChangeTiles) {
      return this.onChangeTiles
    }
    // During reset, overlay just the cleared tile onto props.tiles so concurrent saves from
    // other tiles don't inadvertently read the reset tile's stale queryResponse as their base.
    if (this.isResettingTile && this.pendingResetTiles && this.resettingTileId) {
      const base = this.props.tiles
      if (!base) return this.pendingResetTiles
      const resetEntry = this.pendingResetTiles.find((t) => t.i === this.resettingTileId)
      if (!resetEntry) return base
      return base.map((tile) => (tile.i === this.resettingTileId ? resetEntry : tile))
    }
    return this.props.tiles
  }

  getDirtyTileKeys = () => {
    if (!this.props.isEditing || !this.state.uneditedDashboardTiles) return new Set()
    const savedByKey = new Map(this.state.uneditedDashboardTiles.map((t) => [t.key, t]))
    const current = this.getMostRecentTiles()
    return new Set(
      (current || [])
        .filter((tile) => isTileDirty(tile, savedByKey.get(tile.key), this.baselineQueryIds.get(tile.key)))
        .map((tile) => tile.key),
    )
  }

  getFailedTiles = () => {
    const tiles = this.getMostRecentTiles() || []
    return new Set(tiles.filter(isTileFailed).map((tile) => tile.key))
  }

  subscribeToCallback = (callbackArray) => {
    this.callbackSubsciptions = [...this.callbackSubsciptions, ...callbackArray]
  }

  debouncedOnChange = (tiles, saveInLog = true, callbackArray = []) => {
    this.onChangeTiles = _cloneDeep(tiles)
    const debouncedPromise = new Promise((resolve, reject) => {
      try {
        this.subscribeToCallback([resolve])
        if (callbackArray?.length) {
          // Separate from callbackSubsciptions so flushOnChange (undo/redo) can resolve promises without firing user callbacks with stale state.
          this.userCallbackSubscriptions = [...this.userCallbackSubscriptions, ...callbackArray]
        }

        if (saveInLog) {
          this.addTileStateToLog(this.onChangeTiles)
        }

        if (this.onChangeTimer) {
          clearTimeout(this.onChangeTimer)
        }

        this.onChangeTimer = setTimeout(() => {
          if (this.onChangeTiles) {
            const slicers =
              this.props.enableSlicers && Array.isArray(this.state.dashboardSlicers) ? this.state.dashboardSlicers : []

            this.props.onChange(this.onChangeTiles, slicers)
            this.onChangeTiles = null
            const allCallbacks = [...this.callbackSubsciptions, ...this.userCallbackSubscriptions]
            this.callbackSubsciptions = []
            this.userCallbackSubscriptions = []
            if (allCallbacks.length) {
              allCallbacks.forEach((callback, i) => {
                this.callbackSubsciptionTimer = setTimeout(() => {
                  callback()
                }, (i + 1) * 50)
              })
              return
            }
            return resolve()
          }
          return resolve()
        }, this.debounceTime)
      } catch (error) {
        console.error(error)
        this.callbackSubsciptions = []
        this.userCallbackSubscriptions = []
        return reject()
      }
    })

    return debouncedPromise
  }

  onWindowResize = (e) => {
    if (!this.currentWindowWidth) {
      this.currentWindowWidth = window.innerWidth
    }

    const hasWidthChanged = e.target.innerWidth !== this.currentWindowWidth
    if (!hasWidthChanged) {
      return
    }

    if (this._isMounted) {
      if (!this.state.isWindowResizing) {
        this.currentWindowWidth = window.innerWidth
        this.setState({ isWindowResizing: true })
      }

      // Only re-render if width changed
      if (hasWidthChanged) {
        this.windowResizeTimer = setTimeout(() => {
          if (hasWidthChanged && this._isMounted) {
            this.currentWindowWidth = undefined
            this.setState({ isWindowResizing: false })
          }
        }, 500)
      }
    }
  }

  refreshTileLayouts = () => {
    try {
      for (var dashboardTile in this.tileRefs) {
        if (this.tileRefs[dashboardTile]) {
          this.tileRefs[dashboardTile].refreshLayout()
        }
      }
    } catch (error) {
      console.error(error)
    }
  }

  executeDashboard = (forceExecution = false) => {
    try {
      const promises = []
      const tiles = this.getMostRecentTiles()

      for (var dashboardTile in this.tileRefs) {
        if (this.tileRefs[dashboardTile]) {
          // Find the corresponding tile to check if it already has data
          const tile = tiles.find((t) => t.key === dashboardTile || t.i === dashboardTile)

          // Skip tile being reset — resetTile calls processTile directly.
          if (
            this.isResettingTile &&
            this.resettingTileId &&
            (tile?.i === this.resettingTileId || tile?.key === this.resettingTileId)
          ) {
            continue
          }

          // Edit mode: re-execute filtered tiles so SQL reflects current filters and queryId is captured.
          const needsFilterExecution = this.props.isEditing && tile?.tableFilters?.length > 0
          if (forceExecution || needsFilterExecution || !tile?.queryResponse) {
            promises.push(this.tileRefs[dashboardTile].processTile())
          }
        }
      }

      if (promises.length === 0) {
        return Promise.resolve()
      }

      return Promise.all(promises).catch(() => {
        return Promise.reject(new Error('There was an error processing this dashboard. Please try again.'))
      })
    } catch (error) {
      console.error(error)
      return undefined
    }
  }

  executeCachedDashboard = () => {
    try {
      const promises = []
      for (var dashboardTile in this.tileRefs) {
        if (this.tileRefs[dashboardTile]) {
          promises.push(this.tileRefs[dashboardTile].processTile({ isCachedRefresh: true }))
        }
      }

      return Promise.all(promises).catch(() => {
        return Promise.reject(new Error('There was an error processing this dashboard. Please try again.'))
      })
    } catch (error) {
      console.error(error)
      return undefined
    }
  }

  executeSingleTile = (tileId) => {
    const directRef = this.tileRefs?.[tileId] || this.tileRefs?.[String(tileId)]
    if (directRef?.processTile) {
      return this.props.enableAutoRefresh ? directRef.processTile({ isCachedRefresh: true }) : directRef.processTile()
    }

    const tiles = this.getMostRecentTiles() || []
    const tile = tiles.find(
      (t) =>
        t?.i === tileId || t?.key === tileId || String(t?.i) === String(tileId) || String(t?.key) === String(tileId),
    )

    const fallbackRef = this.tileRefs?.[tile?.key] || this.tileRefs?.[tile?.i]
    if (fallbackRef?.processTile) {
      return this.props.enableAutoRefresh
        ? fallbackRef.processTile({ isCachedRefresh: true })
        : fallbackRef.processTile()
    }

    return Promise.resolve()
  }

  // What the chosen tiles show now, captured for a report the way "Add to Report…" captures a tile
  // (DashboardTile.captureForReport): a table's rows in the shown sort and filter order, its visible
  // columns, a chart's settings. Without tileKeys, every tile in reading order (top to bottom, then left
  // to right). One entry per key: { tileKey, dashboardId, title, query, displayType, result }, where
  // result is { ok: true, capture } or { ok: false, reason } ('loading' while a tile has no finished answer
  // on screen, 'not-found' for a key this dashboard has no tile for).
  captureTilesForReport = ({ tileKeys, maxTableRows, maxChartRows } = {}) => {
    const tiles = this.getMostRecentTiles() || []
    const keyOf = (tile) => tile?.key ?? tile?.i
    const keys = Array.isArray(tileKeys)
      ? tileKeys
      : [...tiles].sort((a, b) => (a?.y ?? 0) - (b?.y ?? 0) || (a?.x ?? 0) - (b?.x ?? 0)).map(keyOf)

    return keys.map((tileKey) => {
      const tile = tiles.find((t) => String(t?.key) === String(tileKey) || String(t?.i) === String(tileKey))
      const tileRef = tile && (this.tileRefs?.[tile.key] || this.tileRefs?.[tile.i])

      let result
      if (!tile) {
        result = { ok: false, reason: 'not-found' }
      } else if (typeof tileRef?.captureForReport !== 'function') {
        result = { ok: false, reason: 'loading' }
      } else {
        result = tileRef.captureForReport({ maxTableRows, maxChartRows })
      }

      return {
        tileKey: tile ? keyOf(tile) : tileKey,
        dashboardId: this.props.dashboardId,
        title: tile?.title || tile?.query || '',
        query: tile?.query ?? '',
        displayType: tile?.displayType,
        result,
      }
    })
  }

  unExecuteDashboard = () => {
    try {
      for (var dashboardTile in this.tileRefs) {
        if (this.tileRefs[dashboardTile]) {
          this.tileRefs[dashboardTile].clearQueryResponses()
        }
      }
    } catch (error) {
      console.error(error)
    }
  }

  getChangeDetection = (oldTiles, newTiles, ignoreInputs) => {
    return !_isEqual(
      this.getChangeDetectionTileStructure(oldTiles, ignoreInputs),
      this.getChangeDetectionTileStructure(newTiles, ignoreInputs),
    )
  }

  getChangeDetectionTileStructure = (tiles, ignoreInputs) => {
    try {
      if (tiles?.length) {
        const newTiles = tiles.map((tile) => {
          if (!tile) {
            return
          }

          return {
            query: !ignoreInputs && tile.query,
            title: !ignoreInputs && tile.title,
            i: tile.i,
            w: tile.w,
            h: tile.h,
            x: tile.x,
            y: tile.y,
          }
        })

        return newTiles
      }
    } catch (error) {
      console.error(error)
    }

    return tiles
  }

  scrollToNewTile = (key) => {
    this.scrollToNewTileTimeout = setTimeout(() => {
      try {
        const newTileRef = this.tileRefs?.[key]?.ref
        if (newTileRef) {
          const dashboardBbox = this.ref?.parentElement?.getBoundingClientRect()
          const dashboardTop = dashboardBbox.y
          const dashboardBottom = dashboardTop + dashboardBbox.height
          const tileBbox = newTileRef?.getBoundingClientRect()
          const tileTop = tileBbox.y
          const tileBottom = tileTop + tileBbox.height

          if (tileBottom > dashboardBottom) {
            newTileRef.scrollIntoView(false)
          } else if (tileTop < dashboardTop) {
            newTileRef.scrollIntoView(true)
          }
        }
      } catch (error) {}
    }, 200)
  }

  refreshLayout = () => {
    // Must dispatch a resize event for react-grid-layout to update
    window.dispatchEvent(new Event('resize'))

    // Must toggle resizing on then off for charts to detect the change and resize
    this.setState({ isWindowResizing: true }, () => {
      this.setState({
        isWindowResizing: false,
      })
    })
  }

  onMoveStart = (layout, oldItem, newItem, placeholder, e, element) => {
    this.setIsDragging(true)
    return
  }

  onDrag = (layout, oldItem, newItem, placeholder, e, element) => {
    e.stopPropagation()
  }

  setIsDragging = (isDragging) => {
    if (this._isMounted && this.isDragging !== isDragging) {
      this.isDragging = isDragging
      this.setState({ isDragging })
    }
    return
  }

  // Shallow-clone tiles for undo history; deep-clone only fe_req to preserve custom column defs without copying full response payloads.
  cloneTilesForLog = (tiles) =>
    tiles?.map(({ queryResponse, ...rest }) => {
      const safeQueryResponse = queryResponse
        ? (() => {
            try {
              const qr = { ...queryResponse }
              if (qr.data && qr.data.data) {
                qr.data = { ...qr.data }
                qr.data.data = { ...qr.data.data }
                // Deep-clone fe_req if present (custom columns live here)
                if (qr.data.data.fe_req) {
                  qr.data.data.fe_req = _cloneDeep(qr.data.data.fe_req)
                }
              }
              return qr
            } catch (e) {
              return queryResponse
            }
          })()
        : queryResponse

      return {
        ..._cloneDeep(rest),
        queryResponse: safeQueryResponse,
      }
    })

  stripRuntimeFields = (tiles) => tiles?.map(({ queryResponse, ...rest }) => rest)

  addTileStateToLog = (tiles) => {
    if (!this.props.isEditing || !tiles) {
      return
    }

    if (this.isResettingTile) {
      this.tileLog[0] = this.cloneTilesForLog(tiles)
      clearTimeout(this.resetGuardTimer)
      const resetTile = tiles?.find((t) => t.i === this.resettingTileId)
      const isFullyDone =
        resetTile?.queryResponse != null
      if (isFullyDone) {
        this.isResettingTile = false
        this.resettingTileId = null
        this.pendingResetTiles = null
      }
      return
    }

    const current = this.tileLog[this.currentLogIndex]

    if (current) {
      const stripped = this.stripRuntimeFields(tiles)
      const strippedCurrent = this.stripRuntimeFields(current)
      if (_isEqual(stripped, strippedCurrent)) {
        return
      }
    }

    // If user made a new edit after undoing, discard the "future" branch.
    if (this.currentLogIndex > 0) {
      this.tileLog = this.tileLog.slice(this.currentLogIndex)
    }

    this.startTileSetups(tiles, current)
    this.tileLog.unshift(this.cloneTilesForLog(tiles))
    this.currentLogIndex = 0

    // Cap history to prevent memory leaks from large queryResponse objects.
    if (this.tileLog.length > 20) {
      this.tileLog.length = 20
    }
  }

  // A tile that was just put on the dashboard sets itself up: it waits for its first answer, and then its chart picks
  // its type and columns. None of that is an undo step of its own (see addSetupToLog).
  startTileSetups = (tiles, tilesBefore) => {
    tiles.filter((tile) => !findTile(tilesBefore, tile.i)).forEach((tile) => this.startTileSetup(tile))
  }

  // tileSetups has the timer that ends a tile's setup, or null while the tile waits for its first answer. A timer, not
  // a time: the chart's own timers still come before it in a background tab, or when drawing takes long.
  startTileSetup = (tile) => {
    clearTimeout(this.tileSetups.get(tile.i))
    const endSetup = () => this.tileSetups.delete(tile.i)
    this.tileSetups.set(tile.i, hasAnswer(tile) ? setTimeout(endSetup, TILE_SETUP_MS) : null)
  }

  // Whether the current undo step is the one that added the tile, and the tile has no answer yet. Until it has one, what
  // the user does to it is part of adding it.
  isBeingAdded = (tile) => {
    const previousStep = this.tileLog[this.currentLogIndex + 1]
    return !!previousStep && !findTile(previousStep, tile.i) && !hasAnswer(tile)
  }

  // Puts a change to a tile that's still setting itself up into the undo steps the tile is in. Returns false for a
  // change that is a step of its own.
  addSetupToLog = (tiles, params, tileBefore) => {
    if (!this.props.isEditing || this.isResettingTile || !tileBefore || !this.tileSetups.has(tileBefore.i)) {
      return false
    }

    if (!isFromRun(params, tileBefore)) {
      if (!this.isBeingAdded(tileBefore)) {
        return false
      }
      // As with any edit made after undoing, discard the "future" branch.
      this.tileLog = this.tileLog.slice(this.currentLogIndex)
      this.currentLogIndex = 0
    }

    // The steps from before and after the current one get the change where the tile is as it was: the user may have
    // changed something else, or gone back, while the tile waited for its answer.
    const current = this.cloneTilesForLog(tiles)
    const tile = findTile(current, tileBefore.i)
    const fields = Object.keys(params)
    const change = Object.fromEntries(fields.map((field) => [field, tile[field]]))
    const isAsItWas = (loggedTile) =>
      loggedTile.i === tile.i && ['query', ...fields].every((field) => _isEqual(loggedTile[field], tileBefore[field]))
    this.tileLog = this.tileLog.map((step, index) =>
      index === this.currentLogIndex
        ? current
        : step?.map((loggedTile) => (isAsItWas(loggedTile) ? { ...loggedTile, ...change } : loggedTile)),
    )

    // A chart that takes long to draw may have more to set
    if (this.tileSetups.get(tile.i)) {
      this.startTileSetup(tile)
    }
    return true
  }

  onMoveEnd = (layout, oldItem, newItem, placeholder, e, element) => {
    try {
      // Update previousTileState here instead of in updateTileLayout
      // Only update if layout actually changed
      const tiles = this.getMostRecentTiles()
      if (this.getChangeDetection(tiles, layout, true) && !tiles.some(this.isBeingAdded)) {
        this.addTileStateToLog(tiles)
      }

      // Delaying this makes the snap back animation much smoother
      // after moving a tile
      clearTimeout(this.stopDraggingTimeout)
      this.stopDraggingTimeout = setTimeout(() => {
        this.setIsDragging(false)
      }, 0)
    } catch (error) {
      console.error(error)
    }
    return
  }

  updateTileLayout = (layout) => {
    try {
      const oldTiles = this.getMostRecentTiles()

      // Skip stale layout echo when tile count doesn't match (undo/redo lag in react-grid-layout).
      if (!Array.isArray(oldTiles) || !Array.isArray(layout) || layout.length !== oldTiles.length) {
        return
      }

      const tiles = oldTiles.map((tile, index) => ({ ...tile, ...layout[index] }))

      const LAYOUT_KEYS = ['x', 'y', 'w', 'h']
      const layoutChanged = tiles.some((tile, idx) => {
        const old = oldTiles[idx]
        return !old || LAYOUT_KEYS.some((k) => tile[k] !== old[k])
      })

      if (layoutChanged) {
        // The place the grid finds for a new tile is part of adding it
        if (this.tileLog[this.currentLogIndex]?.some(({ y }) => y === Number.MAX_VALUE)) {
          this.tileLog[this.currentLogIndex] = this.cloneTilesForLog(tiles)
        }
        this.debouncedOnChange(tiles, false)
      }
    } catch (error) {
      console.error(error)
    }
  }

  // The row below everything already placed - where ReactGridLayout's compaction
  // would land a tile added at the bottom.
  getNextAvailableY = (tiles) => {
    return tiles.reduce((bottom, tile) => {
      const tileBottom = (tile?.y ?? 0) + (tile?.h ?? 0)
      return Number.isFinite(tileBottom) ? Math.max(bottom, tileBottom) : bottom
    }, 0)
  }

  addTile = (content) => {
    try {
      const tiles = _cloneDeep(this.getMostRecentTiles())
      const id = uuid()
      let tile = {
        key: id,
        i: id,
        w: 6,
        h: 5,
        x: (Object.keys(tiles).length * 6) % 12,
        // Number.MAX_VALUE is ReactGridLayout's "put it at the bottom", and its
        // compaction echoes a real y back through updateTileLayout. That echo is
        // skipped on a small screen (it would carry the stacked phone geometry, see
        // renderTiles), so there the placeholder would survive into the tiles the
        // consumer stores and saves - resolved here instead.
        y: this.state.isSmallScreen ? this.getNextAvailableY(tiles) : Number.MAX_VALUE,
        query: '',
        title: '',
        // New tiles default to the dashboard's current project until explicitly reassigned (multi-project dashboards)
        projectId: getAutoQLConfig(this.props.autoQLConfig).projectId,
      }

      if (content?.queryResponse) {
        const refId = Number(String(content.queryResponse?.data?.reference_id || '').split('.')[2])
        const isErrorResponse =
          content.queryResponse?.data?.data?.items ||
          (content.queryResponse?.data?.reference_id && !(refId >= 200 && refId < 300))
        const queryId = content.queryResponse?.data?.data?.query_id
        if (this.props.isEditing && !content.queryId && !isErrorResponse) {
          const { queryResponse: _queryResponse, ...contentWithoutResponse } = content
          tile = { ...tile, ...contentWithoutResponse, queryId }
        } else {
          tile = { ...tile, ...content, queryId }
        }
      }

      tiles.push(tile)

      this.debouncedOnChange(tiles)
        .then(() => {
          this.scrollToNewTile(id)
        })
        .catch((error) => {
          console.error(error)
        })
    } catch (error) {
      console.error(error)
    }
  }

  // Bypass the debounce and push tiles to the portal immediately (used for undo/redo).
  flushOnChange = (tiles) => {
    if (this.onChangeTimer) {
      clearTimeout(this.onChangeTimer)
      this.onChangeTimer = null
    }
    const slicers =
      this.props.enableSlicers && Array.isArray(this.state.dashboardSlicers) ? this.state.dashboardSlicers : []
    this.startTileSetups(tiles, this.getMostRecentTiles())
    this.onChangeTiles = _cloneDeep(tiles)
    this.props.onChange(this.onChangeTiles, slicers)
    this.onChangeTiles = null
    // Resolve pending promises without firing userCallbackSubscriptions — calling onSaveCallback here would save stale state and exit edit mode.
    if (this.callbackSubsciptions?.length) {
      const pending = this.callbackSubsciptions
      this.callbackSubsciptions = []
      pending.forEach((cb) => cb())
    }
    this.userCallbackSubscriptions = []
  }

  changeCurrentTileState = (logIndex) => {
    try {
      const newTileState = _cloneDeep(this.tileLog[logIndex])
      if (newTileState) {
        this.currentLogIndex = logIndex
        this.flushOnChange(newTileState)
      }
    } catch (error) {
      console.error(error)
    }
  }

  undo = () => {
    if (!this.props.isEditing) {
      console.warn(
        'Unable perform "undo" action outside of edit mode. Set the isEditing prop to true to enable edit mode.',
      )
      return
    }

    // Restore pre-reset state directly — tileLog is polluted by post-reset auto-saves.
    if (this.pendingResetUndoTiles) {
      const target = this.pendingResetUndoTiles
      this.pendingResetUndoTiles = null

      // Preserve current key to keep DashboardTile mounted (key changed after reset).
      const currentTiles = this.getMostRecentTiles()
      const restoredTiles = target.map((preTile) => {
        const cur = currentTiles?.find((t) => t.i === preTile.i)
        return cur ? { ...preTile, key: cur.key } : preTile
      })
      const preResetHistory = this.pendingResetHistory || []
      this.pendingResetHistory = null
      this.tileLog = [_cloneDeep(restoredTiles), ...preResetHistory.slice(1)]
      this.currentLogIndex = 0

      // Discard stale setParamsForTile callbacks from in-flight reset queries for 500ms to prevent overriding the undo.
      if (this.resettingTileId) {
        this.discardResetTileId = this.resettingTileId
        this.isDiscardingResetChanges = true
        clearTimeout(this.discardResetChangesTimer)
        this.discardResetChangesTimer = setTimeout(() => {
          this.isDiscardingResetChanges = false
          this.discardResetTileId = null
        }, 500)
      }

      // Clear reset guard so getMostRecentTiles returns the restored tiles.
      this.isResettingTile = false
      this.resettingTileId = null
      this.pendingResetTiles = null
      clearTimeout(this.resetGuardTimer)

      this.flushOnChange(restoredTiles)
      return
    }

    this.changeCurrentTileState(this.currentLogIndex + 1)
  }

  redo = () => {
    if (!this.props.isEditing) {
      console.warn(
        'Unable perform "redo" action outside of edit mode. Set the isEditing prop to true to enable edit mode.',
      )
      return
    }

    this.changeCurrentTileState(this.currentLogIndex - 1)
  }

  canUndo = () => {
    if (!this.props.isEditing) return false
    if (this.pendingResetUndoTiles) return true
    return this.currentLogIndex < this.tileLog.length - 1
  }

  hasDirtyTiles = () => {
    return this.getDirtyTileKeys().size > 0
  }

  canRedo = () => {
    if (!this.props.isEditing) return false
    return this.currentLogIndex > 0
  }

  deleteTile = (id) => {
    try {
      const tiles = _cloneDeep(this.getMostRecentTiles())
      const tileIndex = tiles.map((item) => item.i).indexOf(id)
      ~tileIndex && tiles.splice(tileIndex, 1)

      this.debouncedOnChange(tiles)
    } catch (error) {
      console.error(error)
    }
  }

  exportDashboard = () => {
    try {
      const tiles = this.getMostRecentTiles()

      // Create the dashboard export object with complete tile state
      // Prioritize state slicers (if changed) over initialSlicers prop
      const slicers =
        this.state.dashboardSlicers.length > 0 ? this.state.dashboardSlicers : this.props.initialSlicers || []

      const dashboardExport = {
        version: '1.0',
        exportDate: new Date().toISOString(),
        dashboard: {
          title: this.props.title || 'Untitled Dashboard',
          slicers: slicers,
          tiles: tiles.map((tile) => {
            // Save the entire tile state
            return { ...tile }
          }),
          props: {
            dataPageSize: this.props.dataPageSize,
          },
        },
      }

      // Convert to JSON string
      const jsonStr = JSON.stringify(dashboardExport, null, 2)

      // Compress using gzip
      const compressed = pako.gzip(jsonStr)

      // Create blob with compressed data
      const dataBlob = new Blob([compressed], { type: 'application/gzip' })
      const url = URL.createObjectURL(dataBlob)
      const link = document.createElement('a')
      link.href = url

      // Generate filename with sanitized title and timestamp
      const sanitizedTitle = (this.props.title || 'dashboard').replace(/[^a-z0-9]/gi, '_').toLowerCase()
      const timestamp = new Date().toISOString().split('T')[0]
      link.download = `${sanitizedTitle}_${timestamp}.aqldash`

      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error exporting dashboard:', error)
    }
  }

  importDashboard = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()

      reader.onload = (e) => {
        try {
          const uint8Array = new Uint8Array(e.target.result)

          // Try to decompress - if it fails, assume it's uncompressed JSON
          let jsonStr
          try {
            jsonStr = pako.ungzip(uint8Array, { to: 'string' })
          } catch (decompressError) {
            // Fallback to plain text for backwards compatibility with old uncompressed files
            jsonStr = new TextDecoder().decode(uint8Array)
          }

          const dashboardData = JSON.parse(jsonStr)

          // Ensure slicers is always an array (even if empty)
          if (dashboardData?.dashboard && !dashboardData.dashboard.slicers) {
            dashboardData.dashboard.slicers = []
          }

          resolve(dashboardData)
        } catch (error) {
          reject(new Error('Failed to parse dashboard file: ' + error.message))
        }
      }

      reader.onerror = () => reject(new Error('Failed to read file'))
      reader.readAsArrayBuffer(file)
    })
  }

  onTileExecutionStatusChange = (tileKey, isExecuting) => {
    // A new tile's answer is on screen now. Without one (its question failed), it still waits for its first.
    const tile = findTile(this.getMostRecentTiles(), tileKey)
    if (tile && !isExecuting && this.tileSetups.get(tileKey) === null) {
      this.startTileSetup(tile)
    }

    this.setState((prevState) => {
      const executingTileKeys = new Set(prevState.executingTileKeys)
      isExecuting ? executingTileKeys.add(tileKey) : executingTileKeys.delete(tileKey)
      return { executingTileKeys }
    })
  }

  setParamsForTile = (params, id, callbackArray) => {
    try {
      // Guard against stale debouncedSetParamsForTile callbacks from a reset that was subsequently undone.
      if (this.isDiscardingResetChanges && id === this.discardResetTileId) {
        return
      }

      const originalTiles = this.getMostRecentTiles()
      const tiles = _cloneDeep(originalTiles)
      const tileIndex = tiles.map((item) => item.i).indexOf(id)

      tiles[tileIndex] = {
        ...tiles[tileIndex],
        ...params,
      }

      if (this.props.isEditing) {
        const tileKey = tiles[tileIndex]?.key
        if (tileKey) {
          const cur = this.baselineQueryIds.get(tileKey) || {}
          const before = originalTiles[tileIndex] || {}
          const update = {}
          if (params.query !== undefined && params.query !== before.query) update.queryId = before.queryId
          if (Object.keys(update).length) this.baselineQueryIds.set(tileKey, { ...cur, ...update })
        }
      }

      if (Object.keys(params).includes('query') && params.query !== originalTiles[tileIndex]?.query) {
        tiles[tileIndex].dataConfig = undefined
        tiles[tileIndex].skipQueryValidation = false
      }

      const isSetup = this.addSetupToLog(tiles, params, originalTiles[tileIndex])
      this.debouncedOnChange(tiles, !isSetup, callbackArray)
    } catch (error) {
      console.error(error)
    }
  }

  resetTile = (id) => {
    try {
      if (this.isResettingTile && this.resettingTileId === id) {
        return
      }

      const tiles = _cloneDeep(this.getMostRecentTiles())
      const tileIndex = tiles.map((item) => item.i).indexOf(id)

      if (tileIndex < 0) {
        console.warn(`Tile with ID ${id} not found for reset`)
        return
      }

      // Keep the tile's layout, query, title and display type (see getResetTile); clear every view tweak and the cached response.
      tiles[tileIndex] = {
        ...getResetTile(tiles[tileIndex]),
        queryResponse: null,
      }

      // Save pre-reset state for undo; bypass addTileStateToLog (equality check would skip it).
      if (this.props.isEditing) {
        const preResetTiles = _cloneDeep(this.getMostRecentTiles())
        // Use cloneTilesForLog to ensure nested fe_req (custom columns) are deep-cloned
        const preResetSnapshot = this.cloneTilesForLog(preResetTiles)
        this.pendingResetUndoTiles = preResetSnapshot
        const history = this.tileLog.slice(this.currentLogIndex)
        history[0] = preResetSnapshot
        this.pendingResetHistory = history
        this.tileLog = [this.cloneTilesForLog(tiles), ...history]
        this.currentLogIndex = 0
      }

      // Guard flags prevent executeDashboard from double-executing this tile.
      this.isResettingTile = true
      this.resettingTileId = id
      this.pendingResetTiles = _cloneDeep(tiles)

      const runSingleTile = () => {
        const updatedTile = tiles[tileIndex]
        const refKey = updatedTile?.key || updatedTile?.i
        const hasQuery = !!updatedTile?.query
        if (!hasQuery) {
          return Promise.resolve()
        }
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            const tileRef = this.tileRefs[refKey]
            if (!tileRef?.processTile) {
              return resolve()
            }
            // Force non-cached fetch — cached endpoint ignores request params.
            const promise = tileRef.processTile({ isReset: true })
            Promise.resolve(promise).then(resolve).catch(reject)
          }, 0)
        })
      }

      const clearResetGuard = () => {
        clearTimeout(this.resetGuardTimer)
        this.resetGuardTimer = setTimeout(() => {
          if (this.isResettingTile) {
            if (this.props.isEditing) {
              this.tileLog[0] = _cloneDeep(this.getMostRecentTiles())
            }
            this.isResettingTile = false
            this.resettingTileId = null
            this.pendingResetTiles = null
          }
        }, 1000)
      }

      return runSingleTile()
        .then((processedTile) => {
          try {
            // Merge returned query responses into pendingResetTiles so the
            // subsequent debouncedOnChange publishes the tile with the fresh data
            if (processedTile && this.pendingResetTiles) {
              try {
                const pending = _cloneDeep(this.pendingResetTiles)
                const idx = pending.findIndex((t) => t.i === processedTile.i || t.key === processedTile.key)
                if (idx !== -1) {
                  pending[idx] = {
                    ...pending[idx],
                    ...(processedTile.queryResponse !== undefined
                      ? { queryResponse: processedTile.queryResponse }
                      : {}),
                    ...(processedTile.queryId !== undefined ? { queryId: processedTile.queryId } : {}),
                  }
                  this.pendingResetTiles = pending
                }
              } catch (e) {
                console.error('Failed to merge processed tile into pendingResetTiles:', e)
              }
            }

            const callbacks = !this.props.isEditing && this.props.onSaveCallback ? [this.props.onSaveCallback] : []
            return this.debouncedOnChange(this.getMostRecentTiles(), false, callbacks)
          } catch (err) {
            console.error(err)
            return Promise.resolve()
          }
        })
        .then(clearResetGuard)
        .catch((error) => {
          console.error('Error during tile reset:', error)
          clearResetGuard()
        })
    } catch (error) {
      console.error(error)
    }
  }

  onDrilldownStart = ({ tileId, activeKey, queryOutputRef }) => {
    if (getAutoQLConfig(this.props.autoQLConfig).enableDrilldowns) {
      this.activeDrilldownRef = queryOutputRef
      this.setState({
        isDrilldownRunning: true,
        isDrilldownChartHidden: false,
        isDrilldownModalVisible: true,
        activeDrilldownTile: tileId || this.state.activeDrilldownTile,
        activeDrilldownResponse: null,
        activeDrilldownChartElementKey: activeKey,
        isAnimatingModal: !this.state.isDrilldownModalVisible,
      })

      this.animationTimeout = setTimeout(() => {
        if (this._isMounted) {
          this.setState({
            isAnimatingModal: false,
          })
        }
      }, 500)
    }
  }

  onDrilldownEnd = ({ response, error, drilldownFilters }) => {
    if (response) {
      if (this._isMounted) {
        this.setState({
          activeDrilldownResponse: response,
          activeDrilldownFilters: drilldownFilters,
          isDrilldownRunning: false,
        })
      }
    } else if (error) {
      console.error(error)
      if (this._isMounted) {
        this.setState({
          isDrilldownRunning: false,
          activeDrilldownResponse: undefined,
          activeDrilldownFilters: undefined,
        })
      }
    }
  }

  closeDrilldownModal = () => {
    this.setState({
      isDrilldownModalVisible: false,
      activeDrilldownTile: null,
    })
  }

  // The tile the open drilldown came from, while it's still on the dashboard.
  getDrilldownTile = (tiles) => {
    const tileId = this.state.activeDrilldownTile
    if (!tileId) {
      return undefined
    }
    return (tiles || []).find((tile) => tile?.i === tileId || tile?.key === tileId)
  }

  // Which project the open drilldown's pop-up asks for anything more: its tile's, or, for a combined tile's drilldown
  // into one of its sources, that source's (combineTile.js stackDrilldownAnswers).
  getDrilldownScope = (tiles) => {
    const tile = this.getDrilldownTile(tiles)
    const source = getCombinedDrilldownSource(this.state.activeDrilldownResponse)
    if (source?.projectId === undefined || source?.projectId === null) {
      return tile
    }
    return { ...tile, projectId: source.projectId }
  }

  renderEmptyDashboardMessage = () => {
    if (this.props.isEditable && !this.props.isEditing) {
      return (
        <div className='empty-dashboard-message-container'>
          Start building a{' '}
          <span className='empty-dashboard-new-tile-btn' onClick={this.props.startEditingCallback}>
            New Dashboard
          </span>
        </div>
      )
    } else if (this.props.isEditing) {
      return (
        <div className='empty-dashboard-message-container'>
          Add a{' '}
          <span className='empty-dashboard-new-tile-btn' onClick={() => this.addTile()}>
            New Tile
          </span>{' '}
          to get started
        </div>
      )
    }

    return (
      <div className='empty-dashboard-message-container'>
        This dashboard doesn't have any tiles. Please contact your administrator to add tiles to this dashboard
      </div>
    )
  }

  renderTiles = (dirtyTileKeys, failedTileKeys) => {
    const tiles = this.getMostRecentTiles()
    const isSmallScreen = this.state.isSmallScreen
    let tileLayout = tiles.map((tile) => {
      return {
        ...tile,
        i: tile.key,
        h: tile.h > 10 ? 10 : tile.h,
        maxH: 10,
        minH: 2,
        minW: 3,
      }
    })

    // The stacked phone layout is display-only: it goes to ReactGridLayout as its
    // `layout` and nowhere else. The tiles below keep their real geometry, because
    // that is what DashboardTile resolves into `processTile`'s result, which is
    // what executeDashboard hands back for the consumer to store and save -
    // stacking them there would overwrite every tile's desktop position the first
    // time a dashboard is opened on a narrow screen.
    let gridLayout = tileLayout
    if (isSmallScreen) {
      // Stack tiles into a single full-width column, preserving their
      // original visual order and fixed row height
      let nextY = 0
      gridLayout = [...tileLayout]
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((tile) => {
          const stackedTile = { ...tile, x: 0, y: nextY, w: 12, minW: 12, maxW: 12 }
          nextY += tile.h
          return stackedTile
        })
    }

    let dataPageSize = this.props.dataPageSize
    if (!dataPageSize) {
      dataPageSize = this.DEFAULT_AJAX_PAGE_SIZE
    }

    return (
      <ReactGridLayout
        ref={(r) => (this.rglRef = r)}
        onLayoutChange={(layout) => {
          if (!isSmallScreen) {
            this.updateTileLayout(layout)
          }
          this.setState({ layout })
        }}
        onDrag={this.onDrag}
        onDragStart={this.onMoveStart}
        onResizeStart={this.onMoveStart}
        onDragStop={this.onMoveEnd}
        onResizeStop={this.onMoveEnd}
        className='react-autoql-dashboard'
        rowHeight={60}
        cols={12}
        isDraggable={this.props.isEditing && !isSmallScreen}
        isResizable={this.props.isEditing && !isSmallScreen}
        draggableHandle='.react-autoql-dashboard-tile-drag-handle'
        layout={gridLayout}
        margin={[20, 20]}
      >
        {tileLayout.map((tile) => (
          <DashboardTile
            innerDivClass={`react-autoql-dashboard-tile ${tile.i}`}
            tileRef={(ref) => (this.tileRefs[tile.key] = ref)}
            key={tile.key}
            dashboardRef={this.ref}
            authentication={this.props.authentication}
            cancelQueriesOnUnmount={this.props.cancelQueriesOnUnmount}
            autoQLConfig={
              !this.props.offline
                ? this.props.autoQLConfig
                : {
                    ...getAutoQLConfig(this.props.autoQLConfig),
                    enableDrilldowns: false,
                    enableReportProblem: false,
                    enableColumnVisibilityManager: false,
                    enableNotifications: false,
                    enableCSVDownload: false,
                  }
            }
            tile={{
              ...tile,
              i: tile.key,
              maxH: 10,
              minH: 2,
              minW: 3,
            }}
            dashboardSlicers={this.props.enableSlicers ? this.state.dashboardSlicers.map((s) => s.data) : []}
            displayType={tile.displayType}
            isEditing={this.props.isEditing}
            isDirty={dirtyTileKeys.has(tile.key)}
            isFailed={failedTileKeys.has(tile.key)}
            isDragging={this.state.isDragging || this.state.isWindowResizing}
            isWindowResizing={this.state.isWindowResizing}
            setParamsForTile={this.setParamsForTile}
            resetTile={this.resetTile}
            executeSingleTile={this.executeSingleTile}
            onSaveCallback={this.props.onSaveCallback}
            deleteTile={this.deleteTile}
            dataFormatting={this.props.dataFormatting}
            notExecutedText={this.props.notExecutedText}
            enableDynamicCharting={this.props.enableDynamicCharting}
            onErrorCallback={this.props.onErrorCallback}
            valueActionCallbacks={this.props.valueActionCallbacks}
            onSuccessCallback={this.props.onSuccessCallback}
            autoChartAggregations={this.props.autoChartAggregations}
            onDrilldownStart={this.onDrilldownStart}
            onDrilldownEnd={this.onDrilldownEnd}
            disableAggregationMenu={this.props.disableAggregationMenu}
            allowCustomColumnsOnDrilldown={this.props.allowCustomColumnsOnDrilldown}
            onCSVDownloadStart={this.props.onCSVDownloadStart}
            onCSVDownloadProgress={this.props.onCSVDownloadProgress}
            onCSVDownloadFinish={this.props.onCSVDownloadFinish}
            onPNGDownloadFinish={this.props.onPNGDownloadFinish}
            tooltipID={this.TOOLTIP_ID}
            chartTooltipID={this.CHART_TOOLTIP_ID}
            source={this.SOURCE}
            scope={this.props.scope}
            customToolbarOptions={this.props.customToolbarOptions}
            enableCustomColumns={this.props.enableCustomColumns}
            preferRegularTableInitialDisplayType={this.props.preferRegularTableInitialDisplayType}
            dashboardId={this.props.dashboardId}
            tileKey={tile.key}
            useInfiniteScroll={!this.props.offline}
            enableCyclicalDates={this.props.enableCyclicalDates}
            enableMagicWand={this.props.enableMagicWand}
            showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
            enableBillingGate={this.props.enableBillingGate}
            onQuotaExceeded={this.props.onQuotaExceeded}
            showResetQueryOption={this.props.enableResetQuery}
            projectSelectList={this.props.projectSelectList}
            getAuthenticationForProject={this.props.getAuthenticationForProject}
            onTileAuthExpired={this.props.onTileAuthExpired}
            showProjectIndicator={this.props.showProjectIndicator}
            isProjectDashboard={this.props.isProjectDashboard}
            enableCombinedTiles={this.props.enableCombinedTiles}
            onExecutionStatusChange={(isExecuting) => this.onTileExecutionStatusChange(tile.key, isExecuting)}
          />
        ))}
      </ReactGridLayout>
    )
  }

  render = () => {
    const tiles = this.getMostRecentTiles()
    const dirtyTileKeys = this.getDirtyTileKeys()
    const failedTileKeys = this.getFailedTiles()

    const isAnyTileExecuting = this.state.executingTileKeys.size > 0

    // A drilldown is asked on its tile's own project (multi-project dashboards), so the pop-up's own requests (paging,
    // CSV, further drilldowns) go with that project's authentication and projectId too. A combined tile's drilldown
    // into one of its sources goes on with that source's.
    const drilldownScope = this.getDrilldownScope(tiles)

    return (
      <ErrorBoundary>
        <>
          {this.props.showToolbar && (
            <DashboardToolbar
              authentication={this.props.authentication}
              isEditing={this.props.isEditing}
              isEditable={this.props.isEditable}
              isProjectDashboard={this.props.isProjectDashboard}
              deleteDashboardText={this.props.deleteDashboardText}
              tooltipID={this.TOOLTIP_ID}
              title={this.props.title}
              onEditClick={this.props.startEditingCallback}
              onAddTileClick={this.addTile}
              onUndoClick={this.undo}
              onRedoClick={this.redo}
              onRefreshClick={this.props.enableAutoRefresh ? this.executeCachedDashboard : this.executeDashboard}
              onEditRefreshClick={this.executeDashboard}
              onDownloadClick={this.exportDashboard}
              isDashboardFullyExecuted={
                tiles.length > 0 &&
                tiles.every((tile) => tile.queryResponse) &&
                !isAnyTileExecuting
              }
              onSaveClick={() => {
                Promise.resolve(this.props.onSaveCallback ? this.props.onSaveCallback() : undefined)
              }}
              onDeleteClick={this.props.onDeleteCallback}
              onRenameClick={this.props.onRenameCallback}
              onCancelClick={() => {
                this.debouncedOnChange(this.state.uneditedDashboardTiles)
                this.props.stopEditingCallback()
              }}
              onSlicerChange={this.props.enableSlicers ? this.handleSlicerChange : undefined}
              onRemoveSlicer={this.props.enableSlicers ? this.handleRemoveSlicer : undefined}
              dashboardId={this.props.dashboardId}
              slicers={this.props.enableSlicers ? this.state.dashboardSlicers.map((s) => s.data) : []}
              refreshInterval={this.props.refreshInterval}
              enableAutoRefresh={this.props.enableAutoRefresh}
              slicerSuggestion={this.props.slicerSuggestion}
              hasTiles={tiles.length > 0}
              hasDirtyTiles={dirtyTileKeys.size > 0}
              hasFailedTiles={failedTileKeys.size > 0}
              enableSlicers={this.props.enableSlicers}
            />
          )}
          <div
            ref={(ref) => (this.ref = ref)}
            className={`react-autoql-dashboard-container${this.props.isEditing ? ' edit-mode' : ''}`}
            data-test='react-autoql-dashboard'
          >
            {tiles.length ? this.renderTiles(dirtyTileKeys, failedTileKeys) : this.renderEmptyDashboardMessage()}
          </div>
          <DrilldownModal
            authentication={getTileScopedAuthentication({
              authentication: this.props.authentication,
              tile: drilldownScope,
              getAuthenticationForProject: this.props.getAuthenticationForProject,
            })}
            autoQLConfig={
              drilldownScope?.projectId === undefined || drilldownScope?.projectId === null
                ? this.props.autoQLConfig
                : getTileScopedAutoQLConfig(this.props.autoQLConfig, drilldownScope)
            }
            dataFormatting={this.props.dataFormatting}
            isOpen={this.state.isDrilldownModalVisible}
            onClose={this.closeDrilldownModal}
            drilldownResponse={this.state.activeDrilldownResponse}
            drilldownFilters={this.state.activeDrilldownFilters}
            shouldRender={this.state.isDrilldownModalVisible && !this.state.isDragging && !this.state.isWindowResizing}
            activeDrilldownChartElementKey={this.state.activeDrilldownChartElementKey}
            isAnimating={this.state.isAnimatingModal}
            tooltipID={this.TOOLTIP_ID}
            chartTooltipID={this.CHART_TOOLTIP_ID}
            showQueryInterpretation={this.props.isEditing}
            isDrilldownRunning={this.state.isDrilldownRunning}
            onErrorCallback={this.props.onErrorCallback}
            valueActionCallbacks={this.props.valueActionCallbacks}
            onSuccessCallback={this.props.onSuccessCallback}
            activeDrilldownRef={this.activeDrilldownRef}
            onCSVDownloadStart={this.props.onCSVDownloadStart}
            onCSVDownloadProgress={this.props.onCSVDownloadProgress}
            onCSVDownloadFinish={this.props.onCSVDownloadFinish}
            onPNGDownloadFinish={this.props.onPNGDownloadFinish}
            source={buildDashboardSource({
              dashboardId: this.props.dashboardId,
              isProjectDashboard: this.props.isProjectDashboard,
              isEditing: this.props.isEditing,
            })}
            enableCyclicalDates={this.props.enableCyclicalDates}
            enableMagicWand={this.props.enableMagicWand}
            showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
            enableBillingGate={this.props.enableBillingGate}
            onQuotaExceeded={this.props.onQuotaExceeded}
          />
          <Tooltip tooltipId={this.TOOLTIP_ID} />
          <ChartTooltip tooltipId={this.CHART_TOOLTIP_ID} />
        </>
      </ErrorBoundary>
    )
  }
}

const Dashboard = withTheme(DashboardWithoutTheme)
export { Dashboard }
