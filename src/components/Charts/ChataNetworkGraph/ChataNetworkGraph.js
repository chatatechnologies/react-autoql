import React, { useEffect, useRef, useState, useCallback, forwardRef, useMemo } from 'react'
import PropTypes from 'prop-types'
import { v4 as uuid } from 'uuid'
import { select } from 'd3-selection'
import 'd3-transition'
import { drag } from 'd3-drag'
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide } from 'd3-force'
import { zoom, zoomIdentity, zoomTransform } from 'd3-zoom'
import {
  findNetworkColumns,
  formatElement,
  getAutoQLConfig,
  getChartColorVars,
  getDataFormatting,
  getThemeValue,
} from 'autoql-fe-utils'
import { chartDefaultProps, chartPropTypes } from '../chartPropHelpers'
import { Tooltip } from '../../Tooltip'
import ColumnSelector from './ColumnSelector'
import NodeFilterButton from './NodeFilterButton'
import RecenterButton from './RecenterButton'
import { DEFAULT_NETWORK_MAX_NODES, filterNetworkRows } from './networkFilters'
import {
  findNetworkGroupings,
  getGroupingLabel,
  getGroupMembership,
  getMemberLabel,
  isSameGrouping,
} from './networkGrouping'
import {
  MAX_REPLAY_FADES,
  REPLAY_FADE_DURATION,
  REPLAY_FADED_NODE_OPACITY,
  REPLAY_FADED_OPACITY,
  addNetworkActivity,
  aggregateNetworkRows,
  getFrameTotals,
  getLinkDatumKey,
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

const escapeHtml = (value = '') =>
  `${value}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The box around every node. A loop, not Math.min(...): spreading tens of thousands of values goes past
// Safari's argument limit, and it's one pass instead of four.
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
  const applyReplayRef = useRef(null)
  // Each drawn link by its key and node by its id, and the links and nodes drawn in full for the period shown
  // (null: all of them), so a period only touches what changes
  const linkElementsRef = useRef(new Map())
  const nodeElementsRef = useRef(new Map())
  const appliedReplayRef = useRef(null)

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
  // Nodes can be grouped by a column that describes them, eg. each wallet's organization (see
  // networkGrouping.js). A large network opens grouped; a choice made here is saved with the chart, as column
  // indices only. A saved grouping that's no longer found falls back to the default, without saving it.
  const groupingOptions = useMemo(() => {
    const { groupings, nodeCount } = findNetworkGroupings(props.data || [], props.columns || [], nodeColumns)
    return {
      nodeCount,
      groupings: groupings.map((grouping) => ({ ...grouping, label: getGroupingLabel(props.columns, grouping) })),
    }
  }, [props.data, props.columns, nodeColumns])
  // undefined until a grouping is picked here
  const [pickedGroupBy, setPickedGroupBy] = useState(undefined)
  const savedGroupBy = props.initialChartControls?.networkGroupBy
  const groupBy = useMemo(() => {
    const choice = pickedGroupBy !== undefined ? pickedGroupBy : savedGroupBy
    if (choice === null) {
      return null
    }
    const found =
      groupingOptions.groupings.find((grouping) => isSameGrouping(grouping, choice)) ??
      (groupingOptions.nodeCount > DEFAULT_NETWORK_MAX_NODES ? groupingOptions.groupings[0] : undefined)
    return found ? { sourceColumnIndex: found.sourceColumnIndex, targetColumnIndex: found.targetColumnIndex } : null
    // The saved choice by its indices: the host can pass a new controls object on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    groupingOptions,
    pickedGroupBy,
    savedGroupBy === null,
    savedGroupBy?.sourceColumnIndex,
    savedGroupBy?.targetColumnIndex,
  ])
  const updateGroupBy = (next) => {
    const networkGroupBy = next
      ? { sourceColumnIndex: next.sourceColumnIndex, targetColumnIndex: next.targetColumnIndex }
      : null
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
  const memberLabel = getMemberLabel(props.columns, nodeColumns)
  // A large network is cut down to its largest nodes, and optionally by amount and connections (see
  // networkFilters.js). The graph and its time animation are drawn from what's left. Saved with the chart.
  const weightColumn =
    networkColumns.weightColumnIndex === null ? null : props.columns?.[networkColumns.weightColumnIndex]
  const amountLabel = weightColumn ? weightColumn.display_name || weightColumn.name : 'Count'
  const savedControls = props.initialChartControls || {}
  const [maxNodes, setMaxNodes] = useState(
    savedControls.networkMaxNodes !== undefined ? savedControls.networkMaxNodes : DEFAULT_NETWORK_MAX_NODES,
  )
  const [minAmount, setMinAmount] = useState(savedControls.networkMinAmount ?? null)
  const [minConnections, setMinConnections] = useState(savedControls.networkMinConnections ?? 1)
  const updateNetworkFilters = (updates) => {
    const next = { networkMaxNodes: maxNodes, networkMinAmount: minAmount, networkMinConnections: minConnections }
    if ('maxNodes' in updates) {
      setMaxNodes(updates.maxNodes)
      next.networkMaxNodes = updates.maxNodes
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

  // The columns drawn as nodes and as the weight aren't offered as the time to play over
  const animation = useTimeAnimation({
    data: networkFilter.rows,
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
    const period = aggregateNetworkRows(getPeriodRows(frames, frameIndex, cumulative), networkColumns)
    let shown = period
    if (cumulative) {
      const previous = runningTotalRef.current
      const followsOn =
        previous?.frames === frames &&
        previous.networkColumns === networkColumns &&
        previous.frameIndex === frameIndex - 1
      shown = followsOn ? addNetworkActivity(previous.shown, period) : aggregateNetworkRows(frame.rows, networkColumns)
      runningTotalRef.current = { frames, networkColumns, frameIndex, shown }
    }
    return {
      key: `${frame.key}|${cumulative}`,
      title: cumulative ? `Through ${frame.label}` : frame.label,
      shown,
      period,
    }
  }, [animation.isActive, animation.frames, animation.frameIndex, cumulative, networkColumns])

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

    // Calculate bounds of all nodes
    const bounds = getNodeBounds(nodes)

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
      // Use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = drawnTargetColumnIndex ?? detected.targetColumnIndex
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
      selectedWeightColumnIndex,
    ],
  )

  // Generate tooltip HTML for network nodes
  const generateNodeTooltipHTML = useCallback(
    (d) => {
      // Get column info for proper formatting and labels - use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = drawnTargetColumnIndex ?? detected.targetColumnIndex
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

      // A group says how many of the network's own nodes it holds
      const memberCount = groupMembership?.members.get(d?.id)?.size
      const membersLine = memberCount ? `${countFmt.format(memberCount)} ${memberLabel}<br/>` : ''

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
      selectedWeightColumnIndex,
      groupMembership,
      memberLabel,
    ],
  )

  // Process network data from tabular data
  const processNetworkData = useCallback((data, columns, sourceColIndex, targetColIndex, weightColIndex) => {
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
      const source = formatNodeName(row[sourceColumnIndex])
      const target = formatNodeName(row[targetColumnIndex])
      const weight =
        countAsWeight || weightColumnIndex === -1 || weightColumnIndex === null
          ? 1
          : parseFloat(row[weightColumnIndex]) || 1 // -1 here = auto-detect found no numeric column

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
      const rawSourceValue = row[sourceColumnIndex]
      const rawTargetValue = row[targetColumnIndex]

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

  // Helper function to handle node click (drilldown)
  const handleNodeClick = useCallback(
    (event, nodeData) => {
      // Close any open popovers when clicking on a node
      setShowFilterDropdown(false)
      setShowSourceDropdown(false)
      setShowTargetDropdown(false)
      setShowAmountDropdown(false)

      // Validate nodeData
      if (!nodeData || !nodeData.id) {
        return
      }

      if (!props.onChartClick) {
        return
      }

      // Use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = drawnTargetColumnIndex ?? detected.targetColumnIndex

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

      const periodFilter = getPeriodFilter()
      if (periodFilter === false) {
        return
      }

      // Special case: node is both sender and receiver - use OR filter
      if (nodeData.isSender && nodeData.isReceiver) {
        // The OR filter runs on the rows already loaded, so it can't be limited to a period as well
        if (periodFilter) {
          return
        }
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
        })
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
    [
      props.columns,
      props.onChartClick,
      props.data,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      setShowFilterDropdown,
      setShowSourceDropdown,
      setShowTargetDropdown,
    ],
  )

  // Helper function to handle link click (drilldown)
  const handleLinkClick = useCallback(
    (event, linkData) => {
      // Close any open popovers when clicking on a link
      setShowFilterDropdown(false)
      setShowSourceDropdown(false)
      setShowTargetDropdown(false)
      setShowAmountDropdown(false)

      if (!props.onChartClick) {
        return
      }

      // Use selected columns or fall back to auto-detected
      const detected = findNetworkColumns(props.columns)
      const sourceColumnIndex = drawnSourceColumnIndex ?? detected.sourceColumnIndex
      const targetColumnIndex = drawnTargetColumnIndex ?? detected.targetColumnIndex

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
    [
      props.columns,
      props.onChartClick,
      props.data,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      setShowFilterDropdown,
      setShowSourceDropdown,
      setShowTargetDropdown,
    ],
  )

  // Helper functions
  const formatNodeName = useCallback((name) => {
    if (typeof name === 'string') {
      return name.trim()
    }
    return String(name || 'Unknown')
  }, [])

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
        return Math.max(2, scaleFn(getNodeMagnitude(d)))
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

    if (!event.active) simulationRef.current?.alphaTarget(0.4).restart()
    d.fx = d.x
    d.fy = d.y
  }, [])

  const dragged = useCallback((event, d) => {
    // Check if mouse moved more than 5 pixels (indicating a drag, not a click)
    if (dragStateRef.current.startPos) {
      const moveDistance = Math.sqrt(
        Math.pow(event.x - dragStateRef.current.startPos.x, 2) + Math.pow(event.y - dragStateRef.current.startPos.y, 2),
      )
      if (moveDistance > 5) {
        dragStateRef.current.isDragging = true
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
          handleNodeClick(event, d)
        }, 0)
      }

      // Reset drag state
      dragStateRef.current = { isDragging: false, startPos: null, nodeData: null }

      // Re-enable all tooltips after drag (restore tooltip-id, HTML was preserved)
      const svg = select(chartRef.current)
      svg.selectAll('.node').attr('data-tooltip-id', props.chartTooltipID).style('pointer-events', 'all')
      svg.selectAll('.link.hover-layer').attr('data-tooltip-id', props.chartTooltipID).style('pointer-events', 'all')

      // Mark user interaction complete so future auto-stop applies only to initial animation
      if (window.userInteracting !== undefined) {
        window.userInteracting = false
      }
    },
    [props.chartTooltipID, handleNodeClick],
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

  // Update visibility of nodes and links based on filters without recreating
  const updateVisibility = useCallback(() => {
    if (!nodeSelectionRef.current || !linkSelectionRef.current) {
      return
    }

    const visibleNodeIds = new Set()

    // Update node visibility
    nodeSelectionRef.current.each(function (d) {
      // Add null check
      if (!d) return
      const isSenderOnly = d.isSender && !d.isReceiver
      const isReceiverOnly = d.isReceiver && !d.isSender
      const isBoth = d.isSender && d.isReceiver

      let shouldShow = false
      if (isBoth) shouldShow = showBoth
      else if (isSenderOnly) shouldShow = showSenders
      else if (isReceiverOnly) shouldShow = showReceivers

      const nodeElement = select(this)
      if (shouldShow) {
        nodeElement.style('display', null)
        visibleNodeIds.add(d.id)
      } else {
        nodeElement.style('display', 'none')
      }
    })

    // Update link visibility (both hover layer and visible links)
    const svg = select(chartRef.current)
    if (svg) {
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
    }

    // Don't restart simulation - just hide/show nodes to keep them still
  }, [showSenders, showReceivers, showBoth])

  // Create network visualization
  const createNetworkVisualization = useCallback(() => {
    const { height, width, deltaX, deltaY, innerHeight, innerWidth } = props

    if (!nodes.length || !links.length) {
      return
    }

    // Use requestAnimationFrame to ensure DOM is ready (like pie chart)
    requestAnimationFrame(() => {
      // Remove any existing visualization
      destroyVisualization()

      // Get our SVG element
      const svgElement = chartRef.current
      if (!svgElement) {
        return
      }

      const svg = select(svgElement)

      // Create container for links and nodes with zoom support
      const container = svg.append('g')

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

      // Add zoom behavior
      let isProgrammaticZoom = false // Flag to track programmatic zoom updates
      let currentTransform = { x: deltaX || 0, y: deltaY || 0, k: 1.0 } // Track current transform for smooth interpolation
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
        })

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
          handleLinkClick(event, d)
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

      // The dots that run along links while playing over time, over the links and under the nodes
      dotsLayerRef.current = container.append('g').attr('class', 'network-replay-dots')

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
      // A new graph is drawn in full
      appliedReplayRef.current = null

      // Set initial positions spread out in a reasonable area
      const spreadRadius = Math.min(chartWidth, chartHeight) * 0.2 // Reasonable spread

      nodes.forEach((d, i) => {
        // Spread nodes in a circle initially
        const angle = (i / nodes.length) * 2 * Math.PI
        const radius = spreadRadius * (0.5 + Math.random() * 0.5) // Add some randomness
        d.x = centerX + radius * Math.cos(angle)
        d.y = centerY + radius * Math.sin(angle)
      })

      // Start with a reasonable scale to see the network (will be adjusted dynamically)
      const initialScale = 1.0 // Start at normal scale, let dynamic zooming handle the rest
      const initialTransform = `translate(${deltaX || 0}, ${deltaY || 0}) scale(${initialScale})`
      container.attr('transform', initialTransform)

      // Initialize zoom behavior's state to match the initial transform
      // This prevents jumps on the first zoom
      const initialZoomTransform = zoomIdentity.translate(deltaX || 0, deltaY || 0).scale(initialScale)
      svg.call(zoomBehavior.transform, initialZoomTransform)

      // Set initial visibility based on filters
      updateVisibility()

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

      // Update positions on simulation tick with dynamic zooming
      let initialZooming = true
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

      simulation.on('tick', () => {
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

        if (!nodeSelectionRef.current) return
        nodeSelectionRef.current.attr('cx', (d) => d.x).attr('cy', (d) => d.y)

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
        }
      })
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
    updateVisibility,
    handleLinkClick,
    handleNodeClick,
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

    const processedData = processNetworkData(
      data,
      columns,
      drawnSourceColumnIndex,
      drawnTargetColumnIndex,
      selectedWeightColumnIndex,
    )

    setNodes(processedData.nodes)
    setLinks(processedData.links)
  }, [
    networkFilter.rows,
    props.columns,
    processNetworkData,
    drawnSourceColumnIndex,
    drawnTargetColumnIndex,
    selectedWeightColumnIndex,
  ])

  // Create visualization when nodes/links change
  useEffect(() => {
    if (nodes.length > 0 && links.length > 0) {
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
    return `${getPeriodTitle()}${generateNodeTooltipHTML({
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

  // Fades the links and nodes with nothing in the period being shown. Restyles the graph in place: it's never
  // rebuilt for a period. Opacity is set as an attribute so the exported PNG shows the period too.
  const applyReplay = () => {
    if (!chartRef.current || !nodeSelectionRef.current) {
      return
    }
    const shown = replay?.shown
    const next = shown ? { links: new Set(shown.links.keys()), nodes: new Set(shown.nodes.keys()) } : null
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

    // Fades in and out smoothly, done before the next period comes in. Read from the ref, since a graph
    // rebuilt during playback calls this from the build. Too many at once change straight away.
    const current = animationRef.current
    const fadeDuration =
      current?.reducedMotion || changes.length > MAX_REPLAY_FADES
        ? 0
        : Math.min(REPLAY_FADE_DURATION, (current?.frameInterval ?? 0) / 2)
    changes.forEach(([element, opacity]) => {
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
    })

    // The tooltip showing now changes with the period
    const hovered = hoveredRef.current
    if (hovered && chartRef.current?.contains(hovered.element)) {
      writeTooltip(hovered.element, hovered.kind, hovered.d)
    }
  }
  applyReplayRef.current = applyReplay

  useEffect(() => {
    applyReplay()
  }, [replay])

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

  // While playing, a beam of light runs along each of the period's busiest links over the period's time,
  // following the nodes if they're still settling or being dragged. A pause holds the beams where they are;
  // another period, closing the timeline, or reduced motion takes them off.
  useEffect(() => {
    cancelAnimationFrame(dotsAnimationRef.current)
    // A layer from a graph that's since been rebuilt has been removed from the chart
    const layer = dotsLayerRef.current
    if (!layer || !chartRef.current?.contains(layer.node())) {
      return
    }

    if (!replay || animation.reducedMotion || dotsRef.current.key !== replay.key) {
      layer.selectAll('*').remove()
      dotsRef.current = { key: null, progress: 0, beams: [] }
      if (!replay || animation.reducedMotion || !animation.isPlaying) {
        return
      }

      const linksByKey = new Map(links.map((link) => [getLinkDatumKey(link), link]))
      const dots = getReplayDots(replay.period).filter((dot) => linksByKey.has(dot.key))
      const largestWeight = Math.abs(dots[0]?.weight) || 1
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
      dotsRef.current = { key: replay.key, progress: 0, beams }
      drawBeams(beams, 0)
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
  }, [replay, links, animation.isPlaying, animation.reducedMotion, animation.frameInterval])

  // The timeline runs along the bottom of the graph, clear of the buttons: the graph spreads out in every
  // direction, so it keeps the full width
  const chartWidth = props.width || 600
  const chartHeight = props.height || 400
  const buttonX = chartWidth - BUTTON_RIGHT_OFFSET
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
  const renderFilterNotice = () => {
    const { nodeCount, totalNodeCount, linkCount, totalLinkCount } = networkFilter
    if (nodeCount === totalNodeCount && linkCount === totalLinkCount) {
      return null
    }
    const format = (count) => count.toLocaleString(formattingConfig?.languageCode)
    const text = !nodeCount
      ? 'Nothing matches the filters'
      : nodeCount < totalNodeCount
      ? `Showing ${format(nodeCount)} of ${format(totalNodeCount)} nodes`
      : `Showing ${format(linkCount)} of ${format(totalLinkCount)} links`
    const largest =
      maxNodes && totalNodeCount > maxNodes
        ? `The ${format(maxNodes)} largest nodes by total ${amountLabel} are shown, and the links between them. `
        : ''
    return (
      <text
        className='network-filter-notice'
        x={10}
        y={20}
        fontSize={11}
        fill={getThemeValue('text-color-secondary')}
        data-tooltip-id={props.chartTooltipID}
        data-tooltip-content={`${largest}Change what's shown with the filter button.`}
      >
        {text}
      </text>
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

      // Check if click is inside the SVG element
      const clickTarget = event.target
      const isInsideSVG = svgElement.contains(clickTarget) || svgElement === clickTarget

      // Check if click is inside dropdown
      const checkElement = (el) => {
        if (!el) return false

        // Check for SVG elements (filter dropdown)
        const svgClass = el.getAttribute?.('class') || ''
        if (svgClass) {
          if (
            svgClass.includes('filter-dropdown') ||
            svgClass.includes('filter-dropdown-item-rect') ||
            svgClass.includes('filter-dropdown-item-text') ||
            svgClass.includes('filter-dropdown-background') ||
            svgClass.includes('filter-button') ||
            svgClass.includes('node-filter-button') ||
            svgClass.includes('source-button') ||
            svgClass.includes('source-dropdown') ||
            svgClass.includes('target-button') ||
            svgClass.includes('target-dropdown') ||
            svgClass.includes('amount-button') ||
            svgClass.includes('amount-dropdown')
          ) {
            return true
          }
        }

        // Check for HTML elements (column selection dropdowns inside foreignObject)
        // Check both className property and class attribute
        const htmlClass = el.className || el.getAttribute?.('class') || ''
        if (htmlClass) {
          const classString = typeof htmlClass === 'string' ? htmlClass : htmlClass.baseVal || ''
          if (
            classString.includes('source-dropdown-item') ||
            classString.includes('target-dropdown-item') ||
            classString.includes('amount-dropdown-item') ||
            classString.includes('source-dropdown') ||
            classString.includes('target-dropdown') ||
            classString.includes('amount-dropdown')
          ) {
            return true
          }
        }

        // Check if element is a foreignObject (which contains the column dropdowns)
        const tagName = el.tagName?.toLowerCase() || ''
        if (tagName === 'foreignobject') {
          return true
        }

        return false
      }

      let current = clickTarget
      let isInsideDropdown = false
      // Traverse up the DOM tree, checking both parentElement and parentNode
      // to handle both HTML and SVG elements
      for (let i = 0; i < 30 && current; i++) {
        if (checkElement(current)) {
          isInsideDropdown = true
          break
        }

        // Move to parent - try both parentElement (HTML) and parentNode (SVG)
        const parent = current.parentElement || current.parentNode

        // Stop if we've reached the SVG element or document body
        if (parent === svgElement || parent === document.body || !parent) {
          break
        }

        current = parent
      }

      // Don't close if clicking inside dropdown or filter button
      if (isInsideDropdown) {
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

      // Check if click is inside dropdown
      const checkElement = (el) => {
        if (!el) return false

        // Check for SVG elements (filter dropdown)
        const svgClass = el.getAttribute?.('class') || ''
        if (svgClass) {
          if (
            svgClass.includes('filter-dropdown') ||
            svgClass.includes('filter-dropdown-item-rect') ||
            svgClass.includes('filter-dropdown-item-text') ||
            svgClass.includes('filter-dropdown-background') ||
            svgClass.includes('filter-button') ||
            svgClass.includes('node-filter-button') ||
            svgClass.includes('source-button') ||
            svgClass.includes('source-dropdown') ||
            svgClass.includes('target-button') ||
            svgClass.includes('target-dropdown') ||
            svgClass.includes('amount-button') ||
            svgClass.includes('amount-dropdown')
          ) {
            return true
          }
        }

        // Check for HTML elements (column selection dropdowns inside foreignObject)
        // Check both className property and class attribute
        const htmlClass = el.className || el.getAttribute?.('class') || ''
        if (htmlClass) {
          const classString = typeof htmlClass === 'string' ? htmlClass : htmlClass.baseVal || ''
          if (
            classString.includes('source-dropdown-item') ||
            classString.includes('target-dropdown-item') ||
            classString.includes('amount-dropdown-item') ||
            classString.includes('source-dropdown') ||
            classString.includes('target-dropdown') ||
            classString.includes('amount-dropdown')
          ) {
            return true
          }
        }

        // Check if element is a foreignObject (which contains the column dropdowns)
        const tagName = el.tagName?.toLowerCase() || ''
        if (tagName === 'foreignobject') {
          return true
        }

        return false
      }

      let current = clickTarget
      let isInsideDropdown = false
      // Traverse up the DOM tree, checking both parentElement and parentNode
      // to handle both HTML and SVG elements
      for (let i = 0; i < 30 && current; i++) {
        if (checkElement(current)) {
          isInsideDropdown = true
          break
        }

        // Move to parent - try both parentElement (HTML) and parentNode (SVG)
        const parent = current.parentElement || current.parentNode

        // Stop if we've reached the SVG element or document body
        if (parent === svgElement || parent === document.body || !parent) {
          break
        }

        current = parent
      }

      if (!isInsideDropdown && isInsideSVG) {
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
          const target = e.target
          const tagName = target.tagName?.toLowerCase()
          const className = target.getAttribute?.('class') || ''

          // Helper function to check if element is inside a dropdown or button
          const checkElement = (el) => {
            if (!el) return false

            // Check tag name first
            const elTagName = el.tagName?.toLowerCase() || ''
            if (elTagName === 'foreignobject') {
              return true
            }

            // Check for SVG elements - be more specific about button rects
            const svgClass = el.getAttribute?.('class') || ''
            if (svgClass) {
              // Only consider it "inside" if it's actually a button rect, not just a button group
              if (
                svgClass.includes('filter-button-rect') ||
                svgClass.includes('recenter-button-rect') ||
                svgClass.includes('source-button-rect') ||
                svgClass.includes('target-button-rect') ||
                svgClass.includes('amount-button-rect')
              ) {
                return true
              }
            }

            // Check for HTML elements (popover content)
            const htmlClass = el.className || el.getAttribute?.('class') || ''
            if (htmlClass) {
              const classString = typeof htmlClass === 'string' ? htmlClass : htmlClass.baseVal || ''
              if (
                classString.includes('source-dropdown-item') ||
                classString.includes('target-dropdown-item') ||
                classString.includes('filter-dropdown-item') ||
                classString.includes('source-dropdown-popover-content') ||
                classString.includes('target-dropdown-popover-content') ||
                classString.includes('filter-dropdown-popover-content') ||
                classString.includes('source-dropdown-container') ||
                classString.includes('target-dropdown-container') ||
                classString.includes('filter-dropdown-container') ||
                classString.includes('amount-dropdown-item') ||
                classString.includes('amount-dropdown-popover-content') ||
                classString.includes('amount-dropdown-container')
              ) {
                return true
              }
            }

            return false
          }

          // Check if we're clicking on a button rect specifically - if so, don't close (let button handle it)
          const isButtonRect =
            tagName === 'rect' &&
            (className.includes('source-button-rect') ||
              className.includes('target-button-rect') ||
              className.includes('amount-button-rect') ||
              className.includes('filter-button-rect') ||
              className.includes('recenter-button-rect'))

          // Check if we're inside a button or popover by walking up the parent chain
          let current = target
          let isInsideButtonOrDropdown = false
          for (let i = 0; i < 30 && current; i++) {
            if (checkElement(current)) {
              isInsideButtonOrDropdown = true
              break
            }
            const parent = current.parentElement || current.parentNode
            if (parent === chartRef.current || !parent || parent === document.body) {
              break
            }
            current = parent
          }

          // Close popovers if clicking on SVG background or graph elements, but not on buttons/popovers
          // Always close when clicking on the SVG itself (background) or graph elements
          if (!isButtonRect && !isInsideButtonOrDropdown) {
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
            minAmount={minAmount}
            minConnections={minConnections}
            amountLabel={amountLabel}
            onNetworkFiltersChange={updateNetworkFilters}
            groupings={groupingOptions.groupings}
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
    networkMaxNodes: PropTypes.number,
    networkMinAmount: PropTypes.number,
    networkMinConnections: PropTypes.number,
    // Grouping nodes by a column that describes them (null: not grouped)
    networkGroupBy: PropTypes.shape({
      sourceColumnIndex: PropTypes.number,
      targetColumnIndex: PropTypes.number,
    }),
  }),
  onChartControlsChange: PropTypes.func,
}

ChataNetworkGraph.defaultProps = {
  ...chartDefaultProps,
  height: 400,
  width: 600,
}

export default ChataNetworkGraph
