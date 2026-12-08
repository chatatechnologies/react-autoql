import React, { useEffect, useRef, useState, useCallback, forwardRef, useMemo } from 'react'
import PropTypes from 'prop-types'
import { v4 as uuid } from 'uuid'
import { select } from 'd3-selection'
import 'd3-transition'
import { drag } from 'd3-drag'
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide } from 'd3-force'
import { zoom, zoomIdentity, zoomTransform } from 'd3-zoom'
import {
  ColumnTypes,
  findNetworkColumns,
  formatElement,
  getAutoQLConfig,
  getChartColorVars,
  getDataFormatting,
  getThemeValue,
} from 'autoql-fe-utils'
import { chartDefaultProps, chartPropTypes } from '../chartPropHelpers'
import { Tooltip } from '../../Tooltip'
import { Popover } from '../../Popover'
import { Button } from '../../Button'
import ColumnSelector from './ColumnSelector'
import NodeFilterButton from './NodeFilterButton'
import RecenterButton from './RecenterButton'
import { DEFAULT_NETWORK_MAX_NODES, filterNetworkRows } from './networkFilters'
import {
  findNetworkGroupings,
  formatNodeName,
  getGroupMembership,
  getLargestMembers,
  getDrawnEnd,
  getMemberNodeId,
  getRowWeight,
  isAvailableGrouping,
  isDrawnRow,
  isSameGrouping,
} from './networkGrouping'
import { MAX_PAUSED_LINKS, MAX_PLAYING_LINKS, getBudgetedLinks, getExtraNodePositions } from './networkBudget'
import { FOCUS_DIMMED_OPACITY, getFocusedElements, getFocusTransfers } from './networkFocus'
import { NODE_LABEL_FONT_SIZE, placeNodeLabels } from './networkLabels'
import { PANEL_INSET, clampToWindow, getDefaultPanelOffset, getPanelPosition, getWindowSize } from './networkPanel'
import { isInsideNetworkMenu } from './networkMenus'
import {
  MAX_REPLAY_DOTS,
  MAX_REPLAY_FADES,
  REPLAY_FADE_DURATION,
  REPLAY_FADED_NODE_OPACITY,
  REPLAY_FADED_OPACITY,
  addNetworkActivity,
  aggregateNetworkRows,
  getFrameTotals,
  getLinkDatumKey,
  getLinkEndId,
  getLinkKey,
  getPeriodRows,
  getReplayDots,
  resolveNetworkColumns,
} from './networkReplay'
import {
  useTimeAnimation,
  TimeAnimationControl,
  TimeAnimationTimeline,
  getTimelineLayout,
  TIMELINE_GAP,
} from '../TimeAnimation'

import './ChataNetworkGraph.scss'

/** Persisted in `networkColumnConfig.weightColumnIndex` to weight edges by row count (not a column value). */
export const NETWORK_WEIGHT_COUNT_SENTINEL = -1

// The right-side buttons: the play control goes under the amount button
const BUTTON_SIZE = 30
const BUTTON_RIGHT_OFFSET = 37
const PLAY_BUTTON_Y = 185
// A beam of light runs along each link in the period: its core's width on screen, thinnest to widest by the
// link's weight in the period; its halo's and glowing head's size against the core; how much of the link its
// tail covers, up to a length on screen; and how quickly it fades in as it leaves and out as it arrives
const BEAM_MIN_WIDTH = 1.5
const BEAM_MAX_WIDTH = 3.5
const BEAM_HALO_SCALE = 3.5
const BEAM_HEAD_SCALE = 2.5
const BEAM_TAIL_RATIO = 0.45
const BEAM_MAX_TAIL = 90
const BEAM_FADE = 8
// Under the timeline the graph fades out over this much height, from clear to nearly the chart's background,
// and the fade runs a pixel past the bottom of the graph, so no sliver of graph shows along the bottom edge
// where it falls between pixels
const TIMELINE_SCRIM_FADE = 24
const TIMELINE_SCRIM_BLEED = 1
const TIMELINE_SCRIM_STOPS = [
  { offset: '0%', opacity: 0 },
  { offset: '40%', opacity: 0.85 },
  { offset: '100%', opacity: 0.95 },
]

// A group node has a thin second ring around it, this far out, and its member count beside it at a fixed size
const GROUP_RING_GAP = 3
const GROUP_COUNT_FONT_SIZE = 10
// An open group's members are laid out around where it was, this far apart (as a share of their size), with
// a dashed ring this far outside them
const MEMBER_SPACING = 2.4
const OPEN_GROUP_RING_PADDING = 8
// How far outside an open group's dotted circle its extra members go (clear of the circle's 12px click band)
const OPEN_GROUP_EXTRA_OFFSET = 14
// The open group's collapse button, on screen
const COLLAPSE_BUTTON_RADIUS = 9
// The transfers panel's width
const TRANSFERS_PANEL_WIDTH = 320
// Node labels keep clear of the control buttons down the right side (to the bottom of the play button)
const LABEL_BUTTONS_WIDTH = 44
// The "Showing X of Y" notice, at the top left
const FILTER_NOTICE_X = 10
const FILTER_NOTICE_Y = 20
const FILTER_NOTICE_FONT_SIZE = 11
const NO_OPEN_GROUPS = new Set()

const escapeHtml = (value = '') =>
  `${value}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The box around every node. A loop, not Math.min(...): spreading tens of thousands of values goes past
// Safari's argument limit, and it's one pass instead of four.
// A member count's box on screen, for the count at x (its left) with its baseline at y
const getGroupCountBox = (x, y, text) => ({
  left: x,
  top: y - GROUP_COUNT_FONT_SIZE,
  width: `${text}`.length * GROUP_COUNT_FONT_SIZE * 0.6 + 2,
  height: GROUP_COUNT_FONT_SIZE + 3,
})

const getNodeBounds = (nodes) => {
  const bounds = { xMin: Infinity, xMax: -Infinity, yMin: Infinity, yMax: -Infinity }
  nodes.forEach((d) => {
    bounds.xMin = Math.min(bounds.xMin, d.x)
    bounds.xMax = Math.max(bounds.xMax, d.x)
    bounds.yMin = Math.min(bounds.yMin, d.y)
    bounds.yMax = Math.max(bounds.yMax, d.y)
  })
  return bounds
}

// A point part way along a link, from the edge of its source node to the edge of its target node
const getPointAlongLink = (link, progress) => {
  const { source, target } = link
  const dx = target.x - source.x
  const dy = target.y - source.y
  const distance = Math.sqrt(dx * dx + dy * dy)
  if (!distance) {
    return { x: source.x, y: source.y }
  }
  const startRatio = (source.originalRadius || 0) / distance
  const endRatio = 1 - (target.originalRadius || 0) / distance
  const ratio = startRatio + (endRatio - startRatio) * progress
  return { x: source.x + dx * ratio, y: source.y + dy * ratio }
}

// A link's ends, at the edges of its nodes
const getLinkEnds = (link, getRadius) => {
  const { source, target } = link
  const dx = target.x - source.x
  const dy = target.y - source.y
  const distance = Math.sqrt(dx * dx + dy * dy)
  if (!distance) {
    return { x1: source.x, y1: source.y, x2: target.x, y2: target.y }
  }
  const sourceRatio = getRadius(source) / distance
  const targetRatio = getRadius(target) / distance
  return {
    x1: source.x + dx * sourceRatio,
    y1: source.y + dy * sourceRatio,
    x2: target.x - dx * targetRatio,
    y2: target.y - dy * targetRatio,
  }
}

const ChataNetworkGraph = forwardRef((props, forwardedRef) => {
  const chartRef = useRef()
  const simulationRef = useRef()
  const zoomBehaviorRef = useRef()
  // After the simulation is stopped once, disable further auto-stops for the lifetime of this component
  const earlyStopDisabledRef = useRef(false)
  const radiusScaleRef = useRef(() => 6)

  const [nodes, setNodes] = useState([])
  const [links, setLinks] = useState([])
  const [simulation, setSimulation] = useState(null)
  const [showSenders, setShowSenders] = useState(true)
  const [showReceivers, setShowReceivers] = useState(true)
  const [showBoth, setShowBoth] = useState(true)
  const [showFilterDropdown, setShowFilterDropdown] = useState(false)
  const [showSourceDropdown, setShowSourceDropdown] = useState(false)
  const [showTargetDropdown, setShowTargetDropdown] = useState(false)
  const [showAmountDropdown, setShowAmountDropdown] = useState(false)

  // Initialize selected columns from persisted config, detected network columns, or null
  const {
    sourceColumnIndex: detectedSourceIndex,
    targetColumnIndex: detectedTargetIndex,
    weightColumnIndex: detectedWeightIndex,
  } = useMemo(() => findNetworkColumns(props.columns || []), [props.columns])
  const persistedSourceIndex = props.networkColumnConfig?.sourceColumnIndex
  const persistedTargetIndex = props.networkColumnConfig?.targetColumnIndex
  const persistedWeightIndex = props.networkColumnConfig?.weightColumnIndex

  const [selectedSourceColumnIndex, setSelectedSourceColumnIndex] = useState(
    persistedSourceIndex !== undefined && persistedSourceIndex !== null
      ? persistedSourceIndex
      : detectedSourceIndex !== -1
      ? detectedSourceIndex
      : null,
  )
  const [selectedTargetColumnIndex, setSelectedTargetColumnIndex] = useState(
    persistedTargetIndex !== undefined && persistedTargetIndex !== null
      ? persistedTargetIndex
      : detectedTargetIndex !== -1
      ? detectedTargetIndex
      : null,
  )
  const [selectedWeightColumnIndex, setSelectedWeightColumnIndex] = useState(
    persistedWeightIndex !== undefined && persistedWeightIndex !== null
      ? persistedWeightIndex
      : detectedWeightIndex !== -1
      ? detectedWeightIndex
      : null,
  )

  const nodeSelectionRef = useRef(null)
  const linkSelectionRef = useRef(null)
  // Playing over time: the dots' layer, the period they're for and how far along they are, their animation
  // frame, and the styling for the period being shown (called again when the graph is rebuilt)
  const dotsLayerRef = useRef(null)
  const dotsRef = useRef({ key: null, progress: 0, beams: [] })
  const dotsAnimationRef = useRef(null)
  // The frame the graph is drawn on (see createNetworkVisualization)
  const drawFrameRef = useRef(null)
  const applyReplayRef = useRef(null)
  // The dimming for what's focused (called again when the graph is rebuilt)
  const applyFocusRef = useRef(null)
  // Each drawn link by its key and node by its id, and the links and nodes drawn in full for the period shown
  // (null: all of them), so a period only touches what changes
  const linkElementsRef = useRef(new Map())
  const nodeElementsRef = useRef(new Map())
  const appliedReplayRef = useRef(null)
  // Links and nodes outside the drawn graph that the period shown draws ("extra" ones, see networkBudget.js):
  // the layers they're drawn in, each one's elements by key or id, and each extra node's place, worked out once
  // per layout. They're only drawn once the layout has settled, as their places are worked out from it.
  const extraLayersRef = useRef(null)
  const extraElementsRef = useRef({ links: new Map(), nodes: new Map() })
  // How many nodes outside the drawn graph are drawn for the period, for the notice
  const [extraNodeCount, setExtraNodeCount] = useState(0)
  // Each open group's dotted circle (centre and radius, kept up to date by the layout), for placing its extra members
  const openGroupRingsRef = useRef([])
  const extraPositionsRef = useRef(null)
  const layoutSettledRef = useRef(false)
  const updateVisibilityRef = useRef(null)
  // The node labels' layer, made with each drawing: `place()` labels the nodes where they are, `clear()` takes the
  // labels away while the nodes move
  const nodeLabelsRef = useRef(null)
  // What else is drawn over the graph that labels keep clear of: the "Showing X of Y" notice and the timeline
  const labelReservedRef = useRef([])

  // Sync with persisted config when it changes from props
  useEffect(() => {
    if (props.networkColumnConfig) {
      if (
        props.networkColumnConfig.sourceColumnIndex !== undefined &&
        props.networkColumnConfig.sourceColumnIndex !== selectedSourceColumnIndex
      ) {
        setSelectedSourceColumnIndex(props.networkColumnConfig.sourceColumnIndex)
      }
      if (
        props.networkColumnConfig.targetColumnIndex !== undefined &&
        props.networkColumnConfig.targetColumnIndex !== selectedTargetColumnIndex
      ) {
        setSelectedTargetColumnIndex(props.networkColumnConfig.targetColumnIndex)
      }
      if (
        props.networkColumnConfig.weightColumnIndex !== undefined &&
        props.networkColumnConfig.weightColumnIndex !== selectedWeightColumnIndex
      ) {
        setSelectedWeightColumnIndex(props.networkColumnConfig.weightColumnIndex)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    props.networkColumnConfig?.sourceColumnIndex,
    props.networkColumnConfig?.targetColumnIndex,
    props.networkColumnConfig?.weightColumnIndex,
  ])

  // Wrapper functions that call the callback when columns change
  const handleSourceColumnChange = useCallback(
    (columnIndex) => {
      setSelectedSourceColumnIndex(columnIndex)
      if (props.onNetworkColumnChange) {
        props.onNetworkColumnChange({
          sourceColumnIndex: columnIndex,
          targetColumnIndex: selectedTargetColumnIndex,
          weightColumnIndex: selectedWeightColumnIndex,
        })
      }
    },
    [props.onNetworkColumnChange, selectedTargetColumnIndex, selectedWeightColumnIndex],
  )

  const handleTargetColumnChange = useCallback(
    (columnIndex) => {
      setSelectedTargetColumnIndex(columnIndex)
      if (props.onNetworkColumnChange) {
        props.onNetworkColumnChange({
          sourceColumnIndex: selectedSourceColumnIndex,
          targetColumnIndex: columnIndex,
          weightColumnIndex: selectedWeightColumnIndex,
        })
      }
    },
    [props.onNetworkColumnChange, selectedSourceColumnIndex, selectedWeightColumnIndex],
  )

  const handleWeightColumnChange = useCallback(
    (columnIndex) => {
      setSelectedWeightColumnIndex(columnIndex)
      if (props.onNetworkColumnChange) {
        props.onNetworkColumnChange({
          sourceColumnIndex: selectedSourceColumnIndex,
          targetColumnIndex: selectedTargetColumnIndex,
          weightColumnIndex: columnIndex,
        })
      }
    },
    [props.onNetworkColumnChange, selectedSourceColumnIndex, selectedTargetColumnIndex],
  )

  // Playing over time. The graph is laid out once from all of the data; each period only restyles it.
  const formattingConfig = useMemo(
    () => getDataFormatting(props.dataFormatting || getAutoQLConfig(props.autoQLConfig)?.dataFormatting),
    [props.dataFormatting, props.autoQLConfig],
  )
  // The network's own nodes: the picked (or detected) source and target, before any grouping
  const nodeColumns = useMemo(
    () =>
      resolveNetworkColumns(props.columns || [], {
        sourceColumnIndex: selectedSourceColumnIndex,
        targetColumnIndex: selectedTargetColumnIndex,
        weightColumnIndex: selectedWeightColumnIndex,
        countAsWeight: selectedWeightColumnIndex === NETWORK_WEIGHT_COUNT_SENTINEL,
      }),
    [props.columns, selectedSourceColumnIndex, selectedTargetColumnIndex, selectedWeightColumnIndex],
  )
  // Each side's nodes can be grouped by any of the query's other text columns, eg. each wallet's organization
  // (see networkGrouping.js). A large network opens grouped by the columns that describe its nodes best; a
  // choice made here is saved with the chart, as column indices only, and no grouping as `false` (not null, which
  // a host may drop; an older saved null still means no grouping). A saved grouping that can't be drawn any more
  // falls back to the default, without saving it.
  const groupingOptions = useMemo(
    () => findNetworkGroupings(props.data || [], props.columns || [], nodeColumns),
    [props.data, props.columns, nodeColumns],
  )
  // undefined until a grouping is picked here
  const [pickedGroupBy, setPickedGroupBy] = useState(undefined)
  const savedGroupBy = props.initialChartControls?.networkGroupBy
  const groupBy = useMemo(() => {
    const choice = pickedGroupBy !== undefined ? pickedGroupBy : savedGroupBy
    if (choice === null || choice === false) {
      return null
    }
    const found = isAvailableGrouping(choice, groupingOptions, nodeColumns)
      ? choice
      : groupingOptions.nodeCount > DEFAULT_NETWORK_MAX_NODES
      ? groupingOptions.defaultGrouping
      : null
    return found ? { sourceColumnIndex: found.sourceColumnIndex, targetColumnIndex: found.targetColumnIndex } : null
    // The saved choice by its indices: the host can pass a new controls object on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    groupingOptions,
    nodeColumns,
    pickedGroupBy,
    savedGroupBy === null || savedGroupBy === false,
    savedGroupBy?.sourceColumnIndex,
    savedGroupBy?.targetColumnIndex,
  ])
  const updateGroupBy = (next) => {
    const networkGroupBy = next
      ? { sourceColumnIndex: next.sourceColumnIndex, targetColumnIndex: next.targetColumnIndex }
      : false
    setPickedGroupBy(networkGroupBy)
    props.onChartControlsChange?.({ ...(props.initialChartControls || {}), networkGroupBy })
  }
  // Grouped, the groups are drawn as the source and target: everything drawn and drilled into uses these. The
  // picked columns themselves (and networkColumnConfig) are left as they are.
  const drawnSourceColumnIndex = groupBy ? groupBy.sourceColumnIndex : selectedSourceColumnIndex
  const drawnTargetColumnIndex = groupBy ? groupBy.targetColumnIndex : selectedTargetColumnIndex
  const networkColumns = useMemo(
    () =>
      groupBy
        ? { ...nodeColumns, sourceColumnIndex: groupBy.sourceColumnIndex, targetColumnIndex: groupBy.targetColumnIndex }
        : nodeColumns,
    [nodeColumns, groupBy],
  )
  // Each group's members, for its tooltip
  const groupMembership = useMemo(
    () => (groupBy ? getGroupMembership(props.data || [], nodeColumns, groupBy) : null),
    [props.data, nodeColumns, groupBy],
  )
  // For d3, which draws each group's ring and member count when the graph is built
  const groupMembershipRef = useRef(groupMembership)
  groupMembershipRef.current = groupMembership
  const languageCodeRef = useRef(null)
  languageCodeRef.current = formattingConfig?.languageCode
  // Investigating: the focused node or link, and the groups opened into their members. Neither is saved; open
  // groups belong to the grouping they were opened in.
  const [focus, setFocus] = useState(null)
  // Where the transfers panel was dragged to, from the plot area's top left (see networkPanel). Kept while the
  // chart is shown, whatever is focused; not saved.
  const [panelOffset, setPanelOffset] = useState(null)
  // Drill down closes the panel (so it's never over the drilldown), keeping the focus; a click opens it again
  const [isPanelClosed, setPanelClosed] = useState(false)
  const [openGroupsState, setOpenGroupsState] = useState({ groupBy: null, groups: NO_OPEN_GROUPS })
  const openGroups =
    groupBy && isSameGrouping(openGroupsState.groupBy, groupBy) ? openGroupsState.groups : NO_OPEN_GROUPS
  // What's drawn: the network's columns, with the open groups' ends drawn as their members (see getDrawnEnd).
  // A group with a very large membership draws only its largest members (`shownMembers`, see
  // getLargestMembers); the rest show only while playing over time, like any node outside the drawn graph.
  const drawnColumns = useMemo(
    () =>
      openGroups.size
        ? {
            ...networkColumns,
            openGroups: {
              groups: openGroups,
              sourceColumnIndex: nodeColumns.sourceColumnIndex,
              targetColumnIndex: nodeColumns.targetColumnIndex,
              groupNames: new Set(groupMembership?.members.keys()),
              shownMembers: new Map(
                Array.from(openGroups, (group) => [
                  group,
                  getLargestMembers(props.data || [], nodeColumns, groupBy, group),
                ]),
              ),
            },
          }
        : networkColumns,
    [networkColumns, nodeColumns, openGroups, groupMembership, props.data, groupBy],
  )
  // For d3, which says how many members an open group draws when the graph is built
  const openGroupsRef = useRef(null)
  openGroupsRef.current = drawnColumns.openGroups
  // A large network is cut down to its largest nodes, and optionally by amount and connections (see
  // networkFilters.js). The graph and its time animation are drawn from what's left. Saved with the chart.
  const weightColumn =
    networkColumns.weightColumnIndex === null ? null : props.columns?.[networkColumns.weightColumnIndex]
  const amountLabel = weightColumn ? weightColumn.display_name || weightColumn.name : 'Count'
  const savedControls = props.initialChartControls || {}
  // Every node is saved as 0 (not null, which a host may drop; an older saved null still means every node), and
  // held here as null
  const [maxNodes, setMaxNodes] = useState(
    savedControls.networkMaxNodes !== undefined ? savedControls.networkMaxNodes || null : DEFAULT_NETWORK_MAX_NODES,
  )
  const [minAmount, setMinAmount] = useState(savedControls.networkMinAmount ?? null)
  const [minConnections, setMinConnections] = useState(savedControls.networkMinConnections ?? 1)
  const updateNetworkFilters = (updates) => {
    const next = { networkMaxNodes: maxNodes || 0, networkMinAmount: minAmount, networkMinConnections: minConnections }
    if ('maxNodes' in updates) {
      setMaxNodes(updates.maxNodes || null)
      next.networkMaxNodes = updates.maxNodes || 0
    }
    if ('minAmount' in updates) {
      setMinAmount(updates.minAmount)
      next.networkMinAmount = updates.minAmount
    }
    if ('minConnections' in updates) {
      setMinConnections(updates.minConnections)
      next.networkMinConnections = updates.minConnections
    }
    props.onChartControlsChange?.({ ...(props.initialChartControls || {}), ...next })
  }
  const networkFilter = useMemo(
    () => filterNetworkRows(props.data || [], networkColumns, { maxNodes, minAmount, minConnections }),
    [props.data, networkColumns, maxNodes, minAmount, minConnections],
  )

  // Playing over time shows each period's activity from all of the rows, not only the drawn graph's: the
  // largest nodes are what's laid out, but a rare transfer to a small wallet still shows in its period. Rows
  // left out by the amount and connections filters stay out.
  const replayRows = useMemo(() => {
    const hasMinAmount = minAmount !== null && minAmount !== undefined && minAmount !== ''
    return hasMinAmount || minConnections > 1
      ? filterNetworkRows(props.data || [], networkColumns, { minAmount, minConnections }).rows
      : props.data || []
  }, [props.data, networkColumns, minAmount, minConnections])

  // The columns drawn as nodes and as the weight aren't offered as the time to play over
  const animation = useTimeAnimation({
    data: replayRows,
    columns: props.columns,
    initialChartControls: props.initialChartControls,
    onChartControlsChange: props.onChartControlsChange,
    excludedColumnIndices: [
      networkColumns.sourceColumnIndex,
      networkColumns.targetColumnIndex,
      networkColumns.weightColumnIndex,
    ].filter((index) => index >= 0),
    dataFormatting: formattingConfig,
    includeNumberColumns: true,
  })
  const cumulative = animation.settings.cumulative

  // What the period being shown holds: for a running total, everything up to it (drawn in full); and what's
  // new in it (the beams). Playing on, a running total is the one before plus the new period, rather than
  // every row so far counted again (about 50ms a period at 50k rows); a jump or a loop back counts afresh.
  const runningTotalRef = useRef(null)
  const replay = useMemo(() => {
    const { frames, frameIndex } = animation
    const frame = animation.isActive ? frames[frameIndex] : undefined
    if (!frame) {
      return null
    }
    const period = aggregateNetworkRows(getPeriodRows(frames, frameIndex, cumulative), drawnColumns)
    let shown = period
    if (cumulative) {
      const previous = runningTotalRef.current
      const followsOn =
        previous?.frames === frames && previous.drawnColumns === drawnColumns && previous.frameIndex === frameIndex - 1
      shown = followsOn ? addNetworkActivity(previous.shown, period) : aggregateNetworkRows(frame.rows, drawnColumns)
      runningTotalRef.current = { frames, drawnColumns, frameIndex, shown }
    }
    return {
      key: `${frame.key}|${cumulative}`,
      title: cumulative ? `Through ${frame.label}` : frame.label,
      shown,
      period,
    }
  }, [animation.isActive, animation.frames, animation.frameIndex, cumulative, drawnColumns])

  // d3's handlers are made when the graph is built, so they read the animation from here rather than the
  // graph being rebuilt every period
  const animationRef = useRef(animation)
  animationRef.current = animation

  // While a period is shown, a drilldown is limited to it: the period's filter, null when nothing is being
  // played, or false when the period can't be filtered on (eg. a running total over a number column)
  const getPeriodFilter = () => {
    const current = animationRef.current
    if (!current?.currentFrame) {
      return null
    }
    return current.getDrilldown()?.filter ?? false
  }
  // The period shown, for a drilldown done on the rows already loaded (see getFramePeriod), or null
  const getPeriod = () => {
    const current = animationRef.current
    return current?.currentFrame ? current.getPeriod() ?? null : null
  }

  // Suppress ResizeObserver loop errors (harmless warnings)
  useEffect(() => {
    const handleError = (e) => {
      if (
        e.message === 'ResizeObserver loop completed with undelivered notifications.' ||
        e.message === 'ResizeObserver loop limit exceeded'
      ) {
        e.stopImmediatePropagation()
        return false
      }
    }

    window.addEventListener('error', handleError)
    return () => {
      window.removeEventListener('error', handleError)
    }
  }, [])

  // Where the timeline is while playing over time, for fitting the graph around it
  const timelineLayoutRef = useRef(null)

  // Recenter function to fit all nodes in view
  const recenter = useCallback(() => {
    if (!nodes.length || !chartRef.current) return

    const { innerHeight, innerWidth, deltaX, deltaY } = props
    // While playing over time, Fit to screen fits the graph in the room above the timeline. Only the button
    // moves the graph: playing never does.
    const timeline = timelineLayoutRef.current
    const chartWidth = innerWidth || props.width
    const fullHeight = innerHeight || props.height
    const chartHeight = timeline?.placement ? Math.max(0, fullHeight - timeline.height - TIMELINE_GAP) : fullHeight

    // Calculate bounds of all nodes, with those the period shown draws outside the drawn graph
    const shownNodes = nodes.slice()
    extraElementsRef.current.nodes.forEach((element) => shownNodes.push(element.__data__))
    const bounds = getNodeBounds(shownNodes)

    const nodeSpread = Math.max(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin)

    // Calculate scale to fit nodes in view with padding
    const padding = 50
    const scale = Math.min(
      (chartWidth - padding) / nodeSpread,
      (chartHeight - padding) / nodeSpread,
      1, // Don't zoom in beyond 1x
    )

    // Calculate center position
    const centerX = (bounds.xMin + bounds.xMax) / 2
    const centerY = (bounds.yMin + bounds.yMax) / 2
    const translateX = chartWidth / 2 - centerX * scale
    const translateY = chartHeight / 2 - centerY * scale

    // Apply transform with deltaX/deltaY offsets
    const finalTranslateX = translateX + (deltaX || 0)
    const finalTranslateY = translateY + (deltaY || 0)

    const container = select(chartRef.current).select('g')
    container.attr('transform', `translate(${finalTranslateX}, ${finalTranslateY}) scale(${scale})`)

    // Update zoom behavior's state to match the recenter transform
    const svg = select(chartRef.current)
    if (zoomBehaviorRef.current) {
      // Update the currentTransform tracking
      if (window.currentTransform) {
        window.currentTransform.x = finalTranslateX
        window.currentTransform.y = finalTranslateY
        window.currentTransform.k = scale
      }

      const recenterTransform = zoomIdentity.translate(finalTranslateX, finalTranslateY).scale(scale)
      svg.call(zoomBehaviorRef.current.transform, recenterTransform)
    }

    // Disable dynamic zooming after manual recenter
    if (window.userInteracting !== undefined) {
      window.userInteracting = true
      window.initialZooming = false
    }
  }, [nodes, props])

  // Generate tooltip HTML for network links
  const generateLinkTooltipHTML = useCallback(
    (d) => {
      // Use selected columns or fall back to auto-detected. An open group's member is in the member column.
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = d.source?.isMember
        ? nodeColumns.sourceColumnIndex
        : drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = d.target?.isMember
        ? nodeColumns.targetColumnIndex
        : drawnTargetColumnIndex ?? detected.targetColumnIndex
      const weightByCount = selectedWeightColumnIndex === NETWORK_WEIGHT_COUNT_SENTINEL
      const weightColumnIndex = weightByCount
        ? null
        : selectedWeightColumnIndex !== null && selectedWeightColumnIndex !== undefined
          ? selectedWeightColumnIndex
          : detected.weightColumnIndex

      const sourceColName =
        sourceColumnIndex !== -1 ? props.columns[sourceColumnIndex]?.display_name || 'Source' : 'Source'
      const targetColName =
        targetColumnIndex !== -1 ? props.columns[targetColumnIndex]?.display_name || 'Target' : 'Target'
      const weightColName = weightByCount
        ? 'Count'
        : weightColumnIndex !== -1 && weightColumnIndex !== null
          ? props.columns[weightColumnIndex]?.display_name || 'Amount'
          : 'Amount'

      const formattingConfig = props.dataFormatting || getAutoQLConfig(props.autoQLConfig)?.dataFormatting
      const weightColumn =
        weightColumnIndex !== -1 && weightColumnIndex !== null ? props.columns[weightColumnIndex] : null
      const formattedWeight = weightByCount
        ? new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', {
            maximumFractionDigits: 0,
          }).format(Number(d.weight || 0))
        : weightColumn
          ? formatElement({
              element: d.weight || 0,
              column: weightColumn,
              config: formattingConfig,
            })
          : new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', {
              maximumFractionDigits: 4,
            }).format(Number(d.weight || 0))

      return `
       <div>
         <strong>Relationship:</strong><br/>
         ${d.source.name} → ${d.target.name}<br/>
         <br/>
         <strong>Column Mapping:</strong><br/>
         ${sourceColName} → ${targetColName}<br/>
         <br/>
         <strong>Weight Details:</strong><br/>
         Total ${weightColName}: ${formattedWeight}<br/>
         Category: ${d.weight_category}<br/>
         Type: ${d.edge_type.replace(/_/g, ' ')}
       </div>
     `
    },
    [
      props.columns,
      props.dataFormatting,
      props.autoQLConfig,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      nodeColumns,
      selectedWeightColumnIndex,
    ],
  )

  // Generate tooltip HTML for network nodes
  const generateNodeTooltipHTML = useCallback(
    (d) => {
      // Get column info for proper formatting and labels - use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = d?.isMember
        ? nodeColumns.sourceColumnIndex
        : drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = d?.isMember
        ? nodeColumns.targetColumnIndex
        : drawnTargetColumnIndex ?? detected.targetColumnIndex
      const weightByCount = selectedWeightColumnIndex === NETWORK_WEIGHT_COUNT_SENTINEL
      const weightColumnIndex = weightByCount
        ? null
        : selectedWeightColumnIndex !== null && selectedWeightColumnIndex !== undefined
          ? selectedWeightColumnIndex
          : detected.weightColumnIndex

      const sourceColumn = sourceColumnIndex !== -1 ? props.columns[sourceColumnIndex] : null
      const targetColumn = targetColumnIndex !== -1 ? props.columns[targetColumnIndex] : null
      const weightColumn =
        weightColumnIndex !== -1 && weightColumnIndex !== null ? props.columns[weightColumnIndex] : null

      const formattingConfig = props.dataFormatting || getAutoQLConfig(props.autoQLConfig)?.dataFormatting
      const countFmt = new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', {
        maximumFractionDigits: 0,
      })
      const formattedAmountSent = weightByCount
        ? countFmt.format(Number(d.amountSent || 0))
        : weightColumn
          ? formatElement({
              element: d.amountSent || 0,
              column: weightColumn,
              config: formattingConfig,
            })
          : new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', {
              maximumFractionDigits: 4,
            }).format(Number(d.amountSent || 0))

      const formattedAmountReceived = weightByCount
        ? countFmt.format(Number(d.amountReceived || 0))
        : weightColumn
          ? formatElement({
              element: d.amountReceived || 0,
              column: weightColumn,
              config: formattingConfig,
            })
          : new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', {
              maximumFractionDigits: 4,
            }).format(Number(d.amountReceived || 0))

      const weightColumnName = weightColumn?.display_name || 'Amount'
      const senderColumnName = sourceColumn?.display_name || 'Sender'
      const receiverColumnName = targetColumn?.display_name || 'Receiver'
      const senderLabel = senderColumnName
      const receiverLabel = receiverColumnName

      // A group says how many of the network's own nodes it holds. Not named for the node column ("Wallets"):
      // its name can't be made plural in every language.
      const memberCount = d?.isMember ? undefined : groupMembership?.members.get(d?.id)?.size
      const membersLine = memberCount > 1 ? `${countFmt.format(memberCount)} members<br/>` : ''

      let tooltipContent = `
       <div>
         <strong>${d?.name || 'Unknown'}</strong><br/>
         ${membersLine}<br/>
         <strong>Roles:</strong><br/>
         ${d?.isSender ? `✓ ${senderLabel}` : `✗ ${senderLabel}`}<br/>
         ${d?.isReceiver ? `✓ ${receiverLabel}` : `✗ ${receiverLabel}`}<br/>
         <br/>
      `

      // Add amount sent if node is a sender
      if (d?.isSender && d?.amountSent > 0) {
        tooltipContent += weightByCount
          ? `<strong>Total records (${senderColumnName}):</strong><br/>
         ${formattedAmountSent}<br/>
         <br/>`
          : `<strong>Total ${weightColumnName} (${senderColumnName}):</strong><br/>
         ${formattedAmountSent}<br/>
         <br/>`
      }

      // Add amount received if node is a receiver
      if (d?.isReceiver && d?.amountReceived > 0) {
        tooltipContent += weightByCount
          ? `<strong>Total records (${receiverColumnName}):</strong><br/>
         ${formattedAmountReceived}<br/>
         <br/>`
          : `<strong>Total ${weightColumnName} (${receiverColumnName}):</strong><br/>
         ${formattedAmountReceived}<br/>
         <br/>`
      }

      tooltipContent += `<strong>Network Stats:</strong><br/>
         Unique Connections: ${d?.connections || 0}<br/>
         Total Records: ${d?.totalTransfers || 0}
       </div>
     `

      return tooltipContent
    },
    [
      props.columns,
      props.dataFormatting,
      props.autoQLConfig,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      nodeColumns,
      selectedWeightColumnIndex,
      groupMembership,
    ],
  )

  // Process network data from tabular data. With groups open (`open`, see getDrawnEnd), an end in an open group
  // is drawn as its member, which knows its group.
  const processNetworkData = useCallback((data, columns, sourceColIndex, targetColIndex, weightColIndex, open) => {
    if (!data || !Array.isArray(data) || data.length === 0) {
      return { nodes: [], links: [] }
    }

    // Use provided column indices or fall back to auto-detection
    let sourceColumnIndex = sourceColIndex
    let targetColumnIndex = targetColIndex

    if (
      sourceColumnIndex === null ||
      sourceColumnIndex === undefined ||
      targetColumnIndex === null ||
      targetColumnIndex === undefined
    ) {
      const detected = findNetworkColumns(columns)
      sourceColumnIndex = sourceColumnIndex ?? detected.sourceColumnIndex
      targetColumnIndex = targetColumnIndex ?? detected.targetColumnIndex
    }

    // Get weight column index (prefer provided selection, otherwise auto-detect).
    // `weightColIndex === NETWORK_WEIGHT_COUNT_SENTINEL` weights each row as 1 (same as aggregated edge count).
    const countAsWeight = weightColIndex === NETWORK_WEIGHT_COUNT_SENTINEL
    let weightColumnIndex = weightColIndex
    if (countAsWeight) {
      weightColumnIndex = null
    } else if (weightColumnIndex === null || weightColumnIndex === undefined) {
      const { weightColumnIndex: autoDetectedWeightColumnIndex } = findNetworkColumns(columns)
      weightColumnIndex = autoDetectedWeightColumnIndex
    }

    if (sourceColumnIndex === -1 || targetColumnIndex === -1) {
      return { nodes: [], links: [] }
    }

    // Create nodes and links from data with aggregation to remove duplicates
    const nodeMap = new Map()
    const linkMap = new Map() // Use Map to aggregate duplicate edges
    const connectionCounts = new Map()
    const nodeRoles = new Map() // Track actual roles nodes play in the data

    data.forEach((row, index) => {
      const sourceGroup = formatNodeName(row[sourceColumnIndex])
      const targetGroup = formatNodeName(row[targetColumnIndex])
      const sourceIsMember = !!open?.groups.has(sourceGroup)
      const targetIsMember = !!open?.groups.has(targetGroup)
      const source = getDrawnEnd(row, sourceGroup, 'source', open)
      const target = getDrawnEnd(row, targetGroup, 'target', open)
      // A drawn link keeps a weight of at least 1 for a zero amount, so it still shows
      const weight = countAsWeight ? 1 : getRowWeight(row, weightColumnIndex) || 1

      // Track roles
      if (!nodeRoles.has(source)) {
        nodeRoles.set(source, { isSender: false, isReceiver: false })
      }
      if (!nodeRoles.has(target)) {
        nodeRoles.set(target, { isSender: false, isReceiver: false })
      }

      // Mark source as sender and target as receiver
      nodeRoles.get(source).isSender = true
      nodeRoles.get(target).isReceiver = true

      // Store raw values for drilldown filtering (exact values from data, no formatting)
      const rawSourceValue = sourceIsMember ? row[open.sourceColumnIndex] : row[sourceColumnIndex]
      const rawTargetValue = targetIsMember ? row[open.targetColumnIndex] : row[targetColumnIndex]

      // Add source node
      if (!nodeMap.has(source)) {
        nodeMap.set(source, {
          id: source,
          name: source,
          rawValue: rawSourceValue, // Store raw value for exact filter matching
          connections: 0,
          totalTransfers: 0,
          amountSent: 0,
          amountReceived: 0,
          isSender: false, // Will be updated based on actual data
          ...(sourceIsMember && { isMember: true, group: sourceGroup, name: formatNodeName(rawSourceValue) }),
        })
        connectionCounts.set(source, new Set())
      }

      // Add target node
      if (!nodeMap.has(target)) {
        nodeMap.set(target, {
          id: target,
          name: target,
          rawValue: rawTargetValue, // Store raw value for exact filter matching
          connections: 0,
          totalTransfers: 0,
          amountSent: 0,
          amountReceived: 0,
          isSender: false, // Will be updated based on actual data
          ...(targetIsMember && { isMember: true, group: targetGroup, name: formatNodeName(rawTargetValue) }),
        })
        connectionCounts.set(target, new Set())
      }

      // Count unique connections
      connectionCounts.get(source).add(target)
      connectionCounts.get(target).add(source)

      // Aggregate duplicate edges by combining weights
      const edgeKey = `${source}->${target}`
      if (linkMap.has(edgeKey)) {
        // Aggregate weights for duplicate edges
        linkMap.get(edgeKey).weight += weight
        linkMap.get(edgeKey).count += 1
      } else {
        // Store raw values for drilldown filtering (exact values from data, no formatting)
        const sourceNode = nodeMap.get(source)
        const targetNode = nodeMap.get(target)
        const sourceRole = nodeRoles.get(source)
        const targetRole = nodeRoles.get(target)
        linkMap.set(edgeKey, {
          source,
          target,
          sourceRawValue: sourceNode?.rawValue, // Store raw value for exact filter matching
          targetRawValue: targetNode?.rawValue, // Store raw value for exact filter matching
          weight,
          count: 1,
          weight_category: getWeightCategory(weight),
          edge_type: getEdgeType(source, target, sourceRole, targetRole),
        })
      }

      // Track amount sent per node
      nodeMap.get(source).amountSent += weight

      // Track amount received per node
      nodeMap.get(target).amountReceived += weight

      // Track total transfers (count of individual transactions)
      nodeMap.get(source).totalTransfers += 1
      nodeMap.get(target).totalTransfers += 1
    })

    // Set final connection counts and roles based on actual data
    nodeMap.forEach((node, nodeId) => {
      node.connections = connectionCounts.get(nodeId).size
      const roles = nodeRoles.get(nodeId)
      if (roles) {
        node.isSender = roles.isSender
        node.isReceiver = roles.isReceiver
      }
    })

    const nodes = Array.from(nodeMap.values())
    const links = Array.from(linkMap.values())

    return { nodes, links }
  }, [])

  // Drills down into a node, from the transfers panel (a click focuses it). A group drills down on its group
  // column, and an open group's member on its own column.
  const drillDownNode = useCallback(
    (event, nodeData) => {
      // Validate nodeData
      if (!nodeData || !nodeData.id) {
        return
      }

      if (!props.onChartClick) {
        return
      }

      // Use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = nodeData.isMember
        ? nodeColumns.sourceColumnIndex
        : drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = nodeData.isMember
        ? nodeColumns.targetColumnIndex
        : drawnTargetColumnIndex ?? detected.targetColumnIndex

      if (sourceColumnIndex === -1 || targetColumnIndex === -1) {
        return
      }

      // Use the raw value stored in the node data (exact value from original data, no formatting)
      // This ensures the filter matches exactly with the database values
      const rawNodeValue = nodeData.rawValue

      if (rawNodeValue === null || rawNodeValue === undefined) {
        console.warn('[ChataNetworkGraph] handleNodeClick: node missing rawValue', {
          nodeId: nodeData.id,
          nodeData,
        })
        return
      }

      // Special case: node is both sender and receiver - use OR filter
      if (nodeData.isSender && nodeData.isReceiver) {
        const period = getPeriod()
        // Create two rows: one for source column, one for target column
        const sourceRow = new Array(props.columns.length).fill(null)
        sourceRow[sourceColumnIndex] = rawNodeValue

        const targetRow = new Array(props.columns.length).fill(null)
        targetRow[targetColumnIndex] = rawNodeValue

        // Pass filters with OR flag to indicate they should be combined with OR logic
        props.onChartClick({
          stringColumnIndices: [sourceColumnIndex, targetColumnIndex],
          rows: [sourceRow, targetRow],
          columns: props.columns,
          activeKey: `node-${nodeData.id}`,
          useOrLogic: true, // Flag to indicate OR logic should be used
          // The OR filter runs on the rows already loaded, so while a period is shown it's limited to the period
          // there, as it can be for any period (even one the backend can't filter on, eg. a running total over a
          // number column)
          ...(period ? { period } : {}),
        })
        return
      }

      const periodFilter = getPeriodFilter()
      if (periodFilter === false) {
        return
      }

      // Determine which column to use based on node role
      let stringColumnIndex = -1
      if (nodeData.isSender && !nodeData.isReceiver) {
        // Node is only a sender - filter by source column
        stringColumnIndex = sourceColumnIndex
      } else if (nodeData.isReceiver && !nodeData.isSender) {
        // Node is only a receiver - filter by target column
        stringColumnIndex = targetColumnIndex
      }

      if (stringColumnIndex === -1) {
        return
      }

      // Create a row with the exact raw node value at the correct column index
      // No formatting, no trimming - use the exact value from the original data
      const row = new Array(props.columns.length).fill(null)
      row[stringColumnIndex] = rawNodeValue

      // While a period is shown, filter on the node and the period together
      if (periodFilter) {
        props.onChartClick({
          stringColumnIndices: [stringColumnIndex],
          rows: [row],
          columns: props.columns,
          extraFilters: [periodFilter],
          activeKey: `node-${nodeData.id}`,
        })
        return
      }

      // Use standard onChartClick pattern
      props.onChartClick({
        row,
        columnIndex: stringColumnIndex,
        columns: props.columns,
        stringColumnIndex,
        activeKey: `node-${nodeData.id}`,
      })
    },
    [props.columns, props.onChartClick, props.data, drawnSourceColumnIndex, drawnTargetColumnIndex, nodeColumns],
  )

  // Drills down into a link, from the transfers panel (a click focuses it). Each end is on its group column, or
  // an open group's member on its own column.
  const drillDownLink = useCallback(
    (event, linkData) => {
      if (!props.onChartClick) {
        return
      }

      // Use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = linkData.source?.isMember
        ? nodeColumns.sourceColumnIndex
        : drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = linkData.target?.isMember
        ? nodeColumns.targetColumnIndex
        : drawnTargetColumnIndex ?? detected.targetColumnIndex

      if (sourceColumnIndex === -1 || targetColumnIndex === -1) {
        return
      }

      const sourceValue = typeof linkData.source === 'object' ? linkData.source.id : linkData.source
      const targetValue = typeof linkData.target === 'object' ? linkData.target.id : linkData.target

      // Use the raw values stored in the link data (exact values from original data, no formatting)
      // This ensures the filter matches exactly with the database values
      const sourceNode = typeof linkData.source === 'object' ? linkData.source : null
      const targetNode = typeof linkData.target === 'object' ? linkData.target : null

      const rawSourceValue = sourceNode?.rawValue || linkData.sourceRawValue
      const rawTargetValue = targetNode?.rawValue || linkData.targetRawValue

      if (
        rawSourceValue === null ||
        rawSourceValue === undefined ||
        rawTargetValue === null ||
        rawTargetValue === undefined
      ) {
        console.warn('[ChataNetworkGraph] handleLinkClick: missing raw values', {
          sourceValue,
          targetValue,
          sourceNode,
          targetNode,
          linkData,
        })
        return
      }

      const periodFilter = getPeriodFilter()
      if (periodFilter === false) {
        return
      }

      // Create rows with the exact raw values at the correct column indices
      // No formatting, no trimming - use the exact values from the original data
      const sourceRowForFilter = new Array(props.columns.length).fill(null)
      sourceRowForFilter[sourceColumnIndex] = rawSourceValue

      const targetRowForFilter = new Array(props.columns.length).fill(null)
      targetRowForFilter[targetColumnIndex] = rawTargetValue

      props.onChartClick({
        stringColumnIndices: [sourceColumnIndex, targetColumnIndex],
        rows: [sourceRowForFilter, targetRowForFilter],
        columns: props.columns,
        // While a period is shown, the drilldown is limited to it
        extraFilters: periodFilter ? [periodFilter] : undefined,
        activeKey: `link-${sourceValue}-${targetValue}`,
      })
    },
    [props.columns, props.onChartClick, props.data, drawnSourceColumnIndex, drawnTargetColumnIndex, nodeColumns],
  )

  // A click focuses a node or link, and a second click on a focused group opens it into its members. d3's
  // handlers are made when the graph is built, so they reach these through a ref.
  const focusRef = useRef(null)
  focusRef.current = focus
  // Each open group as it was drawn closed, to focus it again when it's closed from one of its members
  const groupDatumsRef = useRef(new Map())
  const closeDropdowns = () => {
    setShowFilterDropdown(false)
    setShowSourceDropdown(false)
    setShowTargetDropdown(false)
    setShowAmountDropdown(false)
  }
  // Opening or closing a group moves nothing else, so the layout stops where it is
  const stopLayout = () => {
    simulationRef.current?.stop()
    window.initialZooming = false
    settleLayout()
  }
  // Once the layout stops, the period shown can draw what's outside the drawn graph around it
  const settleLayout = () => {
    if (!layoutSettledRef.current) {
      layoutSettledRef.current = true
      applyReplayRef.current?.()
    }
    // Labelled once the nodes stop (again after a drag, when the layout stops moving them)
    nodeLabelsRef.current?.place()
  }
  const settleLayoutRef = useRef(settleLayout)
  settleLayoutRef.current = settleLayout
  const isGroupNode = (d) => !!d && !d.isMember && groupMembership?.members.get(d.id)?.size > 1
  // One group is open at a time (or the two ends of a link between groups): opening others closes it
  const openGroupsOf = (datums) => {
    stopLayout()
    datums.forEach((d) => groupDatumsRef.current.set(d.id, d))
    setOpenGroupsState({ groupBy, groups: new Set(datums.map((d) => d.id)) })
  }
  const closeGroups = (ids) => {
    stopLayout()
    const groups = new Set(openGroups)
    ids.forEach((id) => groups.delete(id))
    setOpenGroupsState({ groupBy, groups })
    // Focus on one of their members, or a link of one, moves to the group
    const current = focusRef.current
    const datum = current?.datum
    ids.forEach((id) => {
      const isInGroup = (end) => !!end?.isMember && end.group === id
      const isInFocus =
        current?.kind === 'node' ? isInGroup(datum) : isInGroup(datum?.source) || isInGroup(datum?.target)
      if (current && isInFocus) {
        const groupDatum = groupDatumsRef.current.get(id)
        setFocus(groupDatum ? { kind: 'node', id, datum: groupDatum } : null)
      }
    })
  }
  const closeGroup = (id) => closeGroups([id])
  const focusNode = (d) => {
    closeDropdowns()
    setPanelClosed(false)
    if (!d?.id) {
      return
    }
    const current = focusRef.current
    // A group opens on the click that focuses it
    if (isGroupNode(d) && !openGroups.has(d.id)) {
      openGroupsOf([d])
    } else if (current?.kind === 'node' && current.id === d.id) {
      return
    }
    setFocus({ kind: 'node', id: d.id, datum: d })
  }
  // A link between two groups opens both, so the panel lists the transfers between their members
  const focusLink = (d) => {
    closeDropdowns()
    setPanelClosed(false)
    const opened = isGroupNode(d.source) && isGroupNode(d.target) ? [d.source, d.target] : null
    if (opened) {
      openGroupsOf(opened)
    }
    setFocus({
      kind: 'link',
      source: d.source.id,
      target: d.target.id,
      datum: d,
      ...(opened ? { opened: opened.map((end) => end.id) } : {}),
    })
  }
  const focusHandlersRef = useRef(null)
  focusHandlersRef.current = { focusNode, focusLink, closeGroup, clearFocus: () => setFocus(null) }

  // Helper functions
  const getWeightCategory = useCallback((weight) => {
    if (weight > 1000) return 'large'
    if (weight > 100) return 'medium'
    return 'small'
  }, [])

  const getEdgeType = useCallback((source, target, sourceRole, targetRole) => {
    // Use actual node roles from the data instead of keyword matching
    if (sourceRole?.isSender && targetRole?.isSender) return 'sender-to-sender'
    if (sourceRole?.isSender && targetRole?.isReceiver) return 'sender-to-receiver'
    if (sourceRole?.isReceiver && targetRole?.isReceiver) return 'receiver-to-receiver'
    return 'standard'
  }, [])

  // Size nodes by total weight through the node (out + in). With weight 1 per row this equals
  // `totalTransfers` and matches "Total Records" in the tooltip; `amountSent` alone shrinks receivers.
  const getNodeMagnitude = useCallback((d) => {
    return (d?.amountSent || 0) + (d?.amountReceived || 0)
  }, [])

  const getNodeRadius = useCallback(
    (d) => {
      const scaleFn = radiusScaleRef.current
      try {
        // An open group's members can be much smaller than the groups the sizes were set by
        return Math.max(d?.isMember ? 4 : 2, scaleFn(getNodeMagnitude(d)))
      } catch (e) {
        return 6
      }
    },
    [getNodeMagnitude],
  )

  const getNodeColor = useCallback((d) => {
    // Add null check
    if (!d) return '#28A745'
    // Nodes that are both sender and receiver get blue color
    if (d.isSender && d.isReceiver) return '#28A8E0' // Blue for both sender and receiver
    if (d.isSender) return '#DC3545' // Red for sender only
    return '#28A745' // Green for other nodes (receivers)
  }, [])

  // Every node and link in the rows played over, drawn the way the graph draws them: what the period shown can
  // draw outside the drawn graph, and how many transfers each link has (fewer is rarer). Only while playing.
  const replayNetwork = useMemo(() => {
    if (!animation.isActive) {
      return null
    }
    const { nodes: allNodes, links: allLinks } = processNetworkData(
      replayRows,
      props.columns,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      selectedWeightColumnIndex,
      drawnColumns.openGroups,
    )
    return {
      nodes: new Map(allNodes.map((d) => [d.id, d])),
      links: new Map(allLinks.map((d) => [getLinkKey(d.source, d.target), d])),
      nodeIds: allNodes.map((d) => d.id),
      linkList: allLinks,
    }
  }, [
    animation.isActive,
    replayRows,
    props.columns,
    drawnSourceColumnIndex,
    drawnTargetColumnIndex,
    selectedWeightColumnIndex,
    drawnColumns,
    processNetworkData,
  ])
  const replayNetworkRef = useRef(replayNetwork)
  replayNetworkRef.current = replayNetwork
  // How many transfers a link has in all of the rows: the fewer, the rarer
  const getLinkCount = (key) => replayNetwork?.links.get(key)?.count

  // What the period shown draws (see networkBudget.js): playing, its 500 rarest links, so each period draws
  // quickly; paused on it, all of them, up to 3,000. The drawn graph's own links count toward these.
  const replayBudget = useMemo(() => {
    if (!replay) {
      return null
    }
    const max = animation.isPlaying ? MAX_PLAYING_LINKS : MAX_PAUSED_LINKS
    return getBudgetedLinks(replay.shown.links, max, getLinkCount)
  }, [replay, replayNetwork, animation.isPlaying])

  // Track drag state to distinguish clicks from drags
  const dragStateRef = useRef({ isDragging: false, startPos: null, nodeData: null })

  // Drag event handlers
  const dragstarted = useCallback((event, d) => {
    // Track drag start position and node data
    dragStateRef.current = {
      isDragging: false,
      startPos: { x: event.x, y: event.y },
      nodeData: d,
    }

    // Disable dynamic zooming when user starts dragging
    if (window.userInteracting !== undefined) {
      window.userInteracting = true
      window.initialZooming = false
    }

    // Disable all tooltips during drag (only remove tooltip-id, keep HTML to avoid regeneration)
    const svg = select(chartRef.current)
    svg.selectAll('[data-tooltip-id]').attr('data-tooltip-id', null).style('pointer-events', 'none')

    d.fx = d.x
    d.fy = d.y
  }, [])

  const dragged = useCallback((event, d) => {
    // Check if mouse moved more than 5 pixels (indicating a drag, not a click)
    if (dragStateRef.current.startPos) {
      const moveDistance = Math.sqrt(
        Math.pow(event.x - dragStateRef.current.startPos.x, 2) + Math.pow(event.y - dragStateRef.current.startPos.y, 2),
      )
      // The layout only runs again once the node is really dragged: a click (to focus it) moves nothing
      if (moveDistance > 5 && !dragStateRef.current.isDragging) {
        dragStateRef.current.isDragging = true
        simulationRef.current?.alphaTarget(0.4).restart()
        // The labels would be left behind while the nodes move: they're placed again when the layout stops
        nodeLabelsRef.current?.clear()
      }
    }
    d.fx = event.x
    d.fy = event.y
  }, [])

  const dragended = useCallback(
    (event, d) => {
      if (!event.active) simulationRef.current?.alphaTarget(0)

      // Use the node data from the event (d) instead of dragStateRef
      // If this was a click (not a drag), trigger drilldown
      if (!dragStateRef.current.isDragging && d && d.id) {
        // Stop event propagation to prevent link click handlers from firing
        if (event.sourceEvent) {
          event.sourceEvent.stopPropagation()
        }
        // Use setTimeout to ensure this happens after drag handlers complete
        setTimeout(() => {
          focusHandlersRef.current?.focusNode(d)
        }, 0)
      }

      // Reset drag state
      dragStateRef.current = { isDragging: false, startPos: null, nodeData: null }

      // Re-enable all tooltips after drag (restore tooltip-id, HTML was preserved)
      const svg = select(chartRef.current)
      svg.selectAll('.node').attr('data-tooltip-id', props.chartTooltipID).style('pointer-events', 'all')
      svg.selectAll('.link.hover-layer').attr('data-tooltip-id', props.chartTooltipID).style('pointer-events', 'all')
      svg
        .selectAll('.network-open-group-hit')
        .attr('data-tooltip-id', props.chartTooltipID)
        .style('pointer-events', 'stroke')

      // Mark user interaction complete so future auto-stop applies only to initial animation
      if (window.userInteracting !== undefined) {
        window.userInteracting = false
      }
    },
    [props.chartTooltipID],
  )

  // Function to calculate initial scale based on node count and available space
  const calculateInitialScale = useCallback((nodes, links, width, height) => {
    if (!nodes.length) return 1

    // Estimate the space needed based on node count and connections
    const nodeCount = nodes.length
    const linkCount = links.length

    // Calculate estimated radius needed for the network (more conservative)
    const estimatedRadius = Math.sqrt(nodeCount) * 40 + linkCount * 3 // Reduced multipliers

    // Calculate scale needed to fit in viewport
    const availableRadius = Math.min(width, height) * 0.35 // Reduced from 0.4
    const scale = Math.min(availableRadius / estimatedRadius, 1)

    return Math.max(scale, 0.4) // Increased minimum scale from 0.3
  }, [])

  // Create boundary force to keep nodes within chart bounds
  const createBoundaryForce = useCallback(
    (width, height) => {
      const padding = 30 // Increased padding

      return (alpha) => {
        nodes.forEach((d) => {
          const radius = getNodeRadius(d)
          const minX = padding + radius
          const maxX = width - padding - radius
          const minY = padding + radius
          const maxY = height - padding - radius

          // Keep nodes within horizontal bounds
          if (d.x < minX) {
            d.x = minX
            d.vx = 0
          } else if (d.x > maxX) {
            d.x = maxX
            d.vx = 0
          }

          // Keep nodes within vertical bounds
          if (d.y < minY) {
            d.y = minY
            d.vy = 0
          } else if (d.y > maxY) {
            d.y = maxY
            d.vy = 0
          }
        })
      }
    },
    [getNodeRadius],
  )

  // Whether a node is shown by the Senders / Receivers / Both filter
  const isShownByRole = (d) => {
    if (!d) return false
    if (d.isSender && d.isReceiver) return showBoth
    if (d.isSender) return showSenders
    if (d.isReceiver) return showReceivers
    return false
  }
  const isShownByRoleRef = useRef(isShownByRole)
  isShownByRoleRef.current = isShownByRole

  // Update visibility of nodes and links based on filters without recreating. Not a dependency of the build:
  // the filters only hide and show, nothing is drawn again or moves.
  const updateVisibility = useCallback(() => {
    if (!nodeSelectionRef.current || !linkSelectionRef.current) {
      return
    }

    const visibleNodeIds = new Set()
    const svg = select(chartRef.current)

    // Update node visibility (the drawn graph's, and any drawn for the period shown)
    svg.selectAll('circle.node').each(function (d) {
      // Add null check
      if (!d) return
      const shouldShow = isShownByRoleRef.current(d)

      const nodeElement = select(this)
      if (shouldShow) {
        nodeElement.style('display', null)
        visibleNodeIds.add(d.id)
      } else {
        nodeElement.style('display', 'none')
      }
      // A group's ring and count go with it
      this.groupDecorations?.forEach((element) => {
        element.style.display = shouldShow ? '' : 'none'
      })
    })

    // Update link visibility (both hover layer and visible links)
    svg.selectAll('line.link').each(function (d) {
      const sourceId = typeof d.source === 'object' ? d.source.id : d.source
      const targetId = typeof d.target === 'object' ? d.target.id : d.target
      const shouldShow = visibleNodeIds.has(sourceId) && visibleNodeIds.has(targetId)

      const linkElement = select(this)
      if (shouldShow) {
        linkElement.style('display', null)
      } else {
        linkElement.style('display', 'none')
      }
    })

    // Don't restart simulation - just hide/show nodes to keep them still
    // Hidden nodes give up their labels, and shown ones may take them
    nodeLabelsRef.current?.place()
  }, [showSenders, showReceivers, showBoth])
  updateVisibilityRef.current = updateVisibility

  // Create network visualization
  const createNetworkVisualization = useCallback(() => {
    const { height, width, deltaX, deltaY, innerHeight, innerWidth } = props

    if (!nodes.length || !links.length) {
      return
    }

    // Use requestAnimationFrame to ensure DOM is ready (like pie chart). Kept, so it can be cancelled if
    // the filters leave nothing to draw before it runs.
    cancelAnimationFrame(drawFrameRef.current)
    drawFrameRef.current = requestAnimationFrame(() => {
      // Remove any existing visualization
      destroyVisualization()

      // Get our SVG element
      const svgElement = chartRef.current
      if (!svgElement) {
        return
      }

      const svg = select(svgElement)
      // Drawn again only to open or close groups: the nodes have their places, and the view stays as it is
      const keepLayout = keepLayoutRef.current
      keepLayoutRef.current = false
      const previousTransform = zoomTransform(svgElement)

      // Create container for links and nodes with zoom support
      const container = svg.append('g')
      // An open group's dashed ring, under everything else so its members and links stay clickable
      const openGroupLayer = container.append('g').attr('class', 'network-open-groups')

      // Add arrow definitions for directed edges
      // Get computed CSS value for PNG export (CSS variables don't work in PNG)
      // Get from document root to ensure we have the computed value
      const getComputedCSSValue = (cssVar) => {
        const root = document.documentElement
        const computed = window.getComputedStyle(root)
        const value = computed.getPropertyValue(cssVar).trim()
        return value || '#999999' // Fallback color if CSS variable not found
      }
      const linkColor = getComputedCSSValue('--react-autoql-text-color-placeholder')

      const marker = svg
        .append('defs')
        .append('marker')
        .attr('id', 'arrowhead')
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 10)
        .attr('refY', 0)
        .attr('markerWidth', 6)
        .attr('markerHeight', 6)
        .attr('orient', 'auto')

      marker
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('class', 'network-link-arrowhead')
        .attr('fill', linkColor) // Attribute for PNG export
        .style('stroke', 'none')

      // A link's arrowhead isn't dimmed with its stroke, so a dimmed link (out of focus) points to a dimmed one
      const dimmedMarker = svg
        .select('defs')
        .append('marker')
        .attr('id', 'arrowhead-unfocused')
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 10)
        .attr('refY', 0)
        .attr('markerWidth', 6)
        .attr('markerHeight', 6)
        .attr('orient', 'auto')
      dimmedMarker
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('class', 'network-link-arrowhead')
        .attr('fill', linkColor) // Attribute for PNG export
        .attr('fill-opacity', FOCUS_DIMMED_OPACITY)
        .style('stroke', 'none')

      // Add zoom behavior
      let isProgrammaticZoom = false // Flag to track programmatic zoom updates
      let currentTransform = keepLayout
        ? { x: previousTransform.x, y: previousTransform.y, k: previousTransform.k }
        : { x: deltaX || 0, y: deltaY || 0, k: 1.0 } // Track current transform for smooth interpolation
      const zoomBehavior = zoom()

      // Ensure nodes have minimum visual size of 1px radius, and links a minimum visual stroke width of 0.5px:
      // visual size = actual size * zoomScale, so below the minimum the actual size is minimum / zoomScale
      const minVisualRadius = 1.0
      const minVisualStrokeWidth = 0.5
      // Below this zoom some node or link would be too small to see (worked out once the nodes are sized)
      let minSizeScale = Infinity
      // The zoom the nodes and links were last sized for, and the frame that will size them next
      let sizedScale = 1
      let sizeFrame = null
      const sizeForZoom = (zoomScale) => {
        sizedScale = zoomScale
        if (nodeSelectionRef.current) {
          nodeSelectionRef.current.attr('r', (d) => {
            const originalRadius = d.originalRadius || getNodeRadius(d)
            return originalRadius * zoomScale < minVisualRadius ? minVisualRadius / zoomScale : originalRadius
          })
          groupRings?.attr('r', (d) => getGroupRingRadius(d, zoomScale))
        }
        if (linkSelectionRef.current) {
          linkSelectionRef.current.style('stroke-width', (d) => {
            const originalStrokeWidth = d.originalStrokeWidth || 1
            return originalStrokeWidth * zoomScale < minVisualStrokeWidth
              ? `${minVisualStrokeWidth / zoomScale}px`
              : `${originalStrokeWidth}px`
          })
        }
      }

      // Group nodes: a thin second ring in the node's color, and how many members it has beside it, the same
      // size on screen at any zoom. The counts are drawn on screen rather than in the zoomed group, so they're
      // never scaled: placed for one zoom, moved as one while a gesture goes on, and placed again where it ends.
      let groupRings = null
      let groupCountsLayer = null
      let groupCounts = null
      // An open group that draws only its largest members says how many of them it draws
      let openGroupCounts = null
      // Each open group's collapse button, on its dotted circle's top left
      let openGroupButtons = null
      const getGroupCountsLayer = () => {
        if (!groupCountsLayer) {
          groupCountsLayer = svg.append('g').attr('class', 'network-group-counts').style('pointer-events', 'none')
        }
        return groupCountsLayer
      }
      let countsTransform = zoomIdentity
      const getGroupRingRadius = (d, zoomScale) =>
        (d.originalRadius * zoomScale < minVisualRadius ? minVisualRadius / zoomScale : d.originalRadius) +
        GROUP_RING_GAP
      // A group's count sits off its ring's top right, on screen
      const getCountRadius = (d, transform) =>
        Math.max(minVisualRadius, d.originalRadius * transform.k) + GROUP_RING_GAP
      const placeGroupCounts = (transform) => {
        if (!groupCountsLayer) {
          return
        }
        countsTransform = transform
        groupCountsLayer.attr('transform', null)
        groupCounts
          ?.attr('x', (d) => transform.applyX(d.x) + getCountRadius(d, transform) * 0.7 + 2)
          .attr('y', (d) => transform.applyY(d.y) - getCountRadius(d, transform) * 0.7)
        openGroupCounts
          ?.attr('x', (d) => transform.applyX(d.x) + d.r * transform.k * 0.7 + 2)
          .attr('y', (d) => transform.applyY(d.y) - d.r * transform.k * 0.7)
        openGroupButtons?.attr(
          'transform',
          (d) =>
            `translate(${transform.applyX(d.x) - d.r * transform.k * 0.7}, ${
              transform.applyY(d.y) - d.r * transform.k * 0.7
            })`,
        )
      }
      const moveGroupCounts = (transform) => {
        if (!groupCountsLayer) {
          return
        }
        const k = transform.k / countsTransform.k
        groupCountsLayer.attr(
          'transform',
          `translate(${transform.x - countsTransform.x * k}, ${transform.y - countsTransform.y * k}) scale(${k})`,
        )
      }

      // Node names, the same size on screen at any zoom: drawn on screen rather than in the zoomed group (never
      // scaled, so never `fontSize / k`), as the group counts are. Placed where a zoom ends and when what's drawn
      // changes, moved as one during a gesture, and only once the layout has stopped moving the nodes. Biggest
      // first, groups before anything else, and left out where they'd overlap (see placeNodeLabels). Not
      // interactive, so they never take a click from a node. The color is an attribute for the exported PNG; the
      // class keeps it in step with the theme in the browser.
      const nodeLabelLayer = svg.append('g').attr('class', 'network-node-labels').style('pointer-events', 'none')
      const labelColor = getThemeValue('text-color-primary') || linkColor
      let labelsTransform = zoomIdentity
      let labelledNodes = []
      const clearNodeLabels = () => {
        labelledNodes.forEach((element) => {
          element.label = null
        })
        labelledNodes = []
        nodeLabelLayer.attr('transform', null).selectAll('text').remove()
      }
      const placeNodeLabelsFor = (transform) => {
        if (!layoutSettledRef.current) {
          clearNodeLabels()
          return
        }
        labelsTransform = transform
        const candidates = []
        const elementsById = new Map()
        const addCandidate = (element) => {
          const d = element.__data__
          if (!d || element.style.display === 'none' || !Number.isFinite(d.x) || !Number.isFinite(d.y)) {
            return
          }
          elementsById.set(d.id, element)
          candidates.push({
            id: d.id,
            name: d.name ?? d.id,
            x: transform.applyX(d.x),
            y: transform.applyY(d.y),
            r: Math.max(minVisualRadius, (d.originalRadius || 0) * transform.k),
            size: d.originalRadius || 0,
            isGroup: !!element.groupDecorations,
          })
        }
        nodeElementsRef.current.forEach(addCandidate)
        extraElementsRef.current.nodes.forEach(addCandidate)
        const plotWidth = innerWidth || width
        const buttons = { left: plotWidth - LABEL_BUTTONS_WIDTH, top: 0, width: LABEL_BUTTONS_WIDTH }
        // The groups' member counts are drawn beside their nodes: labels keep clear of them too
        const obstacles = []
        const addCountBox = (element, x, y) => {
          if (element.style.display !== 'none') {
            obstacles.push(getGroupCountBox(x, y, element.textContent))
          }
        }
        groupCounts?.each(function (d) {
          const r = getCountRadius(d, transform)
          addCountBox(this, transform.applyX(d.x) + r * 0.7 + 2, transform.applyY(d.y) - r * 0.7)
        })
        openGroupCounts?.each(function (d) {
          const r = d.r * transform.k
          addCountBox(this, transform.applyX(d.x) + r * 0.7 + 2, transform.applyY(d.y) - r * 0.7)
        })
        const labels = placeNodeLabels(candidates, {
          width: plotWidth,
          height: innerHeight || height,
          reserved: [{ ...buttons, height: PLAY_BUTTON_Y + BUTTON_SIZE + 5 }, ...labelReservedRef.current],
          obstacles,
        })
        clearNodeLabels()
        nodeLabelLayer
          .selectAll('text')
          .data(labels)
          .enter()
          .append('text')
          .attr('class', (label) => `network-node-label${label.isGroup ? ' network-node-label-group' : ''}`)
          .attr('x', (label) => label.x)
          .attr('y', (label) => label.y)
          .attr('font-size', NODE_LABEL_FONT_SIZE)
          .attr('font-weight', (label) => (label.isGroup ? 600 : null))
          .attr('text-anchor', 'middle')
          .attr('fill', labelColor)
          .style('pointer-events', 'none')
          .text((label) => label.text)
          .each(function (label) {
            // Dimmed and faded as its node is now; from here on focus and playback change it with the node
            const node = elementsById.get(label.id)
            node.label = this
            labelledNodes.push(node)
            this.focusDimmed = !!node.focusDimmed
            if (node.focusDimmed) {
              this.setAttribute('fill-opacity', FOCUS_DIMMED_OPACITY)
              this.setAttribute('stroke-opacity', FOCUS_DIMMED_OPACITY)
            }
            this.replayOpacity = node.replayOpacity ?? 1
            if (this.replayOpacity !== 1) {
              this.setAttribute('opacity', this.replayOpacity)
            }
          })
      }
      const moveNodeLabels = (transform) => {
        if (!labelledNodes.length) {
          return
        }
        const k = transform.k / labelsTransform.k
        nodeLabelLayer.attr(
          'transform',
          `translate(${transform.x - labelsTransform.x * k}, ${transform.y - labelsTransform.y * k}) scale(${k})`,
        )
      }
      nodeLabelsRef.current = {
        place: () => placeNodeLabelsFor(zoomTransform(svgElement)),
        clear: clearNodeLabels,
      }

      // Store zoom behavior reference for recenter function
      zoomBehaviorRef.current = zoomBehavior
        .scaleExtent([0.001, 32]) // Allow zooming out/in much further to see all networks
        .filter((event) => {
          // Allow wheel, mouse, and touch events for zoom and pan (mobile support)
          return (
            event.type === 'wheel' ||
            event.type === 'mousedown' ||
            event.type === 'mousemove' ||
            event.type === 'touchstart' ||
            event.type === 'touchmove'
          )
        })
        .on('zoom', (event) => {
          // Only disable dynamic zooming if this is a user interaction, not a programmatic update
          if (!isProgrammaticZoom) {
            userInteracting = true
            initialZooming = false
            window.userInteracting = true
            window.initialZooming = false
          }

          // Update the current transform tracking
          currentTransform.x = event.transform.x
          currentTransform.y = event.transform.y
          currentTransform.k = event.transform.k

          // Simply apply the D3 zoom transform directly
          container.attr('transform', event.transform)

          // Nodes and links only need resizing when zoomed out far enough to be too small to see, or on the way
          // back from that, and then at most once a frame. Restyling every element on every pan and zoom step
          // is what made large graphs hard to move around. (The hover layer keeps its width on screen by itself.)
          const zoomScale = event.transform.k
          if (zoomScale < minSizeScale || sizedScale < minSizeScale) {
            cancelAnimationFrame(sizeFrame)
            sizeFrame = requestAnimationFrame(() => sizeForZoom(zoomScale))
          }

          // Group counts are drawn on screen, not in the zoomed group: they move with the gesture as one, and
          // are drawn again where it ends
          moveGroupCounts(event.transform)
          moveNodeLabels(event.transform)
        })
        .on('end.group-counts', (event) => placeGroupCounts(event.transform))
        .on('end.node-labels', (event) => placeNodeLabelsFor(event.transform))

      // Prevent scroll from bubbling to outer window
      svg
        .style('touch-action', 'none')
        .on('wheel', (event) => {
          event.preventDefault()
          event.stopPropagation()
        })
        .on('touchstart', (event) => {
          event.preventDefault()
        })
        .on('touchmove', (event) => {
          event.preventDefault()
        })
        .call(zoomBehavior)

      // Use inner dimensions for proper centering (like pie chart)
      const chartWidth = innerWidth || width
      const chartHeight = innerHeight || height
      const centerX = chartWidth / 2
      const centerY = chartHeight / 2

      // Create simulation
      const simulation = forceSimulation(nodes)
        .alpha(1) // start "hotter" so nodes move faster initially
        .alphaDecay(0.04) // cool faster to settle sooner
        .velocityDecay(0.2) // less friction than default (0.4) -> snappier motion
        .force(
          'link',
          forceLink(links)
            .id((d) => d.id)
            .distance(80)
            .strength(0.2),
        )
        .force('charge', forceManyBody().strength(-600))
        .force('center', forceCenter(centerX, centerY))
        .force(
          'collision',
          forceCollide()
            .radius((d) => getNodeRadius(d) * 1.2)
            .strength(1),
        )
        .force('boundary', createBoundaryForce(chartWidth, chartHeight))

      // Drawn again to open or close groups, the layout isn't run: every node is pinned where it is
      if (keepLayout) {
        simulation.stop()
      }
      simulationRef.current = simulation
      setSimulation(simulation)

      // Create links
      const linkGroup = container.append('g').attr('class', 'links')

      // Store original stroke width in link data
      links.forEach((d) => {
        d.originalStrokeWidth = 1
      })

      // Create invisible hover layer for easier hovering when zoomed out
      const hoverLinkSelection = linkGroup
        .selectAll('line.hover-layer')
        .data(links)
        .enter()
        .append('line')
        .attr('class', (d) => `link hover-layer ${d.edge_type}`)
        .style('stroke', 'transparent')
        .style('stroke-width', '8') // Thicker invisible stroke for easier hovering
        // 8px on screen at any zoom, without restyling every link as the zoom changes
        .attr('vector-effect', 'non-scaling-stroke')
        .style('pointer-events', 'all')
        .style('cursor', 'pointer')
        .style('outline', 'none')
        .attr('data-tooltip-id', props.chartTooltipID)
        .attr('data-tooltip-float', true)
        .on('pointerenter.tooltip', function (event, d) {
          writeTooltip(this, 'link', d)
        })
        .on('pointerleave.tooltip', clearHoveredTooltip)
        .on('click', function (event, d) {
          // Check if the click target is actually a node (nodes should take priority)
          const target = event.target
          // If the click target is a circle (node), don't handle the link click
          if (target.tagName === 'circle' || target.classList.contains('node')) {
            return
          }
          event.stopPropagation()
          focusHandlersRef.current?.focusLink(d)
        })

      // Create visible links on top
      const linkSelection = linkGroup
        .selectAll('line.visible-link')
        .data(links)
        .enter()
        .append('line')
        .attr('class', (d) => `link visible-link network-link ${d.edge_type}`)
        .attr('stroke', linkColor) // Attribute for PNG export
        .style('stroke-width', (d) => d.originalStrokeWidth)
        .style('outline', 'none')
        .style('pointer-events', 'none') // Let hover layer handle pointer events
        .attr('marker-end', 'url(#arrowhead)')

      linkSelectionRef.current = linkSelection
      linkElementsRef.current = new Map()
      linkSelection.each(function (d) {
        linkElementsRef.current.set(getLinkDatumKey(d), this)
      })
      // Links outside the drawn graph that the period shown draws, over the drawn ones
      const extraLinkLayer = linkGroup.append('g').attr('class', 'network-extra-links')

      // The dots that run along links while playing over time, over the links and under the nodes
      dotsLayerRef.current = container.append('g').attr('class', 'network-replay-dots')

      // Under the nodes, the group nodes' outer rings
      const groupRingLayer = container.append('g').attr('class', 'network-group-rings')

      // Create nodes
      const nodeGroup = container.append('g').attr('class', 'nodes')

      // Store original radius in node data
      nodes.forEach((d) => {
        d.originalRadius = getNodeRadius(d)
      })
      // A loop, not Math.min(...): see getNodeBounds
      minSizeScale = 0
      nodes.forEach((d) => {
        minSizeScale = Math.max(minSizeScale, minVisualRadius / d.originalRadius)
      })
      links.forEach((d) => {
        minSizeScale = Math.max(minSizeScale, minVisualStrokeWidth / (d.originalStrokeWidth || 1))
      })

      const nodeSelection = nodeGroup
        .selectAll('circle')
        .data(nodes)
        .enter()
        .append('circle')
        .attr('class', 'node')
        .attr('r', (d) => d.originalRadius)
        .style('fill', (d) => getNodeColor(d))
        .style('stroke', '#fff')
        .style('stroke-width', '1.5px')
        .style('cursor', (d) => {
          // Only show pointer cursor for nodes that can be clicked (not both sender and receiver)
          if (!d) return 'move'
          if (d.isSender && d.isReceiver) {
            return 'move'
          }
          return 'pointer'
        })
        .style('outline', 'none')
        .style('pointer-events', 'all')
        .attr('data-tooltip-id', props.chartTooltipID)
        .on('pointerenter.tooltip', function (event, d) {
          writeTooltip(this, 'node', d)
        })
        .on('pointerleave.tooltip', clearHoveredTooltip)
        .on('click', function (event, d) {
          // Stop propagation to prevent link clicks from firing
          event.stopPropagation()
        })
        .call(drag().on('start', dragstarted).on('drag', dragged).on('end', dragended))

      nodeSelectionRef.current = nodeSelection
      nodeElementsRef.current = new Map()
      nodeSelection.each(function (d) {
        nodeElementsRef.current.set(d.id, this)
      })
      // Nodes outside the drawn graph that the period shown draws. Drawn only once the layout has settled
      // (straight away when it isn't run, opening or closing a group), as their places are worked out from it.
      const extraNodeLayer = nodeGroup.append('g').attr('class', 'network-extra-nodes')
      extraLayersRef.current = { links: extraLinkLayer, nodes: extraNodeLayer, linkColor }
      extraElementsRef.current = { links: new Map(), nodes: new Map() }
      setExtraNodeCount(0)
      layoutSettledRef.current = keepLayout

      // A node standing for more than one of the network's own nodes (eg. an organization's wallets) has a
      // second, thin ring and its member count. The ring is in the node's role color; the count's color is set
      // as an attribute for the exported PNG, and its class keeps it in step with the theme in the browser.
      const membership = groupMembershipRef.current
      const groupNodes = membership ? nodes.filter((d) => !d.isMember && membership.members.get(d.id)?.size > 1) : []
      if (groupNodes.length) {
        groupRings = groupRingLayer
          .selectAll('circle')
          .data(groupNodes)
          .enter()
          .append('circle')
          .attr('class', 'network-group-ring')
          .attr('r', (d) => getGroupRingRadius(d, 1))
          .attr('fill', 'none')
          .attr('stroke', (d) => getNodeColor(d))
          .attr('stroke-width', 1)
          .attr('vector-effect', 'non-scaling-stroke')
          .style('pointer-events', 'none')
        const countFormat = new Intl.NumberFormat(languageCodeRef.current || 'en-US')
        groupCounts = getGroupCountsLayer()
          .selectAll('text')
          .data(groupNodes)
          .enter()
          .append('text')
          .attr('class', 'network-group-count')
          .attr('font-size', GROUP_COUNT_FONT_SIZE)
          .attr('fill', getThemeValue('text-color-secondary') || linkColor)
          .text((d) => countFormat.format(membership.members.get(d.id).size))
        // Dimmed with the node when it's out of focus
        const ringElements = new Map()
        groupRings.each(function (d) {
          ringElements.set(d.id, this)
        })
        groupCounts.each(function (d) {
          nodeElementsRef.current.get(d.id).groupDecorations = [ringElements.get(d.id), this]
        })
      }

      // An open group's members have a dashed ring around them. Clicking it closes the group.
      const openGroupMembers = new Map()
      nodes.forEach((d) => {
        if (d.isMember) {
          if (!openGroupMembers.has(d.group)) {
            openGroupMembers.set(d.group, [])
          }
          openGroupMembers.get(d.group).push(d)
        }
      })
      const openGroupRings = Array.from(openGroupMembers.keys()).map((group) => ({ group }))
      openGroupRingsRef.current = openGroupRings
      const openGroupSelection = openGroupLayer
        .selectAll('g.network-open-group')
        .data(openGroupRings)
        .enter()
        .append('g')
        .attr('class', 'network-open-group')
      openGroupSelection
        .append('circle')
        .attr('class', 'network-open-group-ring')
        .attr('fill', 'none')
        .attr('stroke', getThemeValue('text-color-secondary') || linkColor)
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '5 4')
        .attr('vector-effect', 'non-scaling-stroke')
        .style('pointer-events', 'none')
      // The ring's click area is drawn over the nodes (just the band along the line), so a member near or on the
      // line can't take the click meant for collapsing the group
      const openGroupHits = container
        .append('g')
        .attr('class', 'network-open-group-hits')
        .selectAll('circle')
        .data(openGroupRings)
        .enter()
        .append('circle')
        .attr('class', 'network-open-group-hit')
        .attr('fill', 'none')
        .attr('stroke', 'transparent')
        .attr('stroke-width', 12)
        .attr('vector-effect', 'non-scaling-stroke')
        .style('pointer-events', 'stroke')
        .style('cursor', 'pointer')
        // No focus outline (a square border) on click, as on the nodes and links
        .style('outline', 'none')
        .attr('data-tooltip-id', props.chartTooltipID)
        .attr('data-tooltip-content', (d) => `Collapse ${d.group}`)
        .on('click', (event, d) => {
          event.stopPropagation()
          focusHandlersRef.current?.closeGroup(d.group)
        })
      // The line goes solid in the accent color while the pointer is on it or on the collapse button, so it
      // reads as something to click
      const highlightRing = (group, isHovered) =>
        openGroupSelection
          .select('circle.network-open-group-ring')
          .filter((d) => d.group === group)
          .classed('is-hovered', isHovered)
      openGroupHits
        .on('pointerenter.highlight', (event, d) => highlightRing(d.group, true))
        .on('pointerleave.highlight', (event, d) => highlightRing(d.group, false))
      // A visible way to collapse the group: a small "−" button on the circle, the same size on screen at any
      // zoom (placed with the group counts). Left out of the exported PNG (opacity 0 as an attribute, shown by
      // the stylesheet), like the chart's control buttons.
      if (openGroupRings.length) {
        openGroupButtons = getGroupCountsLayer()
          .selectAll('g.network-open-group-collapse')
          .data(openGroupRings)
          .enter()
          .append('g')
          .attr('class', 'network-open-group-collapse')
          .attr('opacity', 0)
          .style('pointer-events', 'all')
          .style('cursor', 'pointer')
          .style('outline', 'none')
          .attr('role', 'button')
          .attr('aria-label', (d) => `Collapse ${d.group}`)
          .attr('data-tooltip-id', props.chartTooltipID)
          .attr('data-tooltip-content', (d) => `Collapse ${d.group}`)
          .on('pointerenter.highlight', (event, d) => highlightRing(d.group, true))
          .on('pointerleave.highlight', (event, d) => highlightRing(d.group, false))
          .on('click', (event, d) => {
            event.stopPropagation()
            focusHandlersRef.current?.closeGroup(d.group)
          })
        openGroupButtons.append('circle').attr('r', COLLAPSE_BUTTON_RADIUS)
        openGroupButtons
          .append('line')
          .attr('x1', -COLLAPSE_BUTTON_RADIUS / 2)
          .attr('x2', COLLAPSE_BUTTON_RADIUS / 2)
          .attr('y1', 0)
          .attr('y2', 0)
      }
      // "200 of 413" beside the ring of a group drawing only its largest members, themed as the group counts
      const shownMembers = openGroupsRef.current?.shownMembers
      const cappedRings = openGroupRings.filter((ring) => {
        const shown = shownMembers?.get(ring.group)
        return shown && shown.total > shown.members.size
      })
      if (cappedRings.length) {
        const countFormat = new Intl.NumberFormat(languageCodeRef.current || 'en-US')
        openGroupCounts = getGroupCountsLayer()
          .selectAll('text.network-open-group-count')
          .data(cappedRings)
          .enter()
          .append('text')
          .attr('class', 'network-group-count network-open-group-count')
          .attr('font-size', GROUP_COUNT_FONT_SIZE)
          .attr('fill', getThemeValue('text-color-secondary') || linkColor)
          .text((d) => {
            const shown = shownMembers.get(d.group)
            return `${countFormat.format(shown.members.size)} of ${countFormat.format(shown.total)}`
          })
      }
      // Around where the group was, out past its furthest member
      const placeOpenGroupRings = () => {
        if (!openGroupRings.length) {
          return
        }
        openGroupRings.forEach((ring) => {
          const members = openGroupMembers.get(ring.group)
          const centre = openGroupCentresRef.current.get(ring.group) ?? groupPositionsRef.current.get(ring.group)
          let x = centre?.x
          let y = centre?.y
          if (!Number.isFinite(x)) {
            x = members.reduce((sum, d) => sum + d.x, 0) / members.length
            y = members.reduce((sum, d) => sum + d.y, 0) / members.length
          }
          let radius = 0
          members.forEach((d) => {
            radius = Math.max(radius, Math.hypot(d.x - x, d.y - y) + d.originalRadius)
          })
          ring.x = x
          ring.y = y
          ring.r = radius + OPEN_GROUP_RING_PADDING
        })
        ;[openGroupSelection.selectAll('circle'), openGroupHits].forEach((circles) =>
          circles
            .attr('cx', (d) => d.x)
            .attr('cy', (d) => d.y)
            .attr('r', (d) => d.r),
        )
      }
      // A new graph is drawn in full
      appliedReplayRef.current = null

      // Set initial positions spread out in a reasonable area (opening or closing a group, they have their places)
      const spreadRadius = Math.min(chartWidth, chartHeight) * 0.2 // Reasonable spread

      ;(keepLayout ? [] : nodes).forEach((d, i) => {
        // Spread nodes in a circle initially
        const angle = (i / nodes.length) * 2 * Math.PI
        const radius = spreadRadius * (0.5 + Math.random() * 0.5) // Add some randomness
        d.x = centerX + radius * Math.cos(angle)
        d.y = centerY + radius * Math.sin(angle)
      })

      // Start with a reasonable scale to see the network (will be adjusted dynamically)
      const initialScale = 1.0 // Start at normal scale, let dynamic zooming handle the rest
      // Opening or closing a group, the view stays where it is
      const initialTransform = keepLayout
        ? previousTransform.toString()
        : `translate(${deltaX || 0}, ${deltaY || 0}) scale(${initialScale})`
      container.attr('transform', initialTransform)

      // Initialize zoom behavior's state to match the initial transform
      // This prevents jumps on the first zoom
      const initialZoomTransform = keepLayout
        ? previousTransform
        : zoomIdentity.translate(deltaX || 0, deltaY || 0).scale(initialScale)
      svg.call(zoomBehavior.transform, initialZoomTransform)

      // Set initial visibility based on filters
      updateVisibilityRef.current?.()

      // A graph rebuilt while a period is shown keeps showing it
      applyReplayRef.current?.()

      // Add background rectangle for panning (after positioning is set)
      const background = svg
        .insert('rect', ':first-child') // Insert as first child so it's behind everything
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', chartWidth)
        .attr('height', chartHeight)
        .attr('fill', 'transparent')
        .style('cursor', 'grab')
        .style('pointer-events', 'all') // Ensure it can receive events
        // A click on the background clears focus (a drag pans, and isn't a click)
        .on('click', () => focusHandlersRef.current?.clearFocus())

      // Update positions on simulation tick with dynamic zooming (not when opening or closing a group)
      let initialZooming = !keepLayout
      let userInteracting = false

      // Make variables accessible to drag handlers
      window.initialZooming = initialZooming
      window.userInteracting = userInteracting
      window.currentTransform = currentTransform

      // Early-stop controls to prevent sluggish simulations from hogging the browser
      const simulationStartMs = Date.now()
      let consecutiveSlowTicks = 0
      const MAX_SIMULATION_RUNTIME_MS = 10000 // hard cap
      const SLOW_SPEED_EPSILON = 0.01 // avg |vx| + |vy| per node considered "slow"
      const MAX_CONSECUTIVE_SLOW_TICKS = 60 // e.g., ~1s at 60fps

      const tick = () => {
        if (!linkSelectionRef.current) return

        // Function to calculate link endpoints
        const getLinkCoords = (d) => {
          const sourceRadius = getNodeRadius(d.source)
          const targetRadius = getNodeRadius(d.target)
          const dx = d.target.x - d.source.x
          const dy = d.target.y - d.source.y
          const distance = Math.sqrt(dx * dx + dy * dy)

          if (distance === 0) {
            return {
              x1: d.source.x,
              y1: d.source.y,
              x2: d.target.x,
              y2: d.target.y,
            }
          }

          const sourceRatio = sourceRadius / distance
          const targetRatio = targetRadius / distance

          return {
            x1: d.source.x + dx * sourceRatio,
            y1: d.source.y + dy * sourceRatio,
            x2: d.target.x - dx * targetRatio,
            y2: d.target.y - dy * targetRatio,
          }
        }

        // Each link's ends, worked out once a step for both of its lines (the hover layer and the visible link)
        links.forEach((d) => {
          d.coords = getLinkCoords(d)
        })
        const setLinkEnds = (selection) =>
          selection
            .attr('x1', (d) => d.coords.x1)
            .attr('y1', (d) => d.coords.y1)
            .attr('x2', (d) => d.coords.x2)
            .attr('y2', (d) => d.coords.y2)
        setLinkEnds(hoverLinkSelection)
        setLinkEnds(linkSelectionRef.current)
        // A drawn node dragged once the period's extra links are drawn takes their ends with it
        extraElementsRef.current.links.forEach(setExtraLinkEnds)

        if (!nodeSelectionRef.current) return
        nodeSelectionRef.current.attr('cx', (d) => d.x).attr('cy', (d) => d.y)
        groupRings?.attr('cx', (d) => d.x).attr('cy', (d) => d.y)
        placeOpenGroupRings()
        placeGroupCounts(zoomTransform(svgElement))

        // Dynamic zooming during initial simulation to keep everything in view
        if (window.initialZooming && !window.userInteracting && simulation.alpha() > 0.1) {
          // Calculate bounds of all nodes
          const bounds = getNodeBounds(nodes)

          const nodeSpread = Math.max(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin)

          // Calculate scale to fit nodes in view with some padding
          const padding = 50
          const targetScale = Math.min(
            (chartWidth - padding) / nodeSpread,
            (chartHeight - padding) / nodeSpread,
            1, // Don't zoom in beyond 1x
          )

          // Apply zoom if nodes are spreading out of view
          if (targetScale < 0.8) {
            const centerX = (bounds.xMin + bounds.xMax) / 2
            const centerY = (bounds.yMin + bounds.yMax) / 2
            const targetTranslateX = chartWidth / 2 - centerX * targetScale
            const targetTranslateY = chartHeight / 2 - centerY * targetScale

            // Preserve the initial deltaX and deltaY offsets
            const finalTargetX = targetTranslateX + (deltaX || 0)
            const finalTargetY = targetTranslateY + (deltaY || 0)

            // Smooth interpolation to make zooming slower (interpolation factor: 0.15 makes it slower)
            const interpolationFactor = 0.15
            currentTransform.x += (finalTargetX - currentTransform.x) * interpolationFactor
            currentTransform.y += (finalTargetY - currentTransform.y) * interpolationFactor
            currentTransform.k += (targetScale - currentTransform.k) * interpolationFactor

            container.attr(
              'transform',
              `translate(${currentTransform.x}, ${currentTransform.y}) scale(${currentTransform.k})`,
            )

            // Update zoom behavior's state to match the dynamic zooming (without triggering user interaction)
            if (zoomBehavior && svg) {
              isProgrammaticZoom = true
              const dynamicZoomTransform = zoomIdentity
                .translate(currentTransform.x, currentTransform.y)
                .scale(currentTransform.k)
              svg.call(zoomBehavior.transform, dynamicZoomTransform)
              isProgrammaticZoom = false
            }
          }
        }

        // Stop dynamic zooming when simulation settles
        if (simulation.alpha() < 0.1) {
          initialZooming = false
          window.initialZooming = false

          // Update zoom behavior's state to match the final dynamic zooming state
          if (zoomBehavior && svg) {
            isProgrammaticZoom = true
            const finalZoomTransform = zoomIdentity
              .translate(currentTransform.x, currentTransform.y)
              .scale(currentTransform.k)
            svg.call(zoomBehavior.transform, finalZoomTransform)
            isProgrammaticZoom = false
          }
        }

        // Early-stop if the graph is barely moving for a while or we exceed max runtime
        const avgSpeed = nodes.length
          ? nodes.reduce((sum, n) => sum + Math.abs(n.vx || 0) + Math.abs(n.vy || 0), 0) / nodes.length
          : 0
        if (avgSpeed < SLOW_SPEED_EPSILON) {
          consecutiveSlowTicks += 1
        } else {
          consecutiveSlowTicks = 0
        }
        const ranTooLong = Date.now() - simulationStartMs > MAX_SIMULATION_RUNTIME_MS
        const movingTooSlow = consecutiveSlowTicks >= MAX_CONSECUTIVE_SLOW_TICKS
        if ((ranTooLong || movingTooSlow) && !earlyStopDisabledRef.current) {
          initialZooming = false
          window.initialZooming = false
          // Stop once, then disable further auto-stops for component lifetime
          simulation.stop()
          earlyStopDisabledRef.current = true
          settleLayoutRef.current?.()
        }
      }
      simulation.on('tick', tick)
      simulation.on('end', () => settleLayoutRef.current?.())
      // Not run again, the graph is drawn where everything is, once
      if (keepLayout) {
        tick()
      }

      // A graph rebuilt while something is focused keeps it in focus
      applyFocusRef.current?.()
      // Opening or closing a group, everything is where it'll stay: labelled now (otherwise once the layout stops)
      placeNodeLabelsFor(zoomTransform(svgElement))
    })
  }, [
    nodes,
    links,
    getNodeRadius,
    getNodeColor,
    dragstarted,
    dragged,
    dragended,
    calculateInitialScale,
    createBoundaryForce,
  ])

  // Destroy visualization
  const destroyVisualization = useCallback(() => {
    // Clear SVG content
    const svgElement = chartRef.current
    if (svgElement) {
      select(svgElement).selectAll('*').remove()
    }

    // Stop simulation
    if (simulationRef.current) {
      simulationRef.current.stop()
    }
  }, [])

  // The nodes drawn now and what they were drawn from, so opening or closing a group can keep them in place
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const layoutInputsRef = useRef(null)
  // Set when the graph is drawn again only to open or close groups: everything keeps its place and the layout
  // isn't run again, so nothing else moves
  const keepLayoutRef = useRef(false)
  // Where each open group was, to lay its members out around, and to put it back when it's closed
  const groupPositionsRef = useRef(new Map())
  // Where each open group's members are centred: in free space beside the group, so its dotted circle only
  // holds its own members
  const openGroupCentresRef = useRef(new Map())

  // Gives the nodes drawn again to open or close groups their places: those already drawn where they are, an
  // opened group's members around where it was (largest in the middle), and a closed group back where it was.
  // Every node is then pinned, so the layout can't move it.
  // The nearest place to the group, searching outwards, where a disc of the members' size covers no node already
  // drawn (or, if there's nowhere, the fewest). Nothing already drawn moves; the members go where there's room.
  const findFreeDiscCentre = (origin, radius, placed) => {
    const clearance = radius + OPEN_GROUP_RING_PADDING
    const countCovered = (x, y) =>
      placed.reduce((count, d) => count + (Math.hypot(d.x - x, d.y - y) < clearance + (d.originalRadius || 0) ? 1 : 0), 0)
    let best = { x: origin.x, y: origin.y, covered: countCovered(origin.x, origin.y) }
    const step = Math.max(radius / 2, 10)
    const DIRECTIONS = 16
    for (let ring = 1; ring <= 16 && best.covered > 0; ring++) {
      for (let i = 0; i < DIRECTIONS; i++) {
        const angle = (i / DIRECTIONS) * 2 * Math.PI
        const x = origin.x + ring * step * Math.cos(angle)
        const y = origin.y + ring * step * Math.sin(angle)
        const covered = countCovered(x, y)
        if (covered < best.covered) {
          best = { x, y, covered }
        }
      }
    }
    return { x: best.x, y: best.y }
  }

  const keepPlaces = (previousNodes, nextNodes, openGroupIds) => {
    const previous = new Map(previousNodes.map((d) => [d.id, d]))
    const groupPositions = groupPositionsRef.current
    openGroupIds.forEach((id) => {
      const d = previous.get(id)
      if (d && Number.isFinite(d.x)) {
        groupPositions.set(id, { x: d.x, y: d.y })
      }
    })
    const newMembers = new Map()
    const unplaced = []
    nextNodes.forEach((d) => {
      const place = previous.get(d.id) ?? (d.isMember ? undefined : groupPositions.get(d.id))
      if (place && Number.isFinite(place.x)) {
        d.x = place.x
        d.y = place.y
      } else if (d.isMember && groupPositions.has(d.group)) {
        if (!newMembers.has(d.group)) {
          newMembers.set(d.group, [])
        }
        newMembers.get(d.group).push(d)
      } else {
        unplaced.push(d)
      }
    })
    // A closed group's members no longer have a centre
    const centres = openGroupCentresRef.current
    Array.from(centres.keys()).forEach((group) => !openGroupIds.has(group) && centres.delete(group))
    // Nodes already in place, which an opened group's disc should keep clear of
    const placed = nextNodes.filter((d) => !d.isMember && Number.isFinite(d.x))
    // A sunflower's seeds: evenly spread over a disc, however many there are
    newMembers.forEach((members, group) => {
      members.sort((a, b) => getNodeMagnitude(b) - getNodeMagnitude(a))
      let largestRadius = 0
      members.forEach((d) => {
        largestRadius = Math.max(largestRadius, getNodeRadius(d))
      })
      const spacing = MEMBER_SPACING * largestRadius
      const centre = findFreeDiscCentre(groupPositions.get(group), spacing * Math.sqrt(members.length) + largestRadius, placed)
      centres.set(group, centre)
      members.forEach((d, i) => {
        const distance = spacing * Math.sqrt(i + 0.5)
        const angle = i * Math.PI * (3 - Math.sqrt(5))
        d.x = centre.x + distance * Math.cos(angle)
        d.y = centre.y + distance * Math.sin(angle)
      })
    })
    // Nothing else should be new, but if it is, it goes in the middle
    unplaced.forEach((d) => {
      d.x = (props.innerWidth || props.width) / 2
      d.y = (props.innerHeight || props.height) / 2
    })
    nextNodes.forEach((d) => {
      d.fx = d.x
      d.fy = d.y
    })
  }

  // Process data on mount and when props change: the rows left once a large network is cut down
  useEffect(() => {
    const { columns } = props
    const data = networkFilter.rows

    if (!data || !Array.isArray(data) || data.length === 0) {
      setNodes([])
      setLinks([])
      return
    }

    if (!columns || !Array.isArray(columns) || columns.length === 0) {
      setNodes([])
      setLinks([])
      return
    }

    // An open group's members it leaves out aren't drawn, nor are their links
    const openGroupsDrawn = drawnColumns.openGroups
    const processedData = processNetworkData(
      openGroupsDrawn ? data.filter((row) => isDrawnRow(row, networkColumns, openGroupsDrawn)) : data,
      columns,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      selectedWeightColumnIndex,
      openGroupsDrawn,
    )

    // Drawn again only to open or close groups, everything keeps its place. Anything else lays the graph out
    // afresh, and what was focused may not be there any more.
    const inputs = [data, columns, drawnSourceColumnIndex, drawnTargetColumnIndex, selectedWeightColumnIndex]
    const previousInputs = layoutInputsRef.current
    layoutInputsRef.current = inputs
    const keepLayout =
      !!previousInputs && previousInputs.every((value, i) => value === inputs[i]) && nodesRef.current.length > 0
    keepLayoutRef.current = keepLayout
    // The graph is drawn again on the next frame: until then nothing is drawn around the one going away
    layoutSettledRef.current = false
    if (keepLayout) {
      keepPlaces(nodesRef.current, processedData.nodes, drawnColumns.openGroups?.groups ?? NO_OPEN_GROUPS)
    } else {
      setFocus(null)
      // A new layout, so the nodes outside it are placed afresh
      extraPositionsRef.current = null
    }

    setNodes(processedData.nodes)
    setLinks(processedData.links)
  }, [
    networkFilter.rows,
    props.columns,
    processNetworkData,
    drawnSourceColumnIndex,
    drawnTargetColumnIndex,
    selectedWeightColumnIndex,
    drawnColumns,
    networkColumns,
  ])

  // Nothing to draw (eg. the filters leave nothing): the graph drawn before is taken away, with its labels,
  // beams and the elements drawn outside it, so nothing stale stays on screen to be clicked or drilled into.
  // What was focused and the open groups go with it; the next graph is laid out afresh.
  const clearVisualization = () => {
    cancelAnimationFrame(drawFrameRef.current)
    cancelAnimationFrame(dotsAnimationRef.current)
    destroyVisualization()
    nodeSelectionRef.current = null
    linkSelectionRef.current = null
    nodeElementsRef.current = new Map()
    linkElementsRef.current = new Map()
    extraLayersRef.current = null
    extraElementsRef.current = { links: new Map(), nodes: new Map() }
    setExtraNodeCount(0)
    extraPositionsRef.current = null
    appliedReplayRef.current = null
    nodeLabelsRef.current = null
    dotsLayerRef.current = null
    dotsRef.current = { key: null, progress: 0, beams: [] }
    setFocus(null)
    setOpenGroupsState((state) => (state.groups.size ? { ...state, groups: NO_OPEN_GROUPS } : state))
  }

  // Create visualization when nodes/links change
  useEffect(() => {
    if (nodes.length > 0 && links.length > 0) {
      // Opening or closing a group keeps every node's size as it was
      if (keepLayoutRef.current) {
        createNetworkVisualization()
        return
      }
      // Scale radius by total weight in + out (row count in count-weight mode)
      // A loop, not Math.min(...): see getNodeBounds
      let minAmount = Infinity
      let maxAmount = -Infinity
      nodes.forEach((n) => {
        const amount = (n.amountSent || 0) + (n.amountReceived || 0)
        minAmount = Math.min(minAmount, amount)
        maxAmount = Math.max(maxAmount, amount)
      })

      // Avoid divide-by-zero; define a reasonable visual range
      const minRadius = 6
      const maxRadius = 28

      if (isFinite(minAmount) && isFinite(maxAmount) && maxAmount > minAmount) {
        // Apply 5x diameter constraint: largest diameter cannot be more than 5x the smallest
        const minDiameter = minRadius * 2
        const maxAllowedDiameter = minDiameter * 5
        const maxAllowedRadius = maxAllowedDiameter / 2

        // Use the smaller of our desired max radius or the 5x constraint
        const effectiveMaxRadius = Math.min(maxRadius, maxAllowedRadius)

        radiusScaleRef.current = (val) => {
          const t = (val - minAmount) / (maxAmount - minAmount)
          return minRadius + t * (effectiveMaxRadius - minRadius)
        }
      } else {
        // All amounts equal or invalid; use constant radius
        radiusScaleRef.current = () => minRadius
      }

      createNetworkVisualization()
    } else {
      clearVisualization()
    }
  }, [nodes, links, createNetworkVisualization])

  // Update visibility when filters change (without recreating visualization)
  useEffect(() => {
    if (nodeSelectionRef.current && linkSelectionRef.current) {
      updateVisibility()
    }
  }, [showSenders, showReceivers, showBoth, updateVisibility])

  // Tooltips are written when the pointer reaches a node or link, not for every one up front, which is a lot
  // of HTML for a large graph. While a period is shown, they give the period's numbers.
  const getShownLink = (d) => replay?.shown.links.get(getLinkDatumKey(d))
  const getPeriodTitle = () => (replay ? `<strong>${escapeHtml(replay.title)}</strong><br/><br/>` : '')
  const getTooltipHTML = (kind, d) => {
    if (kind === 'link') {
      if (!replay) {
        return generateLinkTooltipHTML(d)
      }
      const stats = getShownLink(d)
      return `${getPeriodTitle()}${generateLinkTooltipHTML({
        ...d,
        weight: stats?.weight ?? 0,
        count: stats?.count ?? 0,
      })}`
    }
    if (!replay) {
      return generateNodeTooltipHTML(d)
    }
    const stats = replay.shown.nodes.get(d.id)
    const extraNote = d.isExtra ? '<em>Not among the nodes shown: it appears while it\'s active.</em><br/>' : ''
    return `${getPeriodTitle()}${extraNote}${generateNodeTooltipHTML({
      ...d,
      amountSent: stats?.amountSent ?? 0,
      amountReceived: stats?.amountReceived ?? 0,
      totalTransfers: stats?.totalTransfers ?? 0,
      connections: stats?.neighbors.size ?? 0,
    })}`
  }
  // d3's handlers are made when the graph is built, so they reach the current tooltips through a ref. The
  // node or link under the pointer is kept so its tooltip can change with the period while it's showing.
  const getTooltipHTMLRef = useRef(getTooltipHTML)
  getTooltipHTMLRef.current = getTooltipHTML
  const hoveredRef = useRef(null)
  const writeTooltip = (element, kind, d) => {
    hoveredRef.current = { element, kind, d }
    element.setAttribute('data-tooltip-html', getTooltipHTMLRef.current(kind, d))
  }
  const clearHoveredTooltip = () => {
    hoveredRef.current = null
  }

  // An extra link's two lines (its hover area and the line drawn) run between its nodes' edges
  const setExtraLinkEnds = ({ hover, line }) => {
    const ends = getLinkEnds(line.__data__, (d) => d.originalRadius || 0)
    ;[hover, line].forEach((element) => {
      element.setAttribute('x1', ends.x1)
      element.setAttribute('y1', ends.y1)
      element.setAttribute('x2', ends.x2)
      element.setAttribute('y2', ends.y2)
    })
  }

  // What the period shown draws outside the drawn graph, against what's drawn for it now: its links that aren't
  // the drawn graph's, and their ends that aren't drawn nodes. Nothing until the layout has settled, since
  // their places are worked out from it. Only the period's links and what's drawn for it are looked at.
  const getExtraChanges = (next) => {
    const extras = extraElementsRef.current
    const network = replayNetworkRef.current
    const wantedLinks = new Map()
    if (next && network && layoutSettledRef.current && extraLayersRef.current) {
      next.links.forEach((key) => {
        const d = !linkElementsRef.current.has(key) && network.links.get(key)
        if (d) {
          wantedLinks.set(key, d)
        }
      })
    }
    const wantedNodes = new Set()
    wantedLinks.forEach(({ source, target }) => {
      ;[source, target].forEach((id) => !nodeElementsRef.current.has(id) && wantedNodes.add(id))
    })
    const changes = { addLinks: [], removeLinks: [], addNodes: [], removeNodes: [] }
    extras.links.forEach((_, key) => !wantedLinks.has(key) && changes.removeLinks.push(key))
    wantedLinks.forEach((d, key) => !extras.links.has(key) && changes.addLinks.push(key))
    extras.nodes.forEach((_, id) => !wantedNodes.has(id) && changes.removeNodes.push(id))
    wantedNodes.forEach((id) => !extras.nodes.has(id) && changes.addNodes.push(id))
    changes.count = changes.addLinks.length + changes.removeLinks.length + changes.addNodes.length
    changes.count += changes.removeNodes.length
    return changes
  }

  // Each extra node's place: worked out once per layout from the drawn nodes' places (see
  // getExtraNodePositions), without the force simulation, so it's the same every time the node appears.
  // Places are only added for nodes that don't have one yet (eg. a closed group's members, once it's opened).
  const getExtraPositions = (ids) => {
    if (!extraPositionsRef.current) {
      extraPositionsRef.current = new Map()
    }
    const positions = extraPositionsRef.current
    const network = replayNetworkRef.current
    if (ids.some((id) => !positions.has(id))) {
      const drawnNodes = Array.from(nodeElementsRef.current.values(), (element) => element.__data__)
      getExtraNodePositions(drawnNodes, network.nodeIds, network.linkList).forEach((position, id) => {
        if (!positions.has(id)) {
          positions.set(id, position)
        }
      })
    }
    // A member of an open group goes on that group's dotted circle, at a spot of its own, so it reads as part of
    // the group rather than beside whichever node it deals with most
    ids.forEach((id) => {
      const d = network.nodes.get(id)
      const ring = d?.isMember && openGroupRingsRef.current.find((candidate) => candidate.group === d.group)
      if (ring && Number.isFinite(ring.r) && !positions.get(id)?.onGroupRing) {
        let hash = 0
        for (let i = 0; i < id.length; i++) {
          hash = (hash * 31 + id.charCodeAt(i)) | 0
        }
        const angle = ((hash >>> 0) % 3600) * (Math.PI / 1800)
        // Just outside the line, clear of the ring's click area
        const distance = ring.r + OPEN_GROUP_EXTRA_OFFSET
        positions.set(id, { x: ring.x + distance * Math.cos(angle), y: ring.y + distance * Math.sin(angle), onGroupRing: true })
      }
    })
    return positions
  }

  // Draws what the period needs outside the drawn graph and takes away what it no longer does, fading like the
  // rest. The drawn graph's own elements aren't touched. Extra elements look and behave like the drawn ones:
  // tooltips, a click to focus, the Senders / Receivers filter and focus dimming.
  const applyExtraChanges = (changes, fadeDuration) => {
    const extras = extraElementsRef.current
    const layers = extraLayersRef.current
    if (!changes.count || !layers) {
      return
    }
    const fadeOut = (element) => {
      const selection = select(element).interrupt('replay-fade')
      if (fadeDuration) {
        selection.transition('replay-fade').duration(fadeDuration).attr('opacity', 0).remove()
      } else {
        element.remove()
      }
    }
    const fadeIn = (element) => {
      element.replayOpacity = 1
      if (fadeDuration) {
        element.setAttribute('opacity', 0)
        select(element).transition('replay-fade').duration(fadeDuration).attr('opacity', 1)
      }
    }
    changes.removeLinks.forEach((key) => {
      const { hover, line } = extras.links.get(key)
      extras.links.delete(key)
      hover.remove()
      fadeOut(line)
    })
    changes.removeNodes.forEach((id) => {
      fadeOut(extras.nodes.get(id))
      extras.nodes.delete(id)
    })

    const network = replayNetworkRef.current
    const isShown = isShownByRoleRef.current
    const positions = changes.addNodes.length ? getExtraPositions(changes.addNodes) : null
    changes.addNodes.forEach((id) => {
      const d = { ...network.nodes.get(id), ...positions.get(id), isExtra: true }
      d.originalRadius = getNodeRadius(d)
      const element = layers.nodes
        .append('circle')
        .datum(d)
        .attr('class', 'node network-extra-node')
        .attr('cx', d.x)
        .attr('cy', d.y)
        .attr('r', d.originalRadius)
        // Hollow and dashed: outside the drawn graph, shown only while it's active. Attributes for the exported
        // PNG; the stylesheet keeps the fill in step with the theme.
        .attr('fill', getThemeValue('background-color-secondary') || '#fff')
        .attr('stroke', getNodeColor(d))
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '3 2')
        .style('cursor', 'pointer')
        .style('outline', 'none')
        .style('pointer-events', 'all')
        .style('display', isShown(d) ? null : 'none')
        .attr('data-tooltip-id', props.chartTooltipID)
        .on('pointerenter.tooltip', function (event, datum) {
          writeTooltip(this, 'node', datum)
        })
        .on('pointerleave.tooltip', clearHoveredTooltip)
        .on('click', (event, datum) => {
          event.stopPropagation()
          focusHandlersRef.current?.focusNode(datum)
        })
        .node()
      fadeIn(element)
      extras.nodes.set(id, element)
    })
    setExtraNodeCount(extras.nodes.size)

    const getEnd = (id) => (nodeElementsRef.current.get(id) ?? extras.nodes.get(id)).__data__
    changes.addLinks.forEach((key) => {
      const link = network.links.get(key)
      const d = {
        ...link,
        source: getEnd(link.source),
        target: getEnd(link.target),
        replayKey: key,
        originalStrokeWidth: 1,
        isExtra: true,
      }
      const display = isShown(d.source) && isShown(d.target) ? null : 'none'
      const hover = layers.links
        .append('line')
        .datum(d)
        .attr('class', `link hover-layer network-extra-link ${d.edge_type}`)
        .style('stroke', 'transparent')
        .style('stroke-width', '8')
        .attr('vector-effect', 'non-scaling-stroke')
        .style('pointer-events', 'all')
        .style('cursor', 'pointer')
        .style('outline', 'none')
        .style('display', display)
        .attr('data-tooltip-id', props.chartTooltipID)
        .attr('data-tooltip-float', true)
        .on('pointerenter.tooltip', function (event, datum) {
          writeTooltip(this, 'link', datum)
        })
        .on('pointerleave.tooltip', clearHoveredTooltip)
        .on('click', (event, datum) => {
          event.stopPropagation()
          focusHandlersRef.current?.focusLink(datum)
        })
        .node()
      const line = layers.links
        .append('line')
        .datum(d)
        .attr('class', `link visible-link network-link network-extra-link ${d.edge_type}`)
        .attr('stroke', layers.linkColor) // Attribute for PNG export
        .style('stroke-width', '1px')
        .style('outline', 'none')
        .style('pointer-events', 'none')
        .style('display', display)
        .attr('marker-end', 'url(#arrowhead)')
        .node()
      const parts = { hover, line }
      setExtraLinkEnds(parts)
      fadeIn(line)
      extras.links.set(key, parts)
    })

    // What's new is dimmed or not by what's focused
    applyFocusRef.current?.(true)
    // Labels for what's drawn now
    nodeLabelsRef.current?.place()
  }

  // Fades the links and nodes with nothing in the period being shown. Restyles the graph in place: it's never
  // rebuilt for a period. Opacity is set as an attribute so the exported PNG shows the period too.
  const applyReplay = () => {
    if (!chartRef.current || !nodeSelectionRef.current) {
      return
    }
    // The period's links within the budget, and their ends (see replayBudget)
    const next = replayBudget ? { links: replayBudget.links, nodes: replayBudget.nodes } : null
    const applied = appliedReplayRef.current
    appliedReplayRef.current = next

    // Only what changes between the period before and this one is touched: in a large graph most links and
    // nodes stay as they were. Going from all of the data to a period, or back, everything may change.
    const getChanges = (elementsByKey, appliedKeys, nextKeys, fadedOpacity) => {
      const changes = []
      const add = (key, opacity) => {
        const element = elementsByKey.get(key)
        if (element && (element.replayOpacity ?? 1) !== opacity) {
          changes.push([element, opacity])
        }
      }
      if (!appliedKeys || !nextKeys) {
        elementsByKey.forEach((_, key) => add(key, !nextKeys || nextKeys.has(key) ? 1 : fadedOpacity))
        return changes
      }
      appliedKeys.forEach((key) => !nextKeys.has(key) && add(key, fadedOpacity))
      nextKeys.forEach((key) => !appliedKeys.has(key) && add(key, 1))
      return changes
    }
    const changes = [
      ...getChanges(nodeElementsRef.current, applied?.nodes, next?.nodes, REPLAY_FADED_NODE_OPACITY),
      ...getChanges(linkElementsRef.current, applied?.links, next?.links, REPLAY_FADED_OPACITY),
    ]
    const extraChanges = getExtraChanges(next)

    // Fades in and out smoothly, done before the next period comes in. Read from the ref, since a graph
    // rebuilt during playback calls this from the build. Too many at once change straight away.
    const current = animationRef.current
    const fadeDuration =
      current?.reducedMotion || changes.length + extraChanges.count > MAX_REPLAY_FADES
        ? 0
        : Math.min(REPLAY_FADE_DURATION, (current?.frameInterval ?? 0) / 2)
    // A node's label, and a group's ring and member count, fade with it
    changes.forEach(([node, opacity]) =>
      [node, node.label, ...(node.groupDecorations || [])].forEach((element) => {
        if (!element) {
          return
        }
        const selection = select(element).interrupt('replay-fade')
        // Start from an opacity to fade from: with no attribute there's nothing to fade from, and it jumps
        if (!element.hasAttribute('opacity')) {
          element.setAttribute('opacity', element.replayOpacity ?? 1)
        }
        element.replayOpacity = opacity
        if (fadeDuration) {
          selection.transition('replay-fade').duration(fadeDuration).attr('opacity', opacity)
        } else {
          element.setAttribute('opacity', opacity)
        }
      }),
    )
    applyExtraChanges(extraChanges, fadeDuration)

    // The tooltip showing now changes with the period
    const hovered = hoveredRef.current
    if (hovered && chartRef.current?.contains(hovered.element)) {
      writeTooltip(hovered.element, hovered.kind, hovered.d)
    }
  }
  applyReplayRef.current = applyReplay

  useEffect(() => {
    applyReplay()
  }, [replayBudget])

  // The drawn nodes standing for a node: an open group's members (with any it leaves out that the period shown
  // draws), otherwise the node itself
  const getDrawnIds = (id) => {
    if (!openGroups.has(id)) {
      return [id]
    }
    const groupNames = drawnColumns.openGroups?.groupNames
    return Array.from(groupMembership?.members.get(id) ?? [])
      .map((member) => getMemberNodeId(member, groupNames))
      .filter((memberId) => nodeElementsRef.current.has(memberId) || extraElementsRef.current.nodes.has(memberId))
  }

  // Dims everything out of focus (see FOCUS_DIMMED_OPACITY), with fill-opacity and stroke-opacity, leaving
  // opacity to playing over time: the two multiply, and each clears without undoing the other. Attributes, so
  // the exported PNG shows it too. Runs once a click, never per zoom, and only touches what changes. What's
  // focused in the drawn graph is kept; when a period draws or takes away links outside it (`onlyExtras`),
  // only those, their nodes and the drawn nodes they light up are looked at again.
  const focusedDrawnRef = useRef(null)
  const extraFocusedNodesRef = useRef(new Set())
  // The bright links outside the drawn graph, which beams may run on while something is focused
  const extraFocusedLinksRef = useRef(new Set())
  const applyFocus = (onlyExtras = false) => {
    if (!nodeElementsRef.current.size) {
      return
    }
    const toLinkEnds = (element, key) => {
      const d = element.__data__
      return { key, source: getLinkEndId(d.source), target: getLinkEndId(d.target) }
    }
    if (!onlyExtras) {
      const drawnLinks = []
      linkElementsRef.current.forEach((element, key) => drawnLinks.push(toLinkEnds(element, key)))
      focusedDrawnRef.current = getFocusedElements(focus, drawnLinks, getDrawnIds)
    }
    const focused = focusedDrawnRef.current
    const extras = extraElementsRef.current
    const extraLinks = []
    extras.links.forEach(({ line }, key) => extraLinks.push(toLinkEnds(line, key)))
    const focusedExtras = focused ? getFocusedElements(focus, extraLinks, getDrawnIds) : null
    const previousExtraNodes = extraFocusedNodesRef.current
    extraFocusedNodesRef.current = focusedExtras?.nodes ?? new Set()
    extraFocusedLinksRef.current = focusedExtras?.links ?? new Set()

    const setDimmed = (element, dimmed, attributes) => {
      if (!!element.focusDimmed === dimmed) {
        return
      }
      element.focusDimmed = dimmed
      attributes.forEach((attribute) =>
        dimmed ? element.setAttribute(attribute, FOCUS_DIMMED_OPACITY) : element.removeAttribute(attribute),
      )
      if (attributes.length === 1) {
        element.setAttribute('marker-end', dimmed ? 'url(#arrowhead-unfocused)' : 'url(#arrowhead)')
      }
    }
    const applyToNode = (element, id) => {
      const dimmed = !!focused && !focused.nodes.has(id) && !focusedExtras.nodes.has(id)
      ;[element, ...(element.groupDecorations ?? []), ...(element.label ? [element.label] : [])].forEach((part) =>
        setDimmed(part, dimmed, ['fill-opacity', 'stroke-opacity']),
      )
    }
    if (onlyExtras) {
      new Set([...previousExtraNodes, ...extraFocusedNodesRef.current]).forEach((id) => {
        const element = nodeElementsRef.current.get(id)
        if (element) {
          applyToNode(element, id)
        }
      })
    } else {
      nodeElementsRef.current.forEach(applyToNode)
      linkElementsRef.current.forEach((element, key) =>
        setDimmed(element, !!focused && !focused.links.has(key), ['stroke-opacity']),
      )
    }
    extras.nodes.forEach(applyToNode)
    extras.links.forEach(({ line }, key) =>
      setDimmed(line, !!focused && !focusedExtras.links.has(key), ['stroke-opacity']),
    )
  }
  applyFocusRef.current = applyFocus

  useEffect(() => {
    applyFocus()
  }, [focus, openGroups])

  // Escape clears focus, as a click on the background does: only on the chart under the pointer, or the one
  // (or its transfers panel) with keyboard focus, and not when something else already handled it
  useEffect(() => {
    if (!focus) {
      return
    }
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return
      }
      const chart = chartRef.current
      const panel = transfersPanelRef.current
      const isOwnChart =
        chart?.matches(':hover') ||
        chart?.contains(document.activeElement) ||
        panel?.matches(':hover') ||
        panel?.contains(document.activeElement)
      if (isOwnChart) {
        setFocus(null)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [!!focus])

  // The transfers panel's time column: the one played over, else the first date column, else none
  const timeColumnIndex = animation.isAvailable
    ? animation.settings.columnIndex
    : (props.columns || []).findIndex((column) => column?.type === ColumnTypes.DATE)
  // The focused node's (or link's) transfers: while a period is shown, only that period's. An open group's are
  // all of its members'.
  const focusTransfers = useMemo(() => {
    if (!focus) {
      return null
    }
    const rows = animation.currentFrame ? animation.currentFrame.rows : networkFilter.rows
    const isOpenGroup =
      focus.kind === 'node' ? openGroups.has(focus.id) : openGroups.has(focus.source) && openGroups.has(focus.target)
    return getFocusTransfers(rows, focus, {
      matchColumns: isOpenGroup ? networkColumns : drawnColumns,
      drawnColumns,
      timeColumnIndex,
    })
  }, [focus, animation.currentFrame, networkFilter.rows, openGroups, networkColumns, drawnColumns, timeColumnIndex])
  const nodesById = useMemo(() => new Map(nodes.map((d) => [d.id, d])), [nodes])

  // Hovering a transfer lights up its link
  const litLinkRef = useRef(null)
  const lightLink = (key) => {
    litLinkRef.current?.classList.remove('network-link-lit')
    const element = key ? linkElementsRef.current.get(key) ?? extraElementsRef.current.links.get(key)?.line : null
    element?.classList.add('network-link-lit')
    litLinkRef.current = element
  }
  useEffect(() => {
    if (!focus) {
      lightLink(null)
    }
  }, [focus])

  // Draws each beam part way along its link, the same size on screen at any zoom. Its head comes out of the
  // source node and runs to the target, its tail following, then the tail drains into the target. Runs every
  // animation frame, so it writes straight to each beam's elements, kept when the beams were made.
  const drawBeams = (beams, progress) => {
    const zoomScale = (chartRef.current && zoomTransform(chartRef.current).k) || 1
    const fade = Math.max(0, Math.min(1, progress * BEAM_FADE, (1 - progress) * BEAM_FADE))
    beams.forEach((beam) => {
      const start = getPointAlongLink(beam.link, 0)
      const end = getPointAlongLink(beam.link, 1)
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      const tailRatio = length ? Math.min(BEAM_TAIL_RATIO, BEAM_MAX_TAIL / zoomScale / length) : 0
      const travelled = progress * (1 + tailRatio)
      const head = getPointAlongLink(beam.link, Math.min(1, travelled))
      const tail = getPointAlongLink(beam.link, Math.min(1, Math.max(0, travelled - tailRatio)))
      const width = beam.width / zoomScale

      // The gradient runs from the tail (clear) to the head (white), wherever they are now
      ;[beam.gradient, beam.halo, beam.core].forEach((element) => {
        element.setAttribute('x1', tail.x)
        element.setAttribute('y1', tail.y)
        element.setAttribute('x2', head.x)
        element.setAttribute('y2', head.y)
      })
      beam.halo.setAttribute('stroke-width', width * BEAM_HALO_SCALE)
      beam.halo.setAttribute('stroke-opacity', fade)
      beam.core.setAttribute('stroke-width', width)
      beam.core.setAttribute('stroke-opacity', fade)
      beam.head.setAttribute('cx', head.x)
      beam.head.setAttribute('cy', head.y)
      beam.head.setAttribute('r', width * BEAM_HEAD_SCALE)
      beam.head.setAttribute('fill-opacity', fade)
    })
  }

  // Gradient ids are unique to this chart, since a dashboard can show several
  const beamIdRef = useRef(`network-replay-beam-${uuid()}`)

  // While playing, a beam of light runs along each of the period's rarest links over the period's time,
  // following the nodes if they're still settling or being dragged. A pause holds the beams where they are;
  // another period, closing the timeline, or reduced motion takes them off. While something is focused, they run
  // only on its bright links: a change of focus makes them again for those, where the period has got to.
  useEffect(() => {
    cancelAnimationFrame(dotsAnimationRef.current)
    // A layer from a graph that's since been rebuilt has been removed from the chart
    const layer = dotsLayerRef.current
    if (!layer || !chartRef.current?.contains(layer.node())) {
      return
    }

    const isNewPeriod = dotsRef.current.key !== replay?.key
    if (!replay || animation.reducedMotion || isNewPeriod || dotsRef.current.focus !== focus) {
      const progress = isNewPeriod ? 0 : dotsRef.current.progress
      layer.selectAll('*').remove()
      dotsRef.current = { key: null, progress: 0, beams: [] }
      if (!replay || animation.reducedMotion || (isNewPeriod && !animation.isPlaying)) {
        return
      }

      // The rarest of the period's drawn links, the drawn graph's or the ones drawn outside it for the period
      // (only the focused ones' while something is focused, see applyFocus)
      const linksByKey = new Map(links.map((link) => [getLinkDatumKey(link), link]))
      extraElementsRef.current.links.forEach(({ line }, key) => linksByKey.set(key, line.__data__))
      const focused = focus ? focusedDrawnRef.current : null
      const isBright = (key) => !focused || focused.links.has(key) || extraFocusedLinksRef.current.has(key)
      const dots = getReplayDots(replay.period, MAX_REPLAY_DOTS, {
        getCount: getLinkCount,
        include: (key) => linksByKey.has(key) && isBright(key),
      })
      // Widths still go by weight: the largest is the widest
      let largestWeight = 0
      dots.forEach((dot) => {
        largestWeight = Math.max(largestWeight, Math.abs(dot.weight))
      })
      largestWeight = largestWeight || 1
      const beams = dots.map((dot, i) => ({
        ...dot,
        link: linksByKey.get(dot.key),
        width: BEAM_MIN_WIDTH + (BEAM_MAX_WIDTH - BEAM_MIN_WIDTH) * Math.sqrt(Math.abs(dot.weight) / largestWeight),
        gradientId: `${beamIdRef.current}-${i}`,
      }))

      // Colors come from the stylesheet, so they follow the theme
      const defs = layer.append('defs')
      const headGlow = defs.append('radialGradient').attr('id', `${beamIdRef.current}-head`)
      headGlow.append('stop').attr('offset', '0%').attr('class', 'network-replay-beam-stop-light')
      headGlow.append('stop').attr('offset', '35%').attr('class', 'network-replay-beam-stop-color')
      headGlow.append('stop').attr('offset', '100%').attr('class', 'network-replay-beam-stop-clear')
      beams.forEach((beam) => {
        const gradient = defs
          .append('linearGradient')
          .attr('id', beam.gradientId)
          .attr('gradientUnits', 'userSpaceOnUse')
        gradient.append('stop').attr('offset', '0%').attr('class', 'network-replay-beam-stop-clear')
        gradient.append('stop').attr('offset', '75%').attr('class', 'network-replay-beam-stop-color')
        gradient.append('stop').attr('offset', '100%').attr('class', 'network-replay-beam-stop-light')
        beam.gradient = gradient.node()
      })

      const groups = layer
        .selectAll('g.network-replay-beam')
        .data(beams)
        .enter()
        .append('g')
        .attr('class', 'network-replay-beam')
        .attr('opacity', 0) // CSS opacity: 1 !important keeps it visible in browser; opacity=0 hides it in PNG export
      groups.each(function (beam) {
        const group = select(this)
        beam.halo = group
          .append('line')
          .attr('class', 'network-replay-beam-halo')
          .attr('stroke', `url(#${beam.gradientId})`)
          .node()
        beam.core = group
          .append('line')
          .attr('class', 'network-replay-beam-core')
          .attr('stroke', `url(#${beam.gradientId})`)
          .node()
        beam.head = group
          .append('circle')
          .attr('class', 'network-replay-beam-head')
          .attr('fill', `url(#${beamIdRef.current}-head)`)
          .node()
      })
      dotsRef.current = { key: replay.key, progress, beams, focus }
      drawBeams(beams, progress)
    }

    if (!animation.isPlaying) {
      return
    }
    const { beams, progress: startProgress } = dotsRef.current
    const startTime = performance.now()
    const step = (now) => {
      const progress = Math.min(1, startProgress + (now - startTime) / animation.frameInterval)
      dotsRef.current.progress = progress
      drawBeams(beams, progress)
      if (progress < 1) {
        dotsAnimationRef.current = requestAnimationFrame(step)
      }
    }
    dotsAnimationRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(dotsAnimationRef.current)
  }, [replay, links, animation.isPlaying, animation.reducedMotion, animation.frameInterval, focus])

  // The timeline runs along the bottom of the graph, clear of the buttons: the graph spreads out in every
  // direction, so it keeps the full width
  const chartWidth = props.width || 600
  const chartHeight = props.height || 400
  const buttonX = chartWidth - BUTTON_RIGHT_OFFSET

  // The transfers panel opens inside the plot area, and goes where its header is dragged, always within the
  // window. The library popover puts it where this says, relative to its parent element.
  const transfersAnchorRef = useRef(null)
  const transfersPanelRef = useRef(null)
  // Ends a panel drag in progress, so its window listeners don't outlive the chart
  const endPanelDragRef = useRef(null)
  useEffect(() => () => endPanelDragRef.current?.(), [])
  const getPanelOffset = () => panelOffset ?? getDefaultPanelOffset(chartWidth, TRANSFERS_PANEL_WIDTH)
  // A dragged panel keeps the chart's size it was dragged at: once the chart is resized, it's kept within it
  const isPanelResized =
    !!panelOffset && (panelOffset.chartWidth !== chartWidth || panelOffset.chartHeight !== chartHeight)
  const panelLocation = useCallback(
    ({ childRect, popoverRect, parentRect }) => {
      const offset = panelOffset ?? getDefaultPanelOffset(chartWidth, TRANSFERS_PANEL_WIDTH)
      const position = getPanelPosition({
        anchorRect: childRect,
        panelSize: popoverRect,
        offset,
        windowSize: getWindowSize(),
        withinAnchor: isPanelResized,
      })
      return { left: position.left - parentRect.left, top: position.top - parentRect.top }
    },
    [panelOffset, chartWidth, isPanelResized],
  )
  const startPanelDrag = (event) => {
    // Its buttons are buttons, not handles
    if (event.button > 0 || event.target.closest?.('button, .react-autoql-btn')) {
      return
    }
    const panel = transfersPanelRef.current
    const anchorRect = transfersAnchorRef.current?.getBoundingClientRect()
    const panelRect = (panel?.closest('.react-tiny-popover-container') ?? panel)?.getBoundingClientRect()
    if (!anchorRect || !panelRect) {
      return
    }
    event.preventDefault()
    const windowSize = getWindowSize()
    const start = getPanelPosition({
      anchorRect,
      panelSize: panelRect,
      offset: getPanelOffset(),
      windowSize,
      withinAnchor: isPanelResized,
    })
    const startX = event.clientX
    const startY = event.clientY
    const move = (moveEvent) => {
      const position = clampToWindow(
        { left: start.left + moveEvent.clientX - startX, top: start.top + moveEvent.clientY - startY },
        panelRect,
        getWindowSize(),
      )
      setPanelOffset({ x: position.left - anchorRect.left, y: position.top - anchorRect.top, chartWidth, chartHeight })
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      endPanelDragRef.current = null
    }
    endPanelDragRef.current?.()
    endPanelDragRef.current = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const timelineLayout = getTimelineLayout({
    isActive: animation.isActive,
    areaWidth: Math.max(0, buttonX - 10),
    areaHeight: chartHeight,
    seriesCount: 1,
    alwaysBelow: true,
  })
  timelineLayoutRef.current = timelineLayout

  // The timeline's line: the weight in each period (or up to it), or the rows with Count
  const timelineSeries = useMemo(() => {
    if (!animation.isActive) {
      return []
    }
    const weightColumn =
      networkColumns.weightColumnIndex === null ? null : props.columns?.[networkColumns.weightColumnIndex]
    const countFormat = new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US', { maximumFractionDigits: 0 })
    return [
      {
        key: 'network',
        label: weightColumn ? weightColumn.display_name || weightColumn.name : 'Count',
        values: getFrameTotals(animation.frames, cumulative, networkColumns),
        color: getChartColorVars()?.chartColors?.[0] || getThemeValue('accent-color'),
        formatValue: (value) =>
          weightColumn
            ? `${formatElement({ element: value, column: weightColumn, config: formattingConfig })}`
            : countFormat.format(value),
      },
    ]
  }, [animation.isActive, animation.frames, cumulative, networkColumns, props.columns, formattingConfig])

  const scrimIdRef = useRef(`network-replay-timeline-scrim-${uuid()}`)
  // How much of a large network is shown, and where to change it
  const { nodeCount, totalNodeCount, linkCount, totalLinkCount } = networkFilter
  const formatCount = (count) => count.toLocaleString(formattingConfig?.languageCode)
  const shownText =
    nodeCount === totalNodeCount && linkCount === totalLinkCount
      ? null
      : !nodeCount
      ? 'Nothing matches the filters'
      : nodeCount < totalNodeCount
      ? `Showing ${formatCount(nodeCount)} of ${formatCount(totalNodeCount)} nodes`
      : `Showing ${formatCount(linkCount)} of ${formatCount(totalLinkCount)} links`
  // While playing, nodes outside what's shown appear when they're active (dashed): the notice says how many
  const extraText = extraNodeCount ? `+ ${formatCount(extraNodeCount)} active outside these` : null
  const filterNoticeText = [shownText, extraText].filter(Boolean).join(' · ') || null
  // Labels keep clear of the notice and the timeline (with the gap above it), placed again when either changes
  const timelineTop = timelineLayout.placement ? chartHeight - timelineLayout.height - TIMELINE_GAP : null
  labelReservedRef.current = [
    ...(filterNoticeText
      ? [
          {
            left: 0,
            top: 0,
            width: FILTER_NOTICE_X + filterNoticeText.length * FILTER_NOTICE_FONT_SIZE * 0.6 + 4,
            height: FILTER_NOTICE_Y + 5,
          },
        ]
      : []),
    ...(timelineTop === null
      ? []
      : [{ left: 0, top: timelineTop, width: chartWidth, height: chartHeight - timelineTop }]),
  ]
  useEffect(() => {
    nodeLabelsRef.current?.place()
  }, [filterNoticeText, timelineTop, chartWidth])
  const renderFilterNotice = () => {
    if (!filterNoticeText) {
      return null
    }
    const format = formatCount
    const text = filterNoticeText
    const largest =
      maxNodes && totalNodeCount > maxNodes
        ? `The ${format(maxNodes)} largest nodes by total ${amountLabel} are shown, and the links between them. `
        : ''
    return (
      <text
        className='network-filter-notice'
        x={FILTER_NOTICE_X}
        y={FILTER_NOTICE_Y}
        fontSize={FILTER_NOTICE_FONT_SIZE}
        fill={getThemeValue('text-color-secondary')}
        data-tooltip-id={props.chartTooltipID}
        data-tooltip-content={`${largest}${
          extraNodeCount ? 'Dashed nodes are outside these, shown while active. ' : ''
        }Change what's shown with the filter button.`}
      >
        {text}
      </text>
    )
  }

  // The focused node's (or link's) transfers, newest first, in a panel beside the graph. HTML in a popover (a
  // portal), not in a foreignObject, which Safari draws in the wrong place.
  const renderTransfersPanel = () => {
    if (!focus || !focusTransfers) {
      return null
    }
    const { transfers, total } = focusTransfers
    const datum = focus.datum
    const isOpenGroup = focus.kind === 'node' && openGroups.has(focus.id)
    const weightColumn =
      drawnColumns.weightColumnIndex === null ? null : props.columns?.[drawnColumns.weightColumnIndex]
    const timeColumn = timeColumnIndex >= 0 ? props.columns?.[timeColumnIndex] : null
    const format = (element, column) => formatElement({ element, column, config: formattingConfig })
    const countFormat = new Intl.NumberFormat(formattingConfig?.languageCode || 'en-US')
    const getName = (id) => nodesById.get(id)?.name ?? id
    const title = focus.kind === 'link' ? `${datum.source.name} → ${datum.target.name}` : datum.name
    const memberCount = isOpenGroup ? groupMembership?.members.get(focus.id)?.size : undefined
    // A group drawing only its largest members says how many of them it draws
    const shownMemberCount = isOpenGroup ? drawnColumns.openGroups?.shownMembers?.get(focus.id)?.members.size : 0
    const memberCountText =
      shownMemberCount && shownMemberCount < memberCount
        ? `${countFormat.format(shownMemberCount)} of ${countFormat.format(memberCount)}`
        : countFormat.format(memberCount)
    const subtitle = [
      replay ? replay.title : null,
      memberCount ? `${memberCountText} members` : null,
      `${countFormat.format(total)} ${total === 1 ? 'transfer' : 'transfers'}`,
    ]
      .filter(Boolean)
      .join(' · ')
    // A node on both sides drills down on the rows already loaded, which can be limited to any period. Others go
    // to the backend, which can't filter on every period (eg. a running total over a number column).
    const isOrDrilldown = focus.kind !== 'link' && datum.isSender && datum.isReceiver
    const canDrillDown = isOrDrilldown || getPeriodFilter() !== false
    // Drilling down pauses playback, so the timeline stays on the period drilled into
    const drillDown = () => {
      if (animation.isPlaying) {
        animation.pause()
      }
      setPanelClosed(true)
      return focus.kind === 'link' ? drillDownLink(null, focus.datum) : drillDownNode(null, focus.datum)
    }
    // Closing the panel clears the focus, and collapses what it opened: its group, or a link's two groups (not
    // one a focused member is in)
    const closePanel = () => {
      const opened = isOpenGroup ? [focus.id] : (focus.opened ?? []).filter((id) => openGroups.has(id))
      if (opened.length) {
        closeGroups(opened)
      }
      setFocus(null)
    }

    return (
      <div
        className='network-transfers-panel'
        ref={transfersPanelRef}
        style={{ width: TRANSFERS_PANEL_WIDTH, maxHeight: Math.max(0, chartHeight - 2 * PANEL_INSET) }}
      >
        {/* Dragged by its header to move the panel */}
        <div className='network-transfers-header' onPointerDown={startPanelDrag}>
          <div className='network-transfers-heading'>
            <div className='network-transfers-title'>{title}</div>
            <div className='network-transfers-subtitle'>{subtitle}</div>
          </div>
          {/* No Collapse button: closing the panel (×) collapses the group it's for, and so does its dotted circle */}
          <div className='network-transfers-actions'>
            {props.onChartClick &&
              getAutoQLConfig(props.autoQLConfig).enableDrilldowns &&
              (canDrillDown ? (
                <Button size='small' type='primary' onClick={drillDown}>
                  Drill down
                </Button>
              ) : (
                // A disabled button takes no pointer events, so its tooltip is on a wrapper
                <span
                  className='network-transfers-drilldown-disabled'
                  data-tooltip-id={props.chartTooltipID}
                  data-tooltip-html={`${escapeHtml(
                    replay?.title ?? 'This period',
                  )} can't be drilled into. Show all data to drill down.`}
                >
                  <Button size='small' type='primary' disabled>
                    Drill down
                  </Button>
                </span>
              ))}
            <Button
              className='network-transfers-close'
              size='small'
              icon='close'
              iconOnly
              border={false}
              ariaLabel='Close'
              tooltip='Close'
              tooltipID={props.chartTooltipID}
              onClick={closePanel}
            />
          </div>
        </div>
        <div className='network-transfers-list'>
          {transfers.length ? (
            transfers.map((transfer, i) => (
              <div
                key={i}
                className='network-transfers-row'
                onMouseEnter={() => lightLink(transfer.key)}
                onMouseLeave={() => lightLink(null)}
              >
                {timeColumn && (
                  <span className='network-transfers-time'>{format(transfer.row[timeColumnIndex], timeColumn)}</span>
                )}
                <span className='network-transfers-counterparty'>
                  {transfer.sent ? '→ ' : '← '}
                  {getName(transfer.counterparty)}
                </span>
                <span className='network-transfers-amount'>
                  {weightColumn ? format(transfer.row[drawnColumns.weightColumnIndex], weightColumn) : 1}
                </span>
              </div>
            ))
          ) : (
            <div className='network-transfers-empty'>No transfers</div>
          )}
        </div>
        {total > transfers.length && (
          <div className='network-transfers-footer'>
            Showing {countFormat.format(transfers.length)} of {countFormat.format(total)}
          </div>
        )}
      </div>
    )
  }

  const renderTimeline = () => {
    if (!timelineLayout.placement) {
      return null
    }
    const x = 0
    const y = chartHeight - timelineLayout.height
    const textColor = getThemeValue('text-color-primary')
    const background = getThemeValue('background-color-secondary')
    return (
      <>
        {/* The graph fades out under the timeline, so the timeline reads clearly with no hard edge between
            them. Colors are set inline for the exported PNG; the stylesheet keeps them in step with the theme. */}
        <defs>
          <linearGradient id={scrimIdRef.current} x1='0' y1='0' x2='0' y2='1'>
            {TIMELINE_SCRIM_STOPS.map(({ offset, opacity }) => (
              <stop
                key={offset}
                className='network-replay-timeline-scrim-stop'
                offset={offset}
                stopColor={background}
                stopOpacity={opacity}
              />
            ))}
          </linearGradient>
        </defs>
        <rect
          className='network-replay-timeline-scrim'
          x={0}
          y={y - TIMELINE_SCRIM_FADE}
          width={chartWidth}
          height={timelineLayout.height + TIMELINE_SCRIM_FADE + TIMELINE_SCRIM_BLEED}
          fill={`url(#${scrimIdRef.current})`}
          style={{ pointerEvents: 'none' }}
        />
        <TimeAnimationTimeline
          x={x}
          y={y}
          width={timelineLayout.width}
          height={timelineLayout.height}
          frames={animation.frames}
          series={timelineSeries}
          frameIndex={animation.frameIndex}
          cumulative={cumulative}
          textColor={textColor}
          secondaryTextColor={getThemeValue('text-color-secondary') || textColor}
          borderColor={getThemeValue('border-color') || '#D8D8D8'}
          tweenDuration={animation.tweenDuration}
          ease={animation.ease}
          periodDuration={animation.periodDuration}
          onSeek={animation.goToFrame}
          onClose={animation.exit}
          axisLabel={animation.column?.display_name || animation.column?.name}
        />
      </>
    )
  }

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!showFilterDropdown && !showSourceDropdown && !showTargetDropdown && !showAmountDropdown) return

    let mouseDownPos = null
    let mouseDownTarget = null

    const handleMouseDown = (event) => {
      mouseDownPos = { x: event.clientX, y: event.clientY }
      mouseDownTarget = event.target
    }

    const handleMouseUp = (event) => {
      if (!mouseDownPos || !mouseDownTarget) {
        return
      }

      // Check if this was a click (mouse moved less than 5px) vs a drag
      const moveDistance = Math.sqrt(
        Math.pow(event.clientX - mouseDownPos.x, 2) + Math.pow(event.clientY - mouseDownPos.y, 2),
      )
      if (moveDistance > 5) {
        // This was a drag, not a click
        mouseDownPos = null
        mouseDownTarget = null
        return
      }

      const svgElement = chartRef.current
      if (!svgElement) {
        return
      }

      // Don't close if clicking inside a menu (or a popover opened from one) or on a menu button
      if (isInsideNetworkMenu(event.target, svgElement.parentNode)) {
        mouseDownPos = null
        mouseDownTarget = null
        return
      }

      // Close dropdowns for any other click (inside SVG graph area or outside SVG)
      setShowFilterDropdown(false)
      setShowSourceDropdown(false)
      setShowTargetDropdown(false)
      setShowAmountDropdown(false)
      setShowAmountDropdown(false)
      mouseDownPos = null
      mouseDownTarget = null
    }

    const handleClick = (event) => {
      const svgElement = chartRef.current
      if (!svgElement) return

      const clickTarget = event.target
      const isInsideSVG = svgElement.contains(clickTarget) || svgElement === clickTarget

      if (isInsideSVG && !isInsideNetworkMenu(clickTarget, svgElement.parentNode)) {
        setShowFilterDropdown(false)
        setShowSourceDropdown(false)
      setShowTargetDropdown(false)
      setShowAmountDropdown(false)
      }
    }

    // Use a small delay to avoid closing immediately when opening
    const timeoutId = setTimeout(() => {
      // Use capture phase to catch events before they're handled by zoom behavior
      document.addEventListener('mousedown', handleMouseDown, true)
      document.addEventListener('mouseup', handleMouseUp, true)
      document.addEventListener('click', handleClick, true)
    }, 100)

    return () => {
      clearTimeout(timeoutId)
      document.removeEventListener('mousedown', handleMouseDown, true)
      document.removeEventListener('mouseup', handleMouseUp, true)
      document.removeEventListener('click', handleClick, true)
    }
  }, [showFilterDropdown, showSourceDropdown, showTargetDropdown, showAmountDropdown])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      destroyVisualization()
    }
  }, [destroyVisualization])

  // Render - create our own SVG inside the g container
  return (
    <g>
      <svg
        className='react-autoql-network-viz'
        ref={chartRef}
        width={props.width || 600}
        height={props.height || 400}
        viewBox={`0 0 ${props.width || 600} ${props.height || 400}`}
        style={{
          background: 'var(--react-autoql-background-color-secondary, #f9f9f9)',
        }}
        onClick={(e) => {
          // Close dropdown when clicking on the graph (but not on buttons or dropdown)
          if (!isInsideNetworkMenu(e.target, chartRef.current?.parentNode)) {
            setShowFilterDropdown(false)
            setShowSourceDropdown(false)
            setShowTargetDropdown(false)
            setShowAmountDropdown(false)
          }
        }}
      />
      {/* Recenter button */}
      <RecenterButton
        onRecenter={recenter}
        chartTooltipID={props.chartTooltipID}
        chartWidth={props.width || 600}
        buttonX={(props.width || 600) - 37}
        buttonY={10}
      />
      {/* Filter button with dropdown */}
      {(() => {
        const chartWidth = props.width || 600
        const buttonX = chartWidth - 37
        const buttonY = 45 // Right under the recenter button (10 + 30 + 5)
        const buttonSize = 30

        return (
          <NodeFilterButton
            columns={props.columns}
            selectedSourceColumnIndex={drawnSourceColumnIndex}
            selectedTargetColumnIndex={drawnTargetColumnIndex}
            showSenders={showSenders}
            showReceivers={showReceivers}
            showBoth={showBoth}
            setShowSenders={setShowSenders}
            setShowReceivers={setShowReceivers}
            setShowBoth={setShowBoth}
            showFilterDropdown={showFilterDropdown}
            setShowFilterDropdown={setShowFilterDropdown}
            setShowSourceDropdown={setShowSourceDropdown}
            setShowTargetDropdown={setShowTargetDropdown}
            setShowAmountDropdown={setShowAmountDropdown}
            popoverParentElement={props.popoverParentElement}
            chartTooltipID={props.chartTooltipID}
            chartWidth={chartWidth}
            buttonX={buttonX}
            buttonY={buttonY}
            buttonSize={buttonSize}
            maxNodes={maxNodes}
            totalNodeCount={networkFilter.totalNodeCount}
            minAmount={minAmount}
            minConnections={minConnections}
            amountLabel={amountLabel}
            onNetworkFiltersChange={updateNetworkFilters}
            groupNodeColumns={nodeColumns}
            groupByOptions={groupingOptions}
            groupBy={groupBy}
            onGroupByChange={updateGroupBy}
          />
        )
      })()}
      {/* Source and Target column selection buttons */}
      {(() => {
        const chartWidth = props.width || 600
        const buttonX = chartWidth - 37
        const sourceButtonY = 80 // Right under the filter button (45 + 30 + 5)
        const targetButtonY = 115 // Right under the source button (80 + 30 + 5)
        const amountButtonY = 150 // Right under the target button (115 + 30 + 5)
        const buttonSize = 30

        return (
          <ColumnSelector
            columns={props.columns}
            selectedSourceColumnIndex={selectedSourceColumnIndex}
            selectedTargetColumnIndex={selectedTargetColumnIndex}
            selectedAmountColumnIndex={selectedWeightColumnIndex}
            setSelectedSourceColumnIndex={handleSourceColumnChange}
            setSelectedTargetColumnIndex={handleTargetColumnChange}
            setSelectedAmountColumnIndex={handleWeightColumnChange}
            showSourceDropdown={showSourceDropdown}
            showTargetDropdown={showTargetDropdown}
            showAmountDropdown={showAmountDropdown}
            setShowSourceDropdown={setShowSourceDropdown}
            setShowTargetDropdown={setShowTargetDropdown}
            setShowAmountDropdown={setShowAmountDropdown}
            setShowFilterDropdown={setShowFilterDropdown}
            popoverParentElement={props.popoverParentElement}
            chartTooltipID={props.chartTooltipID}
            buttonX={buttonX}
            sourceButtonY={sourceButtonY}
            targetButtonY={targetButtonY}
            amountButtonY={amountButtonY}
            buttonSize={buttonSize}
          />
        )
      })()}
      {/* The transfers panel, in the plot area (or where it was dragged to) while a node or link is focused, until
          it's closed by drilling down */}
      <Popover
        ref={transfersAnchorRef}
        containerClassName='network-transfers-popover'
        contentClassName='network-transfers-popover-content'
        isOpen={!!focus && !isPanelClosed}
        content={renderTransfersPanel}
        parentElement={props.popoverParentElement}
        boundaryElement={props.popoverParentElement}
        contentLocation={panelLocation}
      >
        <rect
          className='network-transfers-anchor'
          x={0}
          y={0}
          width={chartWidth}
          height={chartHeight}
          fill='none'
          pointerEvents='none'
        />
      </Popover>
      {renderTimeline()}
      {renderFilterNotice()}
      <TimeAnimationControl
        animation={animation}
        columns={props.columns}
        x={buttonX}
        y={PLAY_BUTTON_Y}
        size={BUTTON_SIZE}
        chartTooltipID={props.chartTooltipID}
      />
      {/* Separate tooltip IDs for nodes and links to avoid conflicts with float prop */}
      <Tooltip tooltipId={`${props.chartTooltipID}-links`} float={true} />
    </g>
  )
})

ChataNetworkGraph.displayName = 'ChataNetworkGraph'

ChataNetworkGraph.propTypes = {
  ...chartPropTypes,
  data: PropTypes.array.isRequired,
  columns: PropTypes.array.isRequired,
  height: PropTypes.number,
  width: PropTypes.number,
  networkColumnConfig: PropTypes.shape({
    sourceColumnIndex: PropTypes.number,
    targetColumnIndex: PropTypes.number,
    // weightColumnIndex -1 (NETWORK_WEIGHT_COUNT_SENTINEL) = weight by row count per edge
    weightColumnIndex: PropTypes.number,
  }),
  onNetworkColumnChange: PropTypes.func,
  // Playing over time saves its settings under `timeAnimation`; cutting a large network down and grouping it,
  // under network*
  initialChartControls: PropTypes.shape({
    timeAnimation: PropTypes.shape({}),
    // 0 (or null, saved before): every node
    networkMaxNodes: PropTypes.number,
    networkMinAmount: PropTypes.number,
    networkMinConnections: PropTypes.number,
    // Grouping each side's nodes by a column (a side not grouped keeps its node column); false (or null, saved
    // before): not grouped
    networkGroupBy: PropTypes.oneOfType([
      PropTypes.oneOf([false]),
      PropTypes.shape({
        sourceColumnIndex: PropTypes.number,
        targetColumnIndex: PropTypes.number,
      }),
    ]),
  }),
  onChartControlsChange: PropTypes.func,
}

ChataNetworkGraph.defaultProps = {
  ...chartDefaultProps,
  height: 400,
  width: 600,
}

export default ChataNetworkGraph
