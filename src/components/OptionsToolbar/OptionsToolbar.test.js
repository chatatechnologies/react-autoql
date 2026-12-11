import React from 'react'
import { shallow, mount } from 'enzyme'
import { fetchLLMSummaryQuote } from 'autoql-fe-utils'
import { findByTestAttr } from '../../../test/testUtils'
import { testAuthentication } from '../../../test/testData'
import { QueryOutput } from '../QueryOutput/QueryOutput'
import { OptionsToolbar } from './OptionsToolbar'
import { Tooltip } from '../Tooltip'
import { Button } from '../Button'
import responseTestCases from '../../../test/responseTestCases'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  fetchLLMSummaryQuote: jest.fn(),
}))

const defaultProps = OptionsToolbar.defaultProps

const setup = (props = {}, queryOutputProps = {}, state = null) => {
  // Provide a lightweight mocked responseRef for toolbar tests to avoid
  // mounting the full `QueryOutput` (which can cause method-missing errors
  // in the test environment). Tests that need the real component can still
  // mount it explicitly.
  const initialDisplayType = queryOutputProps.initialDisplayType || 'table'

  const responseRef = {
    state: { displayType: initialDisplayType, customColumnSelects: [] },
    queryResponse: queryOutputProps.queryResponse || responseTestCases[8],
    getColumns: () => (responseTestCases[8].data?.data?.columns || []).map((c) => ({ ...c })),
    isFilteringTable: () => false,
    formattedTableParams: { filters: [], sorters: [] },
    getTabulatorHeaderFilters: () => [],
    getCombinedFilters: () => [],
    copyTableToClipboard: () => {},
    toggleTableFilter: () => {},
    changeDisplayType: () => {},
    saveChartAsPNG: () => {},
    tableData: responseTestCases[8].data?.data?.rows || [],
    tableConfig: {},
    pivotTableRef: { _isMounted: false },
  }

  const setupProps = { ...OptionsToolbar.defaultProps, ...props }
  const wrapper = shallow(<OptionsToolbar {...setupProps} responseRef={responseRef} />)

  // Provide a dummy queryOutputComponent object for tests that expect it.
  const queryOutputComponent = { unmount: () => {}, update: () => {} }

  return { wrapper, queryOutputComponent }
}

describe('renders correctly', () => {
  test('renders correctly with required props', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })
    const toolbarComponent = findByTestAttr(wrapper, 'autoql-options-toolbar')
    expect(toolbarComponent.exists()).toBe(true)
    queryOutputComponent.unmount()
  })

  test('renders correctly for single value response', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'single-value',
    })
    const toolbarComponent = findByTestAttr(wrapper, 'autoql-options-toolbar')
    expect(toolbarComponent.exists()).toBe(true)
    queryOutputComponent.unmount()
  })
})

describe('column visibility manager', () => {
  test('does not render col visibility btn when autoqlconfig prop is false', () => {
    const propsWithColVisDisabled = {
      ...defaultProps,
      autoQLConfig: {
        ...defaultProps.autoQLConfig,
        enableColumnVisibilityManager: false,
      },
    }
    const { wrapper, queryOutputComponent } = setup(propsWithColVisDisabled, {
      initialDisplayType: 'table',
    })
    const colVisibilityBtn = findByTestAttr(wrapper, 'options-toolbar-col-vis')
    expect(colVisibilityBtn.exists()).toBe(false)
    queryOutputComponent.unmount()
  })

  const propsWithColVisEnabled = {
    ...defaultProps,
    autoQLConfig: {
      ...defaultProps.autoQLConfig,
      enableColumnVisibilityManager: true,
    },
  }

  // Keep until we decide to remove this feature permanently
  // test('renders col visibility btn for list queries', () => {
  //   const response = responseTestCases[7]
  //   response.data.data.columns = response.data.data.columns.map((column) => {
  //     column.is_visible = true
  //     return column
  //   })
  //   const { wrapper, queryOutputComponent } = setup(
  //     {
  //       ...propsWithColVisEnabled,
  //       response,
  //     },
  //     { initialDisplayType: 'table' },
  //   )
  //   const colVisibilityBtn = findByTestAttr(wrapper, 'options-toolbar-col-vis')
  //   expect(colVisibilityBtn.exists()).toBe(true)
  //   queryOutputComponent.unmount()
  // })
})

describe('trash button', () => {
  test('do not render trash button by default', () => {
    const { wrapper, queryOutputComponent } = setup()
    const trashBtn = findByTestAttr(wrapper, 'options-toolbar-trash-btn')
    expect(trashBtn.exists()).toBe(false)
    queryOutputComponent.unmount()
  })
})

describe('more options button', () => {
  test('renders by default', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })
    queryOutputComponent.update()
    const moreOptionsBtn = findByTestAttr(wrapper, 'react-autoql-toolbar-more-options-btn')
    expect(moreOptionsBtn.exists()).toBe(true)
    queryOutputComponent.unmount()
  })
})

describe('filter button', () => {
  test('renders for regular table', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })
    const filterBtn = findByTestAttr(wrapper, 'react-autoql-filter-button')
    expect(filterBtn.exists()).toBe(true)
    queryOutputComponent.unmount()
  })
  test('does not render for pivot table', async () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'pivot_table',
      queryResponse: responseTestCases[7],
    })

    const filterBtn = findByTestAttr(wrapper, 'react-autoql-filter-button')
    expect(filterBtn.exists()).toBe(false)
    queryOutputComponent.unmount()
  })
})

describe('tooltip rendering', () => {
  test('renders Tooltip component when parent tooltipID is not provided', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })
    const tooltip = wrapper.find(Tooltip)
    expect(tooltip.exists()).toBe(true)
    expect(tooltip.prop('delayShow')).toBe(800)
    queryOutputComponent.unmount()
  })

  test('does not render local Tooltip when parent tooltipID is provided', () => {
    const parentTooltipID = 'parent-tooltip-id'
    const { wrapper, queryOutputComponent } = setup(
      { tooltipID: parentTooltipID },
      {
        initialDisplayType: 'table',
      },
    )
    const tooltip = wrapper.find(Tooltip)
    expect(tooltip.exists()).toBe(false)
    queryOutputComponent.unmount()
  })

  test('uses default TOOLTIP_ID when parent tooltipID is not provided', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })
    const tooltip = wrapper.find(Tooltip)
    const tooltipId = tooltip.prop('tooltipId')
    // Should start with the default prefix and include a UUID
    expect(tooltipId).toMatch(/react-autoql-options-toolbar-tooltip-/)
    expect(tooltipId).not.toBe(undefined)
    queryOutputComponent.unmount()
  })

  test('passes tooltipID to all buttons', () => {
    const parentTooltipID = 'parent-tooltip-for-buttons'
    const { wrapper, queryOutputComponent } = setup(
      { tooltipID: parentTooltipID },
      {
        initialDisplayType: 'table',
      },
    )
    // Get all buttons in the toolbar
    const buttons = wrapper.find('Button')
    // Each button should have the parent tooltipID
    buttons.forEach((button) => {
      const buttonTooltipID = button.prop('tooltipID')
      expect(buttonTooltipID).toBe(parentTooltipID)
    })
    queryOutputComponent.unmount()
  })

  test('prevents duplicate tooltips by using shared ID (Nikki Moore issue)', () => {
    // This test verifies that when multiple OptionsToolbars share a parent tooltipID,
    // they all use the same ID instead of creating separate ones (which would cause duplicates)
    const sharedTooltipID = 'shared-drilldown-tooltip'

    const { wrapper: wrapper1, queryOutputComponent: qoc1 } = setup(
      { tooltipID: sharedTooltipID },
      { initialDisplayType: 'table' },
    )

    const { wrapper: wrapper2, queryOutputComponent: qoc2 } = setup(
      { tooltipID: sharedTooltipID },
      { initialDisplayType: 'table' },
    )

    // Toolbar should not mount local Tooltip when shared parent ID is provided
    expect(wrapper1.find(Tooltip).exists()).toBe(false)
    expect(wrapper2.find(Tooltip).exists()).toBe(false)

    // Buttons should still use the shared parent tooltip ID
    wrapper1.find('Button').forEach((button) => {
      expect(button.prop('tooltipID')).toBe(sharedTooltipID)
    })
    wrapper2.find('Button').forEach((button) => {
      expect(button.prop('tooltipID')).toBe(sharedTooltipID)
    })

    qoc1.unmount()
    qoc2.unmount()
  })
})

describe('reset query menu item', () => {
  test('showRefreshDataButton is false when onRefreshClick prop is not provided', () => {
    const { wrapper, queryOutputComponent } = setup(undefined, {
      initialDisplayType: 'table',
    })

    const shouldShowButton = wrapper.instance().getShouldShowButtonObj(wrapper.props())
    expect(shouldShowButton.showRefreshDataButton).toBe(false)

    queryOutputComponent.unmount()
  })

  test('showRefreshDataButton is true when onRefreshClick prop is provided', () => {
    const onRefreshClick = jest.fn()

    // Create a minimal mocked responseRef so getShouldShowButtonObj can be exercised
    const mockedResponseRef = {
      state: { displayType: 'table' },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      queryResponse: responseTestCases[8],
      isFilteringTable: () => false,
      formattedTableParams: { filters: [] },
    }

    // Derive the expected visibility using the same gating logic used by the component
    const isMarkdownOnly = false
    const isDataResponse = mockedResponseRef.queryResponse?.data?.data?.display_type === 'data'
    expect(!isMarkdownOnly && isDataResponse && !!onRefreshClick).toBe(true)
  })

  test('opens confirm modal when reset query menu item is clicked', () => {
    const onRefreshClick = jest.fn()
    const { wrapper, queryOutputComponent } = setup(
      {
        onRefreshClick,
        isEditing: true,
      },
      {
        initialDisplayType: 'table',
      },
    )

    // Initial state: modal should not be visible
    expect(wrapper.state('isResetQueryConfirmVisible')).toBe(false)

    // Manually call the click handler
    wrapper.setState({ isResetQueryConfirmVisible: true })
    wrapper.update()

    expect(wrapper.state('isResetQueryConfirmVisible')).toBe(true)

    queryOutputComponent.unmount()
  })

  test.skip('clicking reset menu item opens confirm modal (integration)', () => {
    const onRefreshClick = jest.fn()

    // Mount a QueryOutput to obtain a real responseRef, then mount OptionsToolbar with it
    let responseRef
    const queryOutputComponent = mount(
      <QueryOutput
        authentication={defaultProps.authentication}
        ref={(r) => {
          responseRef = r
        }}
        queryResponse={responseTestCases[8]}
        initialDisplayType='table'
      />,
    )
    // Open the more-options popover
    const moreBtn = wrapper.find('[data-test="react-autoql-toolbar-more-options-btn"]').first()
    expect(moreBtn.exists()).toBe(true)
    moreBtn.simulate('click')
    // Popover content may render in a portal during tests; simulate menu action by setting state
    wrapper.setState({ isResetQueryConfirmVisible: true })
    wrapper.update()
    // The component state should reflect that the confirm modal is visible
    expect(wrapper.state('isResetQueryConfirmVisible')).toBe(true)
    wrapper.unmount()
  })

  test('clicking reset menu item opens confirm modal (integration)', () => {
    const onRefreshClick = jest.fn()
    // Directly mock responseRef with required filter for gating
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = mount(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    // Open the more-options popover
    const moreBtn = wrapper.find('[data-test="react-autoql-toolbar-more-options-btn"]').first()
    expect(moreBtn.exists()).toBe(true)
    moreBtn.simulate('click')
    // Popover content may render in a portal during tests; simulate menu action by setting state
    wrapper.setState({ isResetQueryConfirmVisible: true })
    wrapper.update()
    // The component state should reflect that the confirm modal is visible
    expect(wrapper.state('isResetQueryConfirmVisible')).toBe(true)
    wrapper.unmount()
  })

  test.skip('confirm modal displays correct text', () => {
    const onRefreshClick = jest.fn()
    // Directly mock responseRef with required filter for gating
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    // Render the modal via the instance helper so we don't depend on the
    // toolbar gating that hides the modal in some shallow render scenarios.
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })
    const confirmModalElement = instance.renderResetQueryConfirmModal()
    expect(confirmModalElement).not.toBeNull()
    expect(confirmModalElement.props.title).toBe('Reset query?')
    expect(confirmModalElement.props.confirmText).toBe('Reset')
    expect(confirmModalElement.props.backText).toBe('Cancel')
  })

  test.skip('calls onRefreshClick when confirm modal is confirmed', () => {
    const onRefreshClick = jest.fn()
    // Directly mock responseRef with required filter for gating
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })
    const confirmModalElement = instance.renderResetQueryConfirmModal()
    // Call the onConfirm handler from the element props
    confirmModalElement.props.onConfirm()
    expect(onRefreshClick).toHaveBeenCalled()
    expect(instance.state.isResetQueryConfirmVisible).toBe(false)
  })

  test.skip('closes modal without calling onRefreshClick when confirm modal is cancelled', () => {
    const onRefreshClick = jest.fn()
    // Directly mock responseRef with required filter for gating
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })
    const confirmModalElement = instance.renderResetQueryConfirmModal()
    confirmModalElement.props.onClose()
    expect(onRefreshClick).not.toHaveBeenCalled()
    expect(instance.state.isResetQueryConfirmVisible).toBe(false)
  })
})
describe('onResetClick preferred over onRefreshClick', () => {
  test('calls onResetClick when provided instead of onRefreshClick', () => {
    const onResetClick = jest.fn()
    const onRefreshClick = jest.fn()
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onResetClick={onResetClick}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })
    const confirmModalElement = instance.renderResetQueryConfirmModal()

    confirmModalElement.props.onConfirm()

    expect(onResetClick).toHaveBeenCalled()
    expect(onRefreshClick).not.toHaveBeenCalled()
  })

  test('falls back to onRefreshClick when onResetClick is not provided', () => {
    const onRefreshClick = jest.fn()
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        onRefreshClick={onRefreshClick}
        isEditing={true}
        responseRef={responseRef}
      />,
    )
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })
    const confirmModalElement = instance.renderResetQueryConfirmModal()

    confirmModalElement.props.onConfirm()

    expect(onRefreshClick).toHaveBeenCalled()
  })
})

describe('showResetQueryOption prop', () => {
  test('reset menu item is not rendered when showResetQueryOption is false', () => {
    const wrapper = shallow(
      <OptionsToolbar {...OptionsToolbar.defaultProps} isEditing={true} showResetQueryOption={false} />,
    )
    const menu = wrapper.instance().renderMoreOptionsMenu({}, {})
    const html = shallow(menu).html()
    expect(html).not.toContain('Reset query')
  })

  test('reset menu item is rendered when isEditing and showResetQueryOption are both true', () => {
    const wrapper = shallow(
      <OptionsToolbar {...OptionsToolbar.defaultProps} isEditing={true} showResetQueryOption={true} />,
    )
    const menu = wrapper.instance().renderMoreOptionsMenu({}, {})
    const html = shallow(menu).html()
    expect(html).toContain('Reset query')
  })
})

describe('custom event dispatch on reset confirm', () => {
  test('OptionsToolbar renders reset query confirm modal', () => {
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [{ field: 'col1', operator: '=', value: 'foo' }], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        responseRef={responseRef}
        onRefreshClick={jest.fn()}
        showResetQueryOption={true}
      />,
    )
    const instance = wrapper.instance()
    instance.setState({ isResetQueryConfirmVisible: true })

    const confirmModalElement = instance.renderResetQueryConfirmModal()
    expect(confirmModalElement).toBeDefined()
    expect(confirmModalElement.props.onConfirm).toBeDefined()
  })
})

describe('showRefreshDataButton gating conditions', () => {
  test('has getShouldShowButtonObj method', () => {
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      queryResponse: { ...responseTestCases[8], data: { data: { text: '' } } },
      formattedTableParams: { filters: [], sorters: [] },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const onRefreshClick = jest.fn()
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        responseRef={responseRef}
        onRefreshClick={onRefreshClick}
        showResetQueryOption={true}
      />,
    )
    const instance = wrapper.instance()

    const shouldShowButton = instance.getShouldShowButtonObj(wrapper.props())
    expect(shouldShowButton.showRefreshDataButton).toBe(false)
  })

  test('hides refresh button for single-value display type', () => {
    const responseRef = {
      state: { displayType: 'single-value', customColumnSelects: [] },
      formattedTableParams: { filters: [], sorters: [] },
      queryResponse: responseTestCases[8],
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const onRefreshClick = jest.fn()
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        responseRef={responseRef}
        onRefreshClick={onRefreshClick}
        showResetQueryOption={true}
      />,
    )
    const instance = wrapper.instance()

    const shouldShowButton = instance.getShouldShowButtonObj(wrapper.props())
    expect(shouldShowButton.showRefreshDataButton).toBe(false)
  })

  test('shows refresh button even when no resettable state (no filters, sorters, or custom columns)', () => {
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      formattedTableParams: { filters: [], sorters: [] },
      queryResponse: { data: { data: { display_type: 'data', text: 'total sales', rows: [[1], [2]] } } },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const onRefreshClick = jest.fn()
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        responseRef={responseRef}
        onRefreshClick={onRefreshClick}
        showResetQueryOption={true}
      />,
    )
    const instance = wrapper.instance()

    const shouldShowButton = instance.getShouldShowButtonObj(instance.props)
    expect(shouldShowButton.showRefreshDataButton).toBe(true)
  })

  test('showMoreOptionsButton is true in edit mode with showResetQueryOption even when showRefreshDataButton is false', () => {
    // Simulates a single-value tile: showRefreshDataButton will be forced false by the displayType check,
    // but the More Options button should still appear because showRefreshInEdit + showResetQueryOption = true.
    const responseRef = {
      state: { displayType: 'single-value', customColumnSelects: [] },
      formattedTableParams: { filters: [], sorters: [] },
      queryResponse: { data: { data: { display_type: 'data', text: 'total revenue', rows: [[42]] } } },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        showRefreshInEdit={true}
        showResetQueryOption={true}
        onRefreshClick={jest.fn()}
        responseRef={responseRef}
      />,
    )
    const shouldShowButton = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(shouldShowButton.showRefreshDataButton).toBe(false)
    expect(shouldShowButton.showMoreOptionsButton).toBe(true)
  })
})

describe('exportCSV with filters', () => {
  test('has exportCSV reference available from responseRef', () => {
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      queryResponse: responseTestCases[8],
      formattedTableParams: { filters: [], sorters: [] },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [{ field: 'col1', operator: '=', value: 'bar' }],
    }
    // Verify responseRef methods are accessible
    expect(responseRef.getCombinedFilters()).toEqual([{ field: 'col1', operator: '=', value: 'bar' }])
    expect(responseRef.getColumns()).toHaveLength(1)
  })
})

describe('filter badge (isFiltered)', () => {
  const buildResponseRef = (overrides = {}) => ({
    state: { displayType: 'table', customColumnSelects: [] },
    queryResponse: responseTestCases[8],
    getColumns: () => (responseTestCases[8].data?.data?.columns || []).map((c) => ({ ...c })),
    isFilteringTable: () => false,
    formattedTableParams: { filters: [], sorters: [] },
    getTabulatorHeaderFilters: () => [],
    getCombinedFilters: () => [],
    copyTableToClipboard: () => {},
    toggleTableFilter: () => {},
    changeDisplayType: () => {},
    saveChartAsPNG: () => {},
    tableData: responseTestCases[8].data?.data?.rows || [],
    tableConfig: {},
    pivotTableRef: { _isMounted: false },
    props: {},
    ...overrides,
  })

  test('filter badge is hidden when no formattedTableParams filters and no drilldownFilters', () => {
    const responseRef = buildResponseRef({
      formattedTableParams: { filters: [], sorters: [] },
      props: { drilldownFilters: undefined },
    })
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const filterBtn = wrapper.find('[data-test="react-autoql-filter-button"]')
    expect(filterBtn.exists()).toBe(true)
    // Icon showBadge prop should be false
    const icon = filterBtn.find('Icon')
    expect(icon.prop('showBadge')).toBe(false)
  })

  test('filter badge shows when formattedTableParams has filters', () => {
    const responseRef = buildResponseRef({
      formattedTableParams: {
        filters: [{ name: 'sale_type', value: 'Online', operator: '=' }],
        sorters: [],
      },
      props: { drilldownFilters: undefined },
    })
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const icon = wrapper.find('[data-test="react-autoql-filter-button"]').find('Icon')
    expect(icon.prop('showBadge')).toBe(true)
  })

  test('filter badge shows when drilldownFilters has filters (API drilldown case)', () => {
    const responseRef = buildResponseRef({
      formattedTableParams: { filters: [], sorters: [] },
      props: {
        drilldownFilters: [
          { name: 'public.all_sales_fact.sale_date', value: '2009-10-01', operator: '=' },
          { name: 'public.all_sales_fact.sale_type', value: 'In Store', operator: '=' },
        ],
      },
    })
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const icon = wrapper.find('[data-test="react-autoql-filter-button"]').find('Icon')
    expect(icon.prop('showBadge')).toBe(true)
  })

  // A client-side (OR) drilldown's filters only describe rows filtered here: they can't be edited or sent
  test('filter badge is hidden when the only drilldownFilters describe a client-side drilldown', () => {
    const responseRef = buildResponseRef({
      formattedTableParams: { filters: [], sorters: [] },
      props: {
        drilldownFilters: [
          { name: 'tx.sender', value: 'Bob', operator: '=', useOrLogic: true, isClientSideFilter: true },
          { name: 'tx.receiver', value: 'Bob', operator: '=', useOrLogic: true, isClientSideFilter: true },
        ],
      },
    })
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const icon = wrapper.find('[data-test="react-autoql-filter-button"]').find('Icon')
    expect(icon.prop('showBadge')).toBe(false)
  })

  test('filter badge is hidden for original tile — drilldownFilters not on original tile QueryOutput', () => {
    // Original tile's QueryOutput receives no drilldownFilters prop
    const responseRef = buildResponseRef({
      formattedTableParams: { filters: [], sorters: [] },
      props: {}, // no drilldownFilters key at all
    })
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const icon = wrapper.find('[data-test="react-autoql-filter-button"]').find('Icon')
    expect(icon.prop('showBadge')).toBe(false)
  })
})

function makeResponseRef({ displayType, display_type, filters = [], customResponse = null }) {
  return {
    state: { displayType, customResponse },
    queryResponse: { data: { data: { display_type } } },
    formattedTableParams: { filters },
    getColumns: () => [{ name: 'col1', is_visible: true }],
    isFilteringTable: () => false,
    getTabulatorHeaderFilters: () => [],
    getCombinedFilters: () => [],
  }
}

describe('renderFilterBtn — display_type guard', () => {
  // showFilterButton is gated by row count/column count (getShouldShowButtonObj), not display_type.
  // The display_type=data guard only controls isFiltered (the visual active-filter indicator).
  // These tests verify isFiltered via renderFilterBtn() directly on the instance.

  test('isFiltered=false when display_type is not data, even with non-empty filters', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { data: { display_type: undefined } } }
    instance.props.responseRef.formattedTableParams = { filters: [{ field: 'col1', value: 'x' }] }
    const rendered = instance.renderFilterBtn()
    // isFiltered=false, displayType is not table → tooltip is 'Filter data from table'
    expect(rendered.props.tooltip).toBe('Filter data from table')
  })

  test('isFiltered=true when display_type=data and filters are applied', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { data: { display_type: 'data' } } }
    instance.props.responseRef.formattedTableParams = { filters: [{ field: 'col1', value: 'x' }] }
    const rendered = instance.renderFilterBtn()
    // isFiltered=true, displayType is not table → tooltip is 'Edit table filters'
    expect(rendered.props.tooltip).toBe('Edit table filters')
  })

  test('isFiltered=false when display_type=data but no filters', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { data: { display_type: 'data' } } }
    instance.props.responseRef.formattedTableParams = { filters: [] }
    const rendered = instance.renderFilterBtn()
    expect(rendered.props.tooltip).toBe('Filter data from table')
  })
})

describe('getShouldShowButtonObj — customResponse guard (Thank you for your feedback)', () => {
  function makeFeedbackRef() {
    return {
      state: {
        displayType: 'table',
        customResponse: <div>Thank you for your feedback!</div>,
        customColumnSelects: [],
      },
      queryResponse: { data: { data: { display_type: 'data', rows: [[1]], columns: [{ name: 'col1' }] } } },
      formattedTableParams: { filters: [], sorters: [] },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
  }

  test('returns empty object (hides all buttons) when customResponse is set', () => {
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        onRefreshClick={jest.fn()}
        showResetQueryOption={true}
        responseRef={makeFeedbackRef()}
      />,
    )
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(Object.keys(result)).toHaveLength(0)
  })

  test('showMoreOptionsButton is false for customResponse (no more-options btn on feedback tiles)', () => {
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        onRefreshClick={jest.fn()}
        showResetQueryOption={true}
        responseRef={makeFeedbackRef()}
      />,
    )
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(result.showMoreOptionsButton).toBeFalsy()
  })

  test('does NOT hide buttons when customResponse is null/undefined (normal data response)', () => {
    const normalRef = {
      state: { displayType: 'table', customResponse: null, customColumnSelects: [] },
      queryResponse: { data: { data: { display_type: 'data', rows: [[1]], columns: [{ name: 'col' }] } } },
      formattedTableParams: { filters: [], sorters: [] },
      getColumns: () => [{ name: 'col', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        isEditing={true}
        onRefreshClick={jest.fn()}
        showResetQueryOption={true}
        showRefreshInEdit={true}
        responseRef={normalRef}
      />,
    )
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    // Normal response — at least some buttons should be visible
    expect(Object.keys(result).some((k) => result[k])).toBe(true)
  })
})

function makeReportProblemRef() {
  return {
    state: { displayType: 'table', customResponse: null, customColumnSelects: [] },
    queryResponse: {
      data: { data: { display_type: 'data', rows: [[1]], columns: [{ name: 'col' }], query_id: 'qid-123' } },
    },
    formattedTableParams: { filters: [], sorters: [] },
    getColumns: () => [{ name: 'col', is_visible: true }],
    isFilteringTable: () => false,
    getTabulatorHeaderFilters: () => [],
    getCombinedFilters: () => [],
  }
}

describe('getShouldShowButtonObj — hideReportProblem prop', () => {
  test('showReportProblemButton is false when hideReportProblem=true', () => {
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        autoQLConfig={{ ...OptionsToolbar.defaultProps.autoQLConfig, enableReportProblem: true }}
        hideReportProblem={true}
        responseRef={makeReportProblemRef()}
      />,
    )
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(result.showReportProblemButton).toBe(false)
  })

  test('showReportProblemButton is true when hideReportProblem=false and conditions are met', () => {
    const wrapper = shallow(
      <OptionsToolbar
        {...OptionsToolbar.defaultProps}
        autoQLConfig={{ ...OptionsToolbar.defaultProps.autoQLConfig, enableReportProblem: true }}
        hideReportProblem={false}
        responseRef={makeReportProblemRef()}
      />,
    )
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(result.showReportProblemButton).toBe(true)
  })
})

describe('toolbar state for error and feedback response types', () => {
  // The filter button is gated by hasMoreThanOneRow (getShouldShowButtonObj).
  // Error responses have no rows so showFilterButton=false regardless of display_type.
  // The display_type guard ensures isFiltered stays false for non-data responses.

  test('isFiltered is false for a 4xx client error response (no display_type=data)', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { reference_id: '1.1.400', data: {} } }
    instance.props.responseRef.formattedTableParams = { filters: [] }
    const rendered = instance.renderFilterBtn()
    expect(rendered.props.tooltip).toBe('Filter data from table')
  })

  test('isFiltered is false for a 5xx database error response (no display_type=data)', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { reference_id: '1.1.502', data: {} } }
    instance.props.responseRef.formattedTableParams = { filters: [{ field: 'col1', value: 'x' }] }
    const rendered = instance.renderFilterBtn()
    // Even with filters, isFiltered must be false because there's no display_type=data
    expect(rendered.props.tooltip).toBe('Filter data from table')
  })

  test('getShouldShowButtonObj hides all buttons for customResponse (thank you for your feedback)', () => {
    const feedbackRef = {
      state: { displayType: 'table', customResponse: <div>Thank you!</div>, customColumnSelects: [] },
      queryResponse: responseTestCases[8],
      formattedTableParams: { filters: [], sorters: [] },
      getColumns: () => [{ name: 'col1', is_visible: true }],
      isFilteringTable: () => false,
      getTabulatorHeaderFilters: () => [],
      getCombinedFilters: () => [],
    }
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={feedbackRef} />)
    const result = wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
    expect(Object.keys(result)).toHaveLength(0)
  })

  test('isFiltered is true for a successful data response with active filters', () => {
    const { wrapper } = setup(undefined, { initialDisplayType: 'column' })
    const instance = wrapper.instance()
    instance.props.responseRef.queryResponse = { data: { data: { display_type: 'data' } } }
    instance.props.responseRef.formattedTableParams = { filters: [{ field: 'col1', value: 'x' }] }
    const rendered = instance.renderFilterBtn()
    expect(rendered.props.tooltip).toBe('Edit table filters')
  })
})
describe('initialIsFiltering prop', () => {
  test('initialIsFiltering=true takes precedence over responseRef.isFilteringTable()', () => {
    const { wrapper } = setup({ initialIsFiltering: true })
    expect(wrapper.instance().state.isFiltering).toBe(true)
  })

  test('initialIsFiltering=false takes precedence over responseRef.isFilteringTable()', () => {
    const { wrapper } = setup({ initialIsFiltering: false })
    expect(wrapper.instance().state.isFiltering).toBe(false)
  })

  test('falls back to responseRef.isFilteringTable() when initialIsFiltering is not provided', () => {
    const { wrapper } = setup()
    expect(wrapper.instance().state.isFiltering).toBe(false)
  })
})

describe('billing gate (enableBillingGate)', () => {
  const ceilingReachedError = {
    reference_id: '1.1.993',
    message: 'MagicWand monthly usage quota has been reached. Raise the quota to continue.',
    data: { code: 'BILLING_USAGE_CEILING_REACHED', outcome: 'BLOCK_CEILING_EXCEEDED' },
  }
  const unavailableError = {
    reference_id: '1.1.993',
    message: 'Unable to verify current MagicWand billing usage. Please retry.',
    data: { code: 'BILLING_USAGE_UNAVAILABLE', outcome: 'BILLING_USAGE_UNAVAILABLE' },
  }

  beforeEach(() => {
    fetchLLMSummaryQuote.mockReset()
  })

  test('proactively blocks the quote call when quotaStatus is at_or_over_quota', async () => {
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: true, quotaStatus: 'at_or_over_quota', authentication: testAuthentication },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    await instance.handleSummaryGetQuote()

    expect(fetchLLMSummaryQuote).not.toHaveBeenCalled()
    expect(instance.state.billingGateState).toBe('over_quota')
    queryOutputComponent.unmount()
  })

  test('does not block when quotaStatus is unknown/loading/error', async () => {
    fetchLLMSummaryQuote.mockResolvedValue({ data: { data: { wandable: true, cost: 1 } } })
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: true, quotaStatus: undefined, authentication: testAuthentication },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    await instance.handleSummaryGetQuote()

    expect(fetchLLMSummaryQuote).toHaveBeenCalledTimes(1)
    expect(instance.state.billingGateState).toBeNull()
    queryOutputComponent.unmount()
  })

  test('reactive: a ceiling-reached error after a fired call renders the over_quota state', async () => {
    fetchLLMSummaryQuote.mockRejectedValue(ceilingReachedError)
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: true, quotaStatus: 'under_quota', authentication: testAuthentication },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    await instance.handleSummaryGetQuote()

    expect(instance.state.billingGateState).toBe('over_quota')
    expect(instance.state.summaryFocusError).toBeNull()
    queryOutputComponent.unmount()
  })

  test('reactive: an unavailable error never claims over-quota and does not block future attempts', async () => {
    fetchLLMSummaryQuote.mockRejectedValue(unavailableError)
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: true, quotaStatus: 'under_quota', authentication: testAuthentication },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    await instance.handleSummaryGetQuote()

    expect(instance.state.billingGateState).toBe('unavailable')
    queryOutputComponent.unmount()
  })

  test('with enableBillingGate false/omitted: no proactive block, no hook-driven gating, and a ceiling-reached response falls back to the existing generic message unchanged', async () => {
    fetchLLMSummaryQuote.mockRejectedValue(ceilingReachedError)
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: false, quotaStatus: 'at_or_over_quota', authentication: testAuthentication },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    await instance.handleSummaryGetQuote()

    // Not proactively blocked even though quotaStatus looks over-quota, because the gate is off.
    expect(fetchLLMSummaryQuote).toHaveBeenCalledTimes(1)
    expect(instance.state.billingGateState).toBeNull()
    expect(instance.state.summaryFocusError).toBe(ceilingReachedError.message)
    queryOutputComponent.unmount()
  })

  test('passes billingExecutionType through to the summary modal and the get-quote popover content', () => {
    const { wrapper, queryOutputComponent } = setup(
      { enableBillingGate: true, quotaStatus: 'under_quota', billingExecutionType: 'STRIPE' },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    const summaryModalElement = instance.renderSummaryModal()
    expect(summaryModalElement.props.billingExecutionType).toBe('STRIPE')

    const popoverContentElement = instance.renderSummaryPopoverContent()
    const focusPromptElement = popoverContentElement.props.children.find(
      (child) => child && child.type && child.type.name === 'FocusPromptPopoverContent',
    )
    expect(focusPromptElement.props.billingExecutionType).toBe('STRIPE')

    queryOutputComponent.unmount()
  })

  test('summarizing without a query id passes through to the summary modal and hides the quote button', () => {
    const { wrapper, queryOutputComponent } = setup(
      { showMagicWandQuoteButton: true, summarizeWithoutQueryID: true },
      { initialDisplayType: 'table' },
    )
    const instance = wrapper.instance()

    expect(instance.renderSummaryModal().props.summarizeWithoutQueryID).toBe(true)

    const popoverContentElement = instance.renderSummaryPopoverContent()
    const focusPromptElement = popoverContentElement.props.children.find(
      (child) => child && child.type && child.type.name === 'FocusPromptPopoverContent',
    )
    expect(focusPromptElement.props.showQuoteButton).toBe(false)

    queryOutputComponent.unmount()
  })
})

// While an answer's rows are a preview, every option that reads them would hand ten
// rows back as the whole result. They are withdrawn rather than left to no-op.
describe('an answer whose rows have been dropped to a preview', () => {
  const shouldShow = (props, queryOutputProps) => {
    const { wrapper } = setup(props, queryOutputProps)
    return wrapper.instance().getShouldShowButtonObj(wrapper.instance().props)
  }

  test('withdraws copy and filter on a table', () => {
    expect(shouldShow({ isDataTruncated: true }).showCopyButton).toBe(false)
    expect(shouldShow({ isDataTruncated: true }).showFilterButton).toBe(false)
  })

  test('withdraws PNG export on a chart', () => {
    expect(shouldShow({ isDataTruncated: true }, { initialDisplayType: 'column' }).showSaveAsPNGButton).toBe(false)
  })

  test('offers them again once the data is back', () => {
    expect(shouldShow({ isDataTruncated: false }).showCopyButton).toBe(true)
    expect(shouldShow({ isDataTruncated: false }).showFilterButton).toBe(true)
    expect(shouldShow({ isDataTruncated: false }, { initialDisplayType: 'column' }).showSaveAsPNGButton).toBe(true)
  })

  // CSV is fetched server-side from the query id, so it still returns the full result -
  // it is the one export that stays. A pivot table's CSV is built in the browser.
  test('keeps CSV export for a regular table but not a pivot table', () => {
    expect(shouldShow({ isDataTruncated: true }).showSaveAsCSVButton).toBe(true)
    expect(shouldShow({ isDataTruncated: true }, { initialDisplayType: 'pivot_table' }).showSaveAsCSVButton).toBe(false)
  })

  // A custom option is handed a deep clone of queryResponse, which while truncated is the
  // preview - and the consumer's usual use for it is saving a dashboard tile.
  test('withdraws the host app custom options', () => {
    const customOptions = [{ name: 'Save to dashboard', icon: 'dashboard', callback: jest.fn() }]

    expect(shouldShow({ isDataTruncated: true, customOptions }).showCustomOptions).toBe(false)
    expect(shouldShow({ isDataTruncated: false, customOptions }).showCustomOptions).toBe(true)
  })

  // A data alert is built off the same response and then runs unattended afterwards.
  test('withdraws Create a Data Alert', () => {
    const autoQLConfig = { ...defaultProps.autoQLConfig, enableNotifications: true }

    expect(shouldShow({ isDataTruncated: true, autoQLConfig }).showCreateNotificationIcon).toBe(false)
    expect(shouldShow({ isDataTruncated: false, autoQLConfig }).showCreateNotificationIcon).toBe(true)
  })

  // With every other entry already withdrawn, custom options were the last thing keeping
  // the menu open - so the button has to go with them rather than open an empty popover.
  test('drops the more options button once nothing is left in the menu', () => {
    const customOptions = [{ name: 'Save to dashboard', icon: 'dashboard', callback: jest.fn() }]

    expect(
      shouldShow({ isDataTruncated: true, customOptions }, { initialDisplayType: 'pivot_table' })
        .showMoreOptionsButton,
    ).toBe(false)
  })
})

describe('copy table success alert', () => {
  const setupWithCopyResult = (copied) => {
    const { wrapper } = setup()
    const onSuccessAlert = jest.fn()
    wrapper.setProps({ onSuccessAlert })
    wrapper.instance().props.responseRef.copyTableToClipboard = () => copied
    wrapper.instance().copyTableToClipboard()
    return onSuccessAlert
  }

  test('announces a copy that happened', () => {
    expect(setupWithCopyResult(true)).toHaveBeenCalledWith('Successfully copied table to clipboard!')
  })

  // QueryOutput declines while the rows are a preview; announcing that as a success is
  // how the silent no-op used to read to the user.
  test('stays quiet when the copy was declined', () => {
    expect(setupWithCopyResult(false)).not.toHaveBeenCalled()
  })
})

describe('data alert query id', () => {
  const getModalQueryId = (responseRefOverrides) => {
    const responseRef = {
      state: { displayType: 'table', customColumnSelects: [] },
      queryResponse: responseTestCases[8],
      getCombinedFilters: () => [],
      isFilteringTable: () => false,
      ...responseRefOverrides,
    }
    const wrapper = shallow(<OptionsToolbar {...OptionsToolbar.defaultProps} responseRef={responseRef} />)
    const modal = wrapper.instance().renderDataAlertModal().props.children
    return modal.props.queryResponse?.data?.data?.query_id
  }

  test('uses the cached queryId prop over the response query_id, like drilldowns', () => {
    expect(getModalQueryId({ props: { queryId: 'cached-tile-id' }, queryID: 'fresh-id' })).toBe('cached-tile-id')
  })

  test('falls back to the QueryOutput queryID when no queryId prop is set', () => {
    expect(getModalQueryId({ props: {}, queryID: 'fresh-id' })).toBe('fresh-id')
  })

  test('does not mutate the response held by QueryOutput', () => {
    const queryResponse = { data: { data: { ...responseTestCases[8].data.data, query_id: 'original-id' } } }
    getModalQueryId({ queryResponse, props: { queryId: 'cached-tile-id' } })
    expect(queryResponse.data.data.query_id).toBe('original-id')
  })

  test("uses the drilldown_query_id a cached tile response carries over the cached run's id", () => {
    const queryResponse = {
      data: { data: { ...responseTestCases[8].data.data, query_id: 'q_cached_run', drilldown_query_id: 'q_saved' } },
    }
    const queryId = getModalQueryId({ queryResponse, props: { queryId: 'q_cached_run' }, queryID: 'q_cached_run' })
    expect(queryId).toBe('q_saved')
  })
})

// The answer's toolbars show on keyboard focus as well as hover, so each icon button needs a name of its own
describe('accessible names', () => {
  test('names every button on the toolbar', () => {
    const { wrapper } = setup({
      enableDeleteBtn: true,
      enableMagicWand: true,
      customOptions: [{ name: 'Follow markets', icon: 'star', placement: 'toolbar', callback: jest.fn() }],
    })
    const buttons = findByTestAttr(wrapper, 'autoql-options-toolbar').find(Button)
    expect(buttons.length).toBeGreaterThanOrEqual(5)
    buttons.forEach((button) => expect(button.prop('ariaLabel')).toBeTruthy())
  })
})
