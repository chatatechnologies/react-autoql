import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import NodeFilterButton from './ChataNetworkGraph/NodeFilterButton'
import ColumnSelector from './ChataNetworkGraph/ColumnSelector'
import SankeyColumnSelector from './ChataSankeyDiagram/SankeyColumnSelector'
import SankeyFilterButton from './ChataSankeyDiagram/SankeyFilterButton'
import TimeAnimationControl from './TimeAnimation/TimeAnimationControl'
import RoseSettingsControl from './ChataRoseChart/RoseSettingsControl'
import LegendPopover from './Legend/LegendPopover'
import { SplitSeriesButton } from './SplitSeriesButton'

// The real stylesheets, in the order the library loads them (the popover's first, then the charts').
// Compiled by the sass CLI: its API refuses to run in jsdom.
const STYLESHEETS = [
  '../Popover/Popover.scss',
  './ChataNetworkGraph/ChataNetworkGraph.scss',
  './ChataSankeyDiagram/ChataSankeyDiagram.scss',
  './TimeAnimation/TimeAnimation.scss',
  './ChataRoseChart/ChataRoseChart.scss',
  './Legend/LegendPopover.scss',
  './SplitSeriesButton/SplitSeriesButton.scss',
]

// jsdom drops any declaration whose value has a var() in it, so a theme-coloured border would go unseen. Give
// each var() a plain colour of its own instead, the same for the same variable (innermost first, for fallbacks like
// var(--a, rgba(0, 0, 0, 0.15))), so outlines in different theme colours still read as different.
const colorOf = (name) => {
  const hash = Array.from(name).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 16777216, 7)
  return `rgb(${hash >> 16}, ${(hash >> 8) & 255}, ${hash & 255})`
}
const withoutVars = (css) => {
  let previous
  let next = css
  do {
    previous = next
    next = previous.replace(/var\((--[\w-]+)(?:[^()]|\([^()]*\))*\)/g, (match, name) => colorOf(name))
  } while (next !== previous)
  return next
}

let style
beforeAll(() => {
  const { execFileSync } = require('child_process')
  const path = require('path')
  style = document.createElement('style')
  style.textContent = withoutVars(
    STYLESHEETS.map((file) =>
      execFileSync(
        process.execPath,
        [path.join(__dirname, '../../../node_modules/sass/sass.js'), '--no-source-map', path.join(__dirname, file)],
        { encoding: 'utf8' },
      ),
    ).join('\n'),
  )
  document.head.appendChild(style)
})
afterAll(() => style.remove())

const mounted = []
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})
const setup = (element) => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  let wrapper
  act(() => {
    wrapper = mount(<svg>{element}</svg>, { attachTo: container })
  })
  mounted.push(wrapper)
  return wrapper
}

const drawsOutline = (element) => {
  const computed = window.getComputedStyle(element)
  const hasBorder = ['Top', 'Right', 'Bottom', 'Left'].some(
    (side) =>
      !['', 'none', 'hidden'].includes(computed[`border${side}Style`]) &&
      !['0', '0px'].includes(computed[`border${side}Width`]),
  )
  return hasBorder || !['', 'none'].includes(computed.boxShadow)
}

const OUTLINE = [
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopStyle',
  'borderTopColor',
  'borderRadius',
  'boxShadow',
  'backgroundColor',
]
const outlineOf = (element) => {
  const computed = window.getComputedStyle(element)
  return Object.fromEntries(OUTLINE.map((property) => [property, computed[property]]))
}
// The network graph's transfers panel, the popover the others look like
const panelOutline = () => {
  const panel = document.createElement('div')
  panel.className = 'network-transfers-panel'
  document.body.appendChild(panel)
  const outline = outlineOf(panel)
  panel.remove()
  return outline
}

// The open popover's container, the library's content box in it, and the chart's own content in that: only the
// chart's content may draw an outline (two would look thick, with corners of two radii), and it's the transfers
// panel's. The container doesn't clip it, so its shadow shows.
const expectOneOutline = (contentSelector) => {
  const content = document.querySelector(contentSelector)
  expect(content).not.toBeNull()
  const container = content.closest('.react-tiny-popover-container')
  const libraryContent = content.closest('.popover-container-content')
  expect(container).not.toBeNull()
  const drawers = [container, libraryContent, content].filter(drawsOutline)
  expect(drawers.map((element) => element.className)).toEqual([content.className])
  const panel = panelOutline()
  expect(panel.borderTopStyle).toBe('solid')
  expect(outlineOf(content)).toEqual(panel)
  expect(window.getComputedStyle(container).overflow).toBe('visible')
  expect(['', 'transparent', 'rgba(0, 0, 0, 0)']).toContain(window.getComputedStyle(container).backgroundColor)
  expect(['', 'transparent', 'rgba(0, 0, 0, 0)']).toContain(window.getComputedStyle(libraryContent).backgroundColor)
}

const networkColumns = [
  { name: 'tx.sender', display_name: 'Sender', type: 'STRING', is_visible: true },
  { name: 'tx.receiver', display_name: 'Receiver', type: 'STRING', is_visible: true },
  { name: 'tx.amount', display_name: 'Amount', type: 'DOLLAR_AMT', is_visible: true },
]
const noop = () => {}
const networkMenuProps = {
  columns: networkColumns,
  selectedSourceColumnIndex: 0,
  selectedTargetColumnIndex: 1,
  selectedAmountColumnIndex: 2,
  setSelectedSourceColumnIndex: noop,
  setSelectedTargetColumnIndex: noop,
  setSelectedAmountColumnIndex: noop,
  showFilterDropdown: false,
  showSourceDropdown: false,
  showTargetDropdown: false,
  showAmountDropdown: false,
  showSenders: true,
  showReceivers: true,
  showBoth: true,
  setShowSenders: noop,
  setShowReceivers: noop,
  setShowBoth: noop,
  setShowFilterDropdown: noop,
  setShowSourceDropdown: noop,
  setShowTargetDropdown: noop,
  setShowAmountDropdown: noop,
  onNetworkFiltersChange: noop,
  chartTooltipID: 'chart-tooltip',
  chartWidth: 700,
  buttonX: 663,
  buttonY: 45,
  sourceButtonY: 80,
  targetButtonY: 115,
  amountButtonY: 150,
  buttonSize: 30,
}

const sankeyColumns = [
  { name: 'region', display_name: 'Region' },
  { name: 'sales', display_name: 'Sales', isNumberType: true },
  { name: 'cost', display_name: 'Cost', isNumberType: true },
]

describe("I1 every chart popover has one outline, the transfers panel's", () => {
  test('I1 network filter menu', () => {
    setup(<NodeFilterButton {...networkMenuProps} showFilterDropdown />)
    expectOneOutline('.filter-dropdown-popover-content')
  })

  test('I1 network Source, Target and Amount column menus', () => {
    ;[
      ['showSourceDropdown', '.source-dropdown-popover-content'],
      ['showTargetDropdown', '.target-dropdown-popover-content'],
      ['showAmountDropdown', '.amount-dropdown-popover-content'],
    ].forEach(([open, selector]) => {
      setup(<ColumnSelector {...networkMenuProps} {...{ [open]: true }} />)
      expectOneOutline(selector)
      mounted.splice(0).forEach((wrapper) => wrapper.unmount())
      document.body.innerHTML = ''
    })
  })

  test('I1 Sankey column menus: path, single column and value', () => {
    const props = { columns: sankeyColumns, showDropdown: true, setShowDropdown: noop, minPathColumns: 1 }
    setup(<SankeyColumnSelector {...props} type='path' pathColumnIndices={[0]} pathColumnOptionIndices={[0]} />)
    expectOneOutline('.sankey-path-dropdown-popover-content')
    mounted.splice(0).forEach((wrapper) => wrapper.unmount())
    document.body.innerHTML = ''

    setup(
      <SankeyColumnSelector
        {...props}
        type='path'
        maxPathColumns={1}
        pathColumnIndices={[1]}
        pathColumnOptionIndices={[1, 2]}
      />,
    )
    expectOneOutline('.sankey-column-dropdown-popover-content')
    mounted.splice(0).forEach((wrapper) => wrapper.unmount())
    document.body.innerHTML = ''

    setup(<SankeyColumnSelector {...props} type='value' selectedValueColumnIndex={1} />)
    expectOneOutline('.sankey-column-dropdown-popover-content')
  })

  test('I1 Sankey filter menu', () => {
    setup(
      <SankeyFilterButton
        sourceValues={['A']}
        targetValues={['B']}
        selectedSources={['A']}
        selectedTargets={['B']}
        onSourcesChange={noop}
        onTargetsChange={noop}
        showDropdown
        setShowDropdown={noop}
        buttonX={0}
        buttonY={0}
      />,
    )
    expectOneOutline('.sankey-filter-dropdown-popover-content')
  })

  test('I1 time animation settings', () => {
    const wrapper = setup(
      <TimeAnimationControl
        animation={{
          isAvailable: true,
          isPlaying: false,
          settings: { columnIndex: 0, grouping: 'MONTH', speed: 1, loop: true, cumulative: false },
          columnOptionIndices: [0],
          includeNumberColumns: false,
          groupingOptions: ['MONTH'],
          togglePlay: noop,
          updateSettings: noop,
        }}
        columns={[{ name: 'sale_date', display_name: 'Sale Date', type: 'DATE' }]}
        x={0}
        y={0}
      />,
    )
    act(() => {
      wrapper.find('rect.time-animation-settings-button-rect').simulate('click')
    })
    expectOneOutline('.time-animation-settings')
  })

  test('I1 rose settings', () => {
    const wrapper = setup(
      <RoseSettingsControl
        mode='measures'
        scale='linear'
        onModeChange={noop}
        onScaleChange={noop}
        x={0}
        y={0}
        size={30}
      />,
    )
    act(() => {
      wrapper.find('.rose-settings-control rect.sankey-path-button-rect').simulate('click')
    })
    expectOneOutline('.rose-settings')
  })

  test('I1 split by', () => {
    const wrapper = setup(
      <SplitSeriesButton
        splitBy={{ columns: sankeyColumns, eligibleColumnIndices: [0], onColumnChange: noop }}
        x={0}
        y={0}
      />,
    )
    act(() => {
      wrapper.find('rect.sankey-path-button-rect').simulate('click')
    })
    expectOneOutline('.split-series-popover-content')
  })

  test('I1 legend filter', () => {
    setup(
      <LegendPopover isOpen legendLabels={[{ label: 'A', color: 'red' }]}>
        <rect />
      </LegendPopover>,
    )
    expectOneOutline('.legend-popover-wrapper')
  })
})
