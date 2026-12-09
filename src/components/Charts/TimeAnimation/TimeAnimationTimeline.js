import React, { useLayoutEffect, useMemo, useRef } from 'react'
import PropTypes from 'prop-types'
import { line as d3Line } from 'd3-shape'
import { scaleLinear } from 'd3-scale'
import { select } from 'd3-selection'
import 'd3-transition'

import './TimeAnimation.scss'

const TITLE_FONT_SIZE = 11 // Same size as the chart labels; bold sets it apart
const VALUE_FONT_SIZE = 11
const AXIS_FONT_SIZE = 9
const TITLE_HEIGHT = 22
const LEGEND_ROW_HEIGHT = 15
const AXIS_HEIGHT = 14
const CLOSE_SIZE = 16
const PADDING = 6
const SWATCH_SIZE = 8
const SWATCH_GAP = 5
const LEGEND_GAP = 10
const SPARK_TOP_PADDING = 6
// Room between the axis title and the first and last periods' labels, and the least room those labels need
// for the title to fit between them
const AXIS_TITLE_GAP = 12
const AXIS_END_MIN_WIDTH = 40
// Smallest sparkline that's still readable
const SPARK_MIN_HEIGHT = 40

const truncate = (text, width, fontSize = AXIS_FONT_SIZE) => {
  const maxChars = Math.floor(width / (fontSize * 0.6))
  if (text.length <= maxChars) {
    return text
  }
  return maxChars > 3 ? `${text.substring(0, maxChars - 1)}…` : ''
}

const getHeaderHeight = (seriesCount) => TITLE_HEIGHT + LEGEND_ROW_HEIGHT * Math.max(1, seriesCount)

// The least height that fits the legend and a readable sparkline, for charts sizing the timeline
export const getTimelineMinHeight = (seriesCount) => getHeaderHeight(seriesCount) + SPARK_MIN_HEIGHT + AXIS_HEIGHT

// The timeline sits beside the chart when there's room, otherwise under it
const TIMELINE_BESIDE_MIN_WIDTH = 480
const TIMELINE_MIN_WIDTH = 150
// Width the timeline gets beside the chart when there's no spare room to give it
const TIMELINE_MAX_WIDTH = 300
const TIMELINE_WIDTH_RATIO = 0.3
const TIMELINE_BELOW_HEIGHT = 80
// Beside the chart, the timeline is at least this tall, with this much more line chart than the least it needs
const TIMELINE_BESIDE_MIN_HEIGHT = 100
const TIMELINE_SPARK_ROOM = 30
export const TIMELINE_GAP = 16

// Where the timeline goes in a chart's area, and how much of the area is left for the chart. The chart is
// the focus: beside it, the timeline gets a modest share of the width, and only as much height as its lines
// need; under it, the timeline is tall enough for a legend row per series. `alwaysBelow` keeps it under the
// chart whatever the width (eg. the network graph, which spreads out in every direction).
export const getTimelineLayout = ({ isActive, areaWidth, areaHeight, seriesCount, alwaysBelow = false }) => {
  if (!isActive) {
    return { placement: null, width: 0, height: 0, plotWidth: areaWidth, plotHeight: areaHeight }
  }
  const minHeight = getTimelineMinHeight(seriesCount)
  if (!alwaysBelow && areaWidth >= TIMELINE_BESIDE_MIN_WIDTH) {
    const width = Math.min(TIMELINE_MAX_WIDTH, Math.max(TIMELINE_MIN_WIDTH, areaWidth * TIMELINE_WIDTH_RATIO))
    return {
      placement: 'beside',
      width,
      height: Math.min(areaHeight, Math.max(TIMELINE_BESIDE_MIN_HEIGHT, minHeight + TIMELINE_SPARK_ROOM)),
      plotWidth: Math.max(0, areaWidth - width - TIMELINE_GAP),
      plotHeight: areaHeight,
    }
  }
  const height = Math.max(TIMELINE_BELOW_HEIGHT, minHeight)
  return {
    placement: 'below',
    width: areaWidth,
    height,
    plotWidth: areaWidth,
    plotHeight: Math.max(0, areaHeight - height - TIMELINE_GAP),
  }
}

const getYScale = (values, top, bottom) => {
  const finite = values.filter(Number.isFinite)
  const min = Math.min(0, ...finite)
  const max = Math.max(0, ...finite)
  return scaleLinear()
    .domain([min, max === min ? min + 1 : max])
    .range([bottom, top])
}

// The period being shown, a legend with each series' color, name and value in that period, and one line
// chart of every series over all periods, with a marker on the current one. Each period has an equal slice of
// the width, its point in the middle. While playing, the marker runs across each period's slice at a constant
// speed, so it runs from the start to the end without stopping and goes straight back to the start when
// playback loops. Click or drag along the chart to jump to a period. Series can be in different units, so each line has its own vertical scale: the
// lines show how each one rises and falls over time, and the legend gives their actual values.
// Chart-agnostic: it only needs the frames, a value per frame for each series, and a box to draw in.
const TimeAnimationTimeline = ({
  x,
  y,
  width,
  height,
  frames,
  series,
  frameIndex,
  cumulative,
  textColor,
  secondaryTextColor,
  borderColor,
  tweenDuration,
  ease,
  periodDuration,
  onSeek,
  onClose,
  axisLabel,
}) => {
  const isDragging = useRef(false)
  const markerRef = useRef(null)
  const dotRefs = useRef([])
  // Where the marker is drawn right now, mid-glide included, as a period index (eg. 2.3), and the period it
  // was last drawn for
  const markerPositionRef = useRef(null)
  const markerFrameIndexRef = useRef(null)
  // The glide across the current period while playing: when it ends, and how long a period lasts
  const glideRef = useRef(null)

  const sparkX = PADDING
  const sparkWidth = Math.max(0, width - 2 * PADDING)
  const sparkTop = getHeaderHeight(series.length) + SPARK_TOP_PADDING
  const sparkBottom = Math.max(sparkTop, height - AXIS_HEIGHT)

  // Each period's slice runs from half a period before its point to half a period after
  const xScale = useMemo(
    () =>
      scaleLinear()
        .domain([-0.5, Math.max(0, frames.length - 1) + 0.5])
        .range([sparkX, sparkX + sparkWidth]),
    [frames.length, sparkX, sparkWidth],
  )

  const lines = useMemo(
    () =>
      series.map(({ values }) => {
        const yScale = getYScale(values, sparkTop, sparkBottom)
        const getY = (value) => yScale(Number.isFinite(value) ? value : 0)
        // Where the line is part way between two periods (before the first and after the last, level)
        const getYAt = (position) => {
          const clamped = Math.max(0, Math.min(values.length - 1, position))
          const before = Math.floor(clamped)
          const after = Math.min(values.length - 1, before + 1)
          return getY(values[before]) + (getY(values[after]) - getY(values[before])) * (clamped - before)
        }
        return {
          getYAt,
          // Each period's point is in the middle of its slice, so the line carries the first and last values out
          // to the edges, level: it runs the full width, as the marker does
          linePath: d3Line()
            .x(([position]) => xScale(position))
            .y(([, value]) => getY(value))([
            [-0.5, values[0]],
            ...values.map((value, frame) => [frame, value]),
            [values.length - 0.5, values[values.length - 1]],
          ]),
        }
      }),
    [series, xScale, sparkTop, sparkBottom],
  )

  // Where the marker is first drawn; from then on it's moved by the effect below, before anything is painted
  const markerX = xScale(frameIndex)
  const markerYs = lines.map((line) => line.getYAt(frameIndex))

  useLayoutEffect(() => {
    const marker = markerRef.current
    if (!marker) {
      return
    }
    const drawAt = (position) => {
      markerPositionRef.current = position
      const markerX = xScale(position)
      marker.setAttribute('transform', `translate(${markerX}, 0)`)
      lines.forEach((line, i) => {
        dotRefs.current[i]?.setAttribute('cx', markerX)
        dotRefs.current[i]?.setAttribute('cy', line.getYAt(position))
      })
    }
    const glide = (from, to, duration, easing) =>
      select(marker)
        .transition()
        .duration(duration)
        .ease(easing)
        .tween('position', () => (t) => drawAt(from + (to - from) * t))

    select(marker).interrupt()
    const from = markerPositionRef.current
    const isSamePeriod = markerFrameIndexRef.current === frameIndex
    markerFrameIndexRef.current = frameIndex

    // Playing: across the period's slice, at a constant speed
    const glideInProgress = glideRef.current
    glideRef.current = null
    if (periodDuration > 0) {
      const start = frameIndex - 0.5
      const end = frameIndex + 0.5
      const now = performance.now()
      // Drawn again mid-period (eg. the chart re-rendered): on to the end in the time the period has left
      if (isSamePeriod && glideInProgress?.periodDuration === periodDuration && from !== null) {
        glideRef.current = glideInProgress
        drawAt(from)
        glide(from, end, Math.max(0, glideInProgress.endTime - now), (t) => t)
        return
      }
      // A new period, or playing again after a pause (which starts the period's time again): from where
      // the marker is, if it's in this period's slice
      const begin = from !== null && from >= start && from < end ? from : start
      glideRef.current = { periodDuration, endTime: now + periodDuration }
      drawAt(begin)
      glide(begin, end, periodDuration, (t) => t)
      return
    }
    // Paused: held where it is
    if (isSamePeriod && from !== null) {
      drawAt(from)
      return
    }
    // Jumped to a period: to its point
    if (from === null || !tweenDuration) {
      drawAt(frameIndex)
      return
    }
    drawAt(from)
    glide(from, frameIndex, tweenDuration, ease)
  }, [frameIndex, periodDuration, tweenDuration, xScale, lines])

  useLayoutEffect(() => {
    const marker = markerRef.current
    return () => marker && select(marker).interrupt()
  }, [])

  if (!frames.length || !series.length || width <= 0 || height <= 0) {
    return null
  }

  const frame = frames[frameIndex]
  const title = cumulative ? `Through ${frame?.label ?? ''}` : frame?.label ?? ''
  // What's being stepped through (eg. "Round") titles the axis, between the first and last periods' labels,
  // when there's room for it and for them
  const axisTitleWidth = axisLabel ? axisLabel.length * AXIS_FONT_SIZE * 0.6 : 0
  const axisEndWidthWithTitle = (sparkWidth - axisTitleWidth - 2 * AXIS_TITLE_GAP) / 2
  const showAxisTitle = !!axisLabel && axisEndWidthWithTitle >= AXIS_END_MIN_WIDTH
  const halfAxisWidth = showAxisTitle ? axisEndWidthWithTitle : sparkWidth / 2

  const getFrameIndexAt = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    // The hit area spans the sparkline exactly, so its screen width maps straight onto the periods' slices
    const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0
    return Math.min(frames.length - 1, Math.floor(Math.max(0, Math.min(1, ratio)) * frames.length))
  }

  const handlePointerDown = (event) => {
    event.stopPropagation()
    isDragging.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    onSeek(getFrameIndexAt(event))
  }

  const handlePointerMove = (event) => {
    if (isDragging.current) {
      onSeek(getFrameIndexAt(event))
    }
  }

  const handlePointerUp = (event) => {
    isDragging.current = false
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }

  // A swatch, the name, and the value in the current period (always shown in full; the name gets the rest)
  const renderLegendRow = ({ key, label, values, color, formatValue }, i) => {
    const value = `${formatValue(values[frameIndex])}`
    const textY = TITLE_HEIGHT + LEGEND_ROW_HEIGHT * i + VALUE_FONT_SIZE - 1
    const textX = PADDING + SWATCH_SIZE + SWATCH_GAP
    const valueWidth = value.length * VALUE_FONT_SIZE * 0.6
    const nameWidth = Math.max(0, width - PADDING - textX - valueWidth - LEGEND_GAP)
    return (
      <g key={`legend-${key}`} className='time-animation-timeline-legend-row'>
        <rect
          x={PADDING}
          y={textY - VALUE_FONT_SIZE * 0.35 - SWATCH_SIZE / 2}
          width={SWATCH_SIZE}
          height={SWATCH_SIZE}
          rx={2}
          fill={color}
        />
        <text className='time-animation-timeline-label' x={textX} y={textY} fontSize={VALUE_FONT_SIZE} fill={textColor}>
          {truncate(label ?? '', nameWidth, VALUE_FONT_SIZE)}
        </text>
        <text
          className='time-animation-timeline-value'
          x={width - PADDING}
          y={textY}
          fontSize={VALUE_FONT_SIZE}
          textAnchor='end'
          fill={textColor}
        >
          {value}
        </text>
      </g>
    )
  }

  return (
    <g className='time-animation-timeline' transform={`translate(${x}, ${y})`}>
      {/* Colors are set inline so they carry over to the exported PNG */}
      <text
        className='time-animation-timeline-title'
        x={PADDING}
        y={TITLE_FONT_SIZE + 2}
        fontSize={TITLE_FONT_SIZE}
        fontWeight='bold'
        fill={textColor}
      >
        {truncate(title, width - CLOSE_SIZE - 2 * PADDING, TITLE_FONT_SIZE)}
      </text>

      {series.map(renderLegendRow)}

      <line
        x1={sparkX}
        x2={sparkX + sparkWidth}
        y1={sparkBottom}
        y2={sparkBottom}
        className='time-animation-timeline-axis'
        stroke={borderColor}
        style={{ pointerEvents: 'none' }}
      />
      {series.map((item, i) => (
        <path
          key={`line-${item.key}`}
          className='time-animation-timeline-line'
          d={lines[i].linePath}
          fill='none'
          stroke={item.color}
          strokeWidth={1.25}
        />
      ))}

      <g ref={markerRef} className='time-animation-timeline-marker' transform={`translate(${markerX}, 0)`}>
        <line
          className='time-animation-timeline-marker-line'
          y1={sparkTop}
          y2={sparkBottom}
          stroke={textColor}
          strokeOpacity={0.5}
          strokeDasharray='2,2'
        />
      </g>
      {series.map(({ key, color }, i) => (
        <circle
          key={`dot-${key}`}
          ref={(element) => {
            dotRefs.current[i] = element
          }}
          className='time-animation-timeline-dot'
          r={3}
          fill={color}
          stroke={textColor}
          strokeWidth={1}
          cx={markerX}
          cy={markerYs[i]}
        />
      ))}

      {/* Last, so it's on top: click or drag anywhere along the chart to pick a period */}
      <rect
        className='time-animation-timeline-hit'
        x={sparkX}
        y={sparkTop}
        width={sparkWidth}
        height={sparkBottom - sparkTop}
        fill='transparent'
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onClick={(event) => event.stopPropagation()}
      />

      <text
        x={sparkX}
        y={height - 2}
        className='time-animation-timeline-axis-label'
        fontSize={AXIS_FONT_SIZE}
        fill={secondaryTextColor}
        style={{ pointerEvents: 'none' }}
      >
        {truncate(frames[0].label, halfAxisWidth)}
      </text>
      <text
        x={sparkX + sparkWidth}
        y={height - 2}
        className='time-animation-timeline-axis-label'
        fontSize={AXIS_FONT_SIZE}
        textAnchor='end'
        fill={secondaryTextColor}
        style={{ pointerEvents: 'none' }}
      >
        {truncate(frames[frames.length - 1].label, halfAxisWidth)}
      </text>
      {showAxisTitle && (
        <text
          x={sparkX + sparkWidth / 2}
          y={height - 2}
          className='time-animation-timeline-axis-title'
          fontSize={AXIS_FONT_SIZE}
          fontWeight='bold'
          textAnchor='middle'
          fill={secondaryTextColor}
          style={{ pointerEvents: 'none' }}
        >
          {axisLabel}
        </text>
      )}

      {onClose && (
        <g
          className='time-animation-timeline-close'
          transform={`translate(${width - CLOSE_SIZE}, 2)`}
          opacity={0} // CSS opacity: 1 !important keeps it visible in browser; opacity=0 hides it in PNG export
          onClick={(event) => {
            event.stopPropagation()
            onClose()
          }}
        >
          <title>Show all data</title>
          <rect width={CLOSE_SIZE} height={CLOSE_SIZE} rx={3} fill='transparent' />
          <path
            d={`M4,4 L${CLOSE_SIZE - 4},${CLOSE_SIZE - 4} M${CLOSE_SIZE - 4},4 L4,${CLOSE_SIZE - 4}`}
            stroke='currentColor'
            strokeWidth={1.5}
            strokeLinecap='round'
          />
        </g>
      )}
    </g>
  )
}

TimeAnimationTimeline.propTypes = {
  x: PropTypes.number.isRequired,
  y: PropTypes.number.isRequired,
  width: PropTypes.number.isRequired,
  height: PropTypes.number.isRequired,
  frames: PropTypes.arrayOf(PropTypes.shape({ label: PropTypes.string })).isRequired,
  // One line each, eg. one per value column: a value for every frame
  series: PropTypes.arrayOf(
    PropTypes.shape({
      key: PropTypes.string.isRequired,
      label: PropTypes.string,
      values: PropTypes.arrayOf(PropTypes.number).isRequired,
      color: PropTypes.string.isRequired,
      formatValue: PropTypes.func.isRequired,
    }),
  ).isRequired,
  frameIndex: PropTypes.number.isRequired,
  cumulative: PropTypes.bool,
  textColor: PropTypes.string,
  secondaryTextColor: PropTypes.string,
  borderColor: PropTypes.string,
  tweenDuration: PropTypes.number,
  ease: PropTypes.func,
  onSeek: PropTypes.func.isRequired,
  onClose: PropTypes.func,
  // While playing, how long the marker takes to cross the current period; 0 when not playing
  periodDuration: PropTypes.number,
  // The name of what's being stepped through, eg. "Round", shown as the axis title
  axisLabel: PropTypes.string,
}

TimeAnimationTimeline.defaultProps = {
  cumulative: false,
  textColor: '#5d5d5d',
  secondaryTextColor: '#808080',
  borderColor: '#D8D8D8',
  tweenDuration: 0,
  ease: (t) => t,
  onClose: undefined,
  periodDuration: 0,
  axisLabel: undefined,
}

export default TimeAnimationTimeline
