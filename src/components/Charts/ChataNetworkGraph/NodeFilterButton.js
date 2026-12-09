import React, { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { MdFilterList } from 'react-icons/md'
import { Popover } from '../../Popover'
import { Select } from '../../Select'
import { Input } from '../../Input'
import { findNetworkColumns } from 'autoql-fe-utils'
import { NETWORK_MAX_NODE_OPTIONS, NETWORK_MIN_CONNECTION_OPTIONS } from './networkFilters'
import { isInsideNetworkMenu } from './networkMenus'

const ALL_NODES = 'all'
const NOT_GROUPED = 'none'
const getColumnName = (column) => column?.display_name || column?.name || ''

const NodeFilterButton = (props) => {
  const {
    columns,
    selectedSourceColumnIndex,
    selectedTargetColumnIndex,
    showSenders,
    showReceivers,
    showBoth,
    setShowSenders,
    setShowReceivers,
    setShowBoth,
    showFilterDropdown,
    setShowFilterDropdown,
    setShowSourceDropdown,
    setShowTargetDropdown,
    setShowAmountDropdown,
    popoverParentElement,
    chartTooltipID,
    chartWidth,
    buttonX,
    buttonY,
    buttonSize,
    maxNodes,
    totalNodeCount,
    minAmount,
    minConnections,
    amountLabel,
    onNetworkFiltersChange,
    groupNodeColumns,
    groupByOptions,
    groupBy,
    onGroupByChange,
  } = props

  // The button's group sits in the chart's, beside its graph and other buttons
  const buttonRef = useRef()

  // The minimum amount is applied when the field is left or Enter is pressed, not on every key: each change
  // draws the graph again
  const [minAmountDraft, setMinAmountDraft] = useState(minAmount ?? '')
  useEffect(() => setMinAmountDraft(minAmount ?? ''), [minAmount])
  const applyMinAmount = () => {
    const value = `${minAmountDraft}`.trim() === '' ? null : Number(minAmountDraft)
    if (value === null || Number.isFinite(value)) {
      if (value !== (minAmount ?? null)) {
        onNetworkFiltersChange({ minAmount: value })
      }
    } else {
      setMinAmountDraft(minAmount ?? '')
    }
  }

  // Use selected columns or fall back to auto-detected
  const detected = findNetworkColumns(columns)
  const sourceColumnIndex = selectedSourceColumnIndex ?? detected.sourceColumnIndex
  const targetColumnIndex = selectedTargetColumnIndex ?? detected.targetColumnIndex
  const sourceColumn = sourceColumnIndex !== -1 ? columns[sourceColumnIndex] : null
  const targetColumn = targetColumnIndex !== -1 ? columns[targetColumnIndex] : null
  const senderLabel = sourceColumn?.display_name || 'Sender'
  const receiverLabel = targetColumn?.display_name || 'Receiver'

  // Render function for filter dropdown content
  const renderFilterDropdownContent = () => {
    const filterOptions = [
      {
        key: 'senders',
        label: senderLabel,
        isSelected: showSenders,
        onClick: () => setShowSenders(!showSenders),
      },
      {
        key: 'receivers',
        label: receiverLabel,
        isSelected: showReceivers,
        onClick: () => setShowReceivers(!showReceivers),
      },
      {
        key: 'both',
        label: 'Both',
        isSelected: showBoth,
        onClick: () => setShowBoth(!showBoth),
      },
    ]

    return (
      <div className='filter-dropdown-popover-content'>
        <div className='filter-dropdown-title'>Filter nodes</div>
        <div
          className='filter-dropdown-container'
          onClick={(e) => {
            e.stopPropagation()
          }}
        >
          {filterOptions.map((option) => (
            <div
              key={option.key}
              className={`filter-dropdown-item ${option.isSelected ? 'filter-dropdown-item-selected' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                option.onClick()
              }}
            >
              <span className='filter-dropdown-item-check'>{option.isSelected ? '✓' : ' '}</span>
              <span>{option.label}</span>
            </div>
          ))}
        </div>
        {renderSettings()}
      </div>
    )
  }

  // Each side's nodes grouped by a column (see networkGrouping.js), or not. A side that isn't grouped keeps its
  // node column; with neither grouped, there's no grouping.
  const groupBySides = [
    { key: 'sourceColumnIndex', options: groupByOptions?.sourceOptions ?? [] },
    { key: 'targetColumnIndex', options: groupByOptions?.targetOptions ?? [] },
  ]
  const renderGroupBy = ({ key, options }) => {
    const nodeColumnIndex = groupNodeColumns?.[key]
    const nodeName = getColumnName(columns[nodeColumnIndex])
    const current = groupBy ? groupBy[key] : nodeColumnIndex
    const picked = options.find((option) => option.index === current)
    return (
      <div className='network-filter-setting network-group-by-setting' key={key}>
        <div className='network-filter-setting-label'>Group {nodeName} by</div>
        <Select
          size='small'
          outlined
          fullWidth
          value={picked ? `${picked.index}` : NOT_GROUPED}
          options={[
            { value: NOT_GROUPED, label: 'None' },
            ...options.map((option) => ({ value: `${option.index}`, label: getColumnName(columns[option.index]) })),
          ]}
          onChange={(value) => {
            const next = {
              sourceColumnIndex: groupBy ? groupBy.sourceColumnIndex : groupNodeColumns.sourceColumnIndex,
              targetColumnIndex: groupBy ? groupBy.targetColumnIndex : groupNodeColumns.targetColumnIndex,
              [key]: value === NOT_GROUPED ? nodeColumnIndex : Number(value),
            }
            const isGrouped =
              next.sourceColumnIndex !== groupNodeColumns.sourceColumnIndex ||
              next.targetColumnIndex !== groupNodeColumns.targetColumnIndex
            onGroupByChange(isGrouped ? next : null)
          }}
        />
        {picked?.splitsNodes && (
          <div className='network-filter-setting-note'>Some {nodeName} values fall in more than one group</div>
        )}
      </div>
    )
  }

  const renderSettings = () => {
    const canGroup = !!onGroupByChange && !!groupNodeColumns && groupBySides.some(({ options }) => options.length > 0)
    if (!canGroup && !onNetworkFiltersChange) {
      return null
    }
    return (
      <div className='network-filter-settings' onClick={(e) => e.stopPropagation()}>
        {canGroup && groupBySides.map(renderGroupBy)}
        {onNetworkFiltersChange && renderSizeFilters()}
      </div>
    )
  }

  // A large network is cut down to what can be read: its largest nodes, and links and nodes over a minimum
  const renderSizeFilters = () => (
    <>
      <div className='network-filter-setting'>
        <div className='network-filter-setting-label'>Largest nodes</div>
        <Select
          size='small'
          outlined
          fullWidth
          value={maxNodes || ALL_NODES}
          options={NETWORK_MAX_NODE_OPTIONS.map((option) => ({
            value: option ?? ALL_NODES,
            label: option ? option.toLocaleString() : 'All',
          }))}
          onChange={(value) => onNetworkFiltersChange({ maxNodes: value === ALL_NODES ? null : Number(value) })}
        />
        {/* When every node already fits, the setting changes nothing: say so, so it doesn't look broken */}
        {!!totalNodeCount && (!maxNodes || totalNodeCount <= maxNodes) && (
          <div className='network-filter-setting-note'>All {totalNodeCount.toLocaleString()} shown</div>
        )}
      </div>
      <div className='network-filter-setting'>
        <div className='network-filter-setting-label'>Minimum {amountLabel}</div>
        <Input
          type='number'
          size='small'
          fullWidth
          placeholder='Any'
          value={minAmountDraft}
          onChange={(e) => setMinAmountDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && applyMinAmount()}
          onBlur={applyMinAmount}
        />
      </div>
      <div className='network-filter-setting'>
        <div className='network-filter-setting-label'>Minimum connections</div>
        <Select
          size='small'
          outlined
          fullWidth
          value={minConnections ?? 1}
          options={NETWORK_MIN_CONNECTION_OPTIONS.map((option) => ({
            value: option,
            label: option === 1 ? 'Any' : `${option}`,
          }))}
          onChange={(value) => onNetworkFiltersChange({ minConnections: Number(value) })}
        />
      </div>
    </>
  )

  return (
    <g className='node-filter-button' ref={buttonRef}>
      <Popover
        isOpen={showFilterDropdown}
        containerClassName='react-autoql-chart-popover'
        content={renderFilterDropdownContent}
        onClickOutside={(e) => {
          // Not while a popover opened from it is in use (eg. one of its dropdown menus): they open outside it
          if (isInsideNetworkMenu(e?.target, buttonRef.current?.parentNode)) {
            return
          }
          setShowFilterDropdown(false)
        }}
        parentElement={popoverParentElement}
        boundaryElement={popoverParentElement}
        positions={['left']}
        align='center'
        padding={5}
      >
        <g className='filter-button' transform={`translate(${buttonX}, ${buttonY})`}>
          <rect
            className='filter-button-rect'
            width={buttonSize}
            height={buttonSize}
            rx='4'
            strokeWidth='1'
            opacity={0}
            onClick={(e) => {
              e.stopPropagation()
              setShowFilterDropdown(!showFilterDropdown)
              setShowSourceDropdown(false) // Close source dropdown when opening filter
              setShowTargetDropdown(false) // Close target dropdown when opening filter
              setShowAmountDropdown(false) // Close amount dropdown when opening filter
            }}
            data-tooltip-id={chartTooltipID}
            data-tooltip-html='Filter nodes'
          />
          <g transform='translate(5, 5)'>
            <MdFilterList className='filter-button-icon' size={20} style={{ opacity: 0 }} />
          </g>
        </g>
      </Popover>
    </g>
  )
}

NodeFilterButton.propTypes = {
  columns: PropTypes.array.isRequired,
  selectedSourceColumnIndex: PropTypes.number,
  selectedTargetColumnIndex: PropTypes.number,
  showSenders: PropTypes.bool.isRequired,
  showReceivers: PropTypes.bool.isRequired,
  showBoth: PropTypes.bool.isRequired,
  setShowSenders: PropTypes.func.isRequired,
  setShowReceivers: PropTypes.func.isRequired,
  setShowBoth: PropTypes.func.isRequired,
  showFilterDropdown: PropTypes.bool.isRequired,
  setShowFilterDropdown: PropTypes.func.isRequired,
  setShowSourceDropdown: PropTypes.func.isRequired,
  setShowTargetDropdown: PropTypes.func.isRequired,
  setShowAmountDropdown: PropTypes.func.isRequired,
  popoverParentElement: PropTypes.object,
  chartTooltipID: PropTypes.string.isRequired,
  chartWidth: PropTypes.number.isRequired,
  buttonX: PropTypes.number.isRequired,
  buttonY: PropTypes.number.isRequired,
  buttonSize: PropTypes.number.isRequired,
  // Cutting a large network down (see networkFilters.js); without onNetworkFiltersChange there are no controls
  maxNodes: PropTypes.number,
  // How many nodes the drawn network has before the largest are kept, to say when they're all shown
  totalNodeCount: PropTypes.number,
  minAmount: PropTypes.number,
  minConnections: PropTypes.number,
  amountLabel: PropTypes.string,
  onNetworkFiltersChange: PropTypes.func,
  // Grouping nodes (see networkGrouping.js): the node columns, each side's options (findNetworkGroupings), and
  // the grouping drawn (null: none); without onGroupByChange or any option there's no Group by setting
  groupNodeColumns: PropTypes.shape({
    sourceColumnIndex: PropTypes.number,
    targetColumnIndex: PropTypes.number,
  }),
  groupByOptions: PropTypes.shape({
    sourceOptions: PropTypes.arrayOf(
      PropTypes.shape({ index: PropTypes.number, describes: PropTypes.bool, splitsNodes: PropTypes.bool }),
    ),
    targetOptions: PropTypes.arrayOf(
      PropTypes.shape({ index: PropTypes.number, describes: PropTypes.bool, splitsNodes: PropTypes.bool }),
    ),
  }),
  groupBy: PropTypes.shape({
    sourceColumnIndex: PropTypes.number,
    targetColumnIndex: PropTypes.number,
  }),
  onGroupByChange: PropTypes.func,
}

NodeFilterButton.defaultProps = {
  maxNodes: null,
  minAmount: null,
  minConnections: 1,
  amountLabel: 'amount',
  onNetworkFiltersChange: undefined,
  groupNodeColumns: undefined,
  groupByOptions: undefined,
  groupBy: null,
  onGroupByChange: undefined,
}

export default NodeFilterButton
