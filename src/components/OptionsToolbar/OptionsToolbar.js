import React from 'react'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import { format } from 'sql-formatter'
import _cloneDeep from 'lodash.clonedeep'
import { isMobile } from 'react-device-detect'
import {
  exportCSV,
  isTableType,
  areAllColumnsHidden,
  areSomeColumnsHidden,
  isChartType,
  deepEqual,
  autoQLConfigDefault,
  authenticationDefault,
  getAuthentication,
  getAutoQLConfig,
  dataFormattingDefault,
  fetchLLMSummaryQuote,
  MAX_DATA_PAGE_SIZE,
} from 'autoql-fe-utils'

import { Icon } from '../Icon'
import { Modal } from '../Modal'
import { Button } from '../Button'
import { Popover } from '../Popover'
import { Tooltip } from '../Tooltip'
import { ReportProblemModal } from '../ReportProblemModal'
import { ConfirmModal } from '../ConfirmModal'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'
import { ColumnVisibilityModal } from '../ColumnVisibilityModal'
import DataAlertModal from '../Notifications/DataAlertModal/DataAlertModal'
import SummaryModal from '../SummaryModal/SummaryModal'
import FocusPromptPopoverContent from '../FocusPromptPopover/FocusPromptPopoverContent'
import { shouldShowSummaryButton, getSummaryButtonDisabledState } from '../../utils/summaryButtonUtils'
import { useMagicWandBillingGate, getMagicWandBillingErrorState } from '../../hooks/billing'
import { getPinnedQueryId, isCombinedResponse } from '../../js/responseUtils'

import { autoQLConfigType, authenticationType, dataFormattingType } from '../../props/types'

import './OptionsToolbar.scss'
import '../FocusPromptPopover/FocusPromptPopover.scss'

// A custom option with `placement: 'toolbar'` is a button of its own on the toolbar. Any other is an item in the
// More options menu, where every custom option went before `placement` existed.
const isToolbarOption = (option) => option?.placement === 'toolbar'

export class OptionsToolbar extends React.Component {
  constructor(props) {
    super(props)

    this.COMPONENT_KEY = uuid()
    this.TOOLTIP_ID = `react-autoql-options-toolbar-tooltip-${this.COMPONENT_KEY}`

    this.state = {
      isHideColumnsModalVisible: false,
      reportProblemMessage: undefined,
      isCSVDownloading: false,
      // Prefer initialIsFiltering when provided — responseRef may be mid-unmount, making isFilteringTable() unreliable here.
      isFiltering:
        typeof props.initialIsFiltering === 'boolean'
          ? props.initialIsFiltering
          : !!props.responseRef?.isFilteringTable(),
      isSummaryModalVisible: false,
      isSummaryPopoverOpen: false,
      isResetQueryConfirmVisible: false,
      summaryFocusPrompt: '',
      summaryFocusError: null,
      billingGateState: null,
      quoteResult: null,
      isFetchingQuote: false,
      previousDisplayType: null, // Track display type before switching to table for filtering
    }
  }

  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    enableDeleteBtn: PropTypes.bool,
    shouldRender: PropTypes.bool,
    enableFilterBtn: PropTypes.bool,
    enableCopyBtn: PropTypes.bool,
    // The answer's rows are a preview of the full result. Every option that reads the
    // rows on screen is withdrawn while this is true - see getShouldShowButtonObj.
    isDataTruncated: PropTypes.bool,
    isMarkdownMessage: PropTypes.bool,
    markdownContent: PropTypes.string,
    onCopyMarkdown: PropTypes.func,
    onSuccessAlert: PropTypes.func,
    onErrorCallback: PropTypes.func,
    onNewNotificationCallback: PropTypes.func,
    deleteMessageCallback: PropTypes.func,
    createDataAlertCallback: PropTypes.func,
    onCSVDownloadStart: PropTypes.func,
    onCSVDownloadFinish: PropTypes.func,
    onCSVDownloadProgress: PropTypes.func,
    onExpandClick: PropTypes.func,
    onRefreshClick: PropTypes.func,
    onResetClick: PropTypes.func,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    summarizeWithoutQueryID: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    quotaStatus: PropTypes.string,
    billingExecutionType: PropTypes.oneOf(['STRIPE', 'EXPORT']),
    onQuotaExceeded: PropTypes.func,
    showResetQueryOption: PropTypes.bool,
    hideReportProblem: PropTypes.bool,
    source: PropTypes.oneOfType([PropTypes.array, PropTypes.string]),
    scope: PropTypes.string,
    initialIsFiltering: PropTypes.bool,
    tooltipID: PropTypes.string,
    // The host's own actions on the answer (customToolbarOptions): in the More options menu, or as buttons of their
    // own with `placement: 'toolbar'`
    customOptions: PropTypes.arrayOf(
      PropTypes.shape({
        name: PropTypes.string.isRequired,
        icon: PropTypes.string,
        callback: PropTypes.func,
        placement: PropTypes.oneOf(['toolbar', 'menu']),
        tooltip: PropTypes.string,
      }),
    ),
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    enableFilterBtn: true,
    enableDeleteBtn: false,
    enableCopyBtn: true,
    isDataTruncated: false,
    isMarkdownMessage: false,
    markdownContent: undefined,
    onCopyMarkdown: undefined,
    shouldRender: true,
    onSuccessAlert: () => {},
    onErrorCallback: () => {},
    onNewNotificationCallback: () => {},
    deleteMessageCallback: () => {},
    createDataAlertCallback: () => {},
    onColumnVisibilitySave: () => {},
    onCSVDownloadStart: () => {},
    onCSVDownloadFinish: () => {},
    onCSVDownloadProgress: () => {},
    onExpandClick: () => {},
    onRefreshClick: undefined,
    onResetClick: undefined,
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    summarizeWithoutQueryID: false,
    enableBillingGate: false,
    quotaStatus: undefined,
    billingExecutionType: undefined,
    onQuotaExceeded: undefined,
    showResetQueryOption: false,
    source: undefined,
    scope: undefined,
  }

  componentDidMount = () => {
    this._isMounted = true
  }

  shouldComponentUpdate = (nextProps, nextState) => {
    if (this.state.activeMenu !== nextState.activeMenu) {
      return true
    }

    if (!this.props.shouldRender && !nextProps.shouldRender) {
      return false
    }

    const propsEqual = deepEqual(this.props, nextProps)
    const stateEqual = deepEqual(this.state, nextState)

    return !propsEqual || !stateEqual
  }

  componentDidUpdate = (prevProps, prevState) => {
    if (prevState.activeMenu === 'sql' && this.state.activeMenu !== 'sql') {
      this.setState({ sqlCopySuccess: false })
    }

    if (prevProps.displayType !== this.props.displayType) {
      this.setState({ activeMenu: undefined })
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
    clearTimeout(this.temporaryStateTimeout)
    clearTimeout(this.pivotTableCSVDownloadTimeout)
  }
  renderOpenInNewBtn = () => {
    return (
      <Button
        onClick={this.props.onExpandClick}
        className={this.getMenuItemClass('open-in-new-btn')}
        tooltip='Open in new window'
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        data-test='options-toolbar-open-in-new-btn'
        size='small'
      >
        <Icon type='open-in-new' />
      </Button>
    )
  }

  onTableFilter = (newTableData) => {
    const displayType = this.props.responseRef?.state?.displayType
    if (displayType === 'table') {
      // this shouldn't be affected when editing a pivot table
      this.setState({
        disableChartingOptions: newTableData?.length < 2,
      })
    }
  }

  setTemporaryState = (key, value, duration) => {
    this.setState({ [key]: value })
    this.temporaryStateTimeout = setTimeout(() => {
      this.setState({ [key]: undefined })
    }, duration)
  }

  copyTableToClipboard = () => {
    // Only announce a copy that happened: QueryOutput declines when the rows on screen
    // are a preview of a truncated answer, and there is no table mounted to read in
    // every display type.
    const copied = this.props.responseRef?.copyTableToClipboard()

    if (copied) {
      this.props.onSuccessAlert('Successfully copied table to clipboard!')
    }

    this.setTemporaryState('copiedTable', !!copied, 1000)
  }

  // The query id drilldowns use (getPinnedQueryId): never a cached dashboard run's own, which can't be exported
  getResponseQueryId = () => {
    const responseRef = this.props.responseRef
    return getPinnedQueryId(responseRef?.queryResponse, responseRef?.props?.queryId, responseRef?.queryID)
  }

  fetchCSVAndExport = () => {
    const queryId = this.getResponseQueryId()
    const query = this.props.responseRef?.queryResponse?.data?.data?.text
    const uniqueId = uuid()

    this.props.onCSVDownloadStart({ id: uniqueId, queryId, query })
    return exportCSV({
      queryId,
      ...getAuthentication(this.props.authentication),
      filters: this.props.responseRef?.queryResponse?.data?.data?.fe_req?.session_filter_locks,
      tableFilters: this.props.responseRef?.getCombinedFilters?.(),
      source: this.props.responseRef?.props?.source,
      scope: this.props.responseRef?.queryResponse?.data?.data?.fe_req?.scope ?? this.props.scope,
      csvProgressCallback: (percentCompleted) =>
        this.props.onCSVDownloadProgress({
          id: uniqueId,
          progress: percentCompleted,
        }),
    })
      .then((response) => {
        const url = window.URL.createObjectURL(new Blob([response.data]))
        const link = document.createElement('a')
        link.href = url
        link.setAttribute('download', 'export.csv')
        document.body.appendChild(link)
        link.click()

        const exportLimit = parseInt(response?.headers?.['export-limit'])
        const limitReached = response?.headers?.['limit-reached']?.toLowerCase() === 'true'

        this.props.onCSVDownloadFinish({
          id: uniqueId,
          exportLimit,
          limitReached,
        })
      })
      .catch((error) => {
        // exportCSV rejects with error.response, which is undefined when the
        // request never got a usable response (network failure, or a gateway
        // error like a 502 whose response the browser blocks). Always hand the
        // callback a truthy error so the failure isn't reported as a success.
        this.props.onCSVDownloadFinish({ id: uniqueId, error: error ?? new Error('CSV export failed') })
        console.error(error)
      })
  }

  onCSVMenuButtonClick = () => {
    this.setState({ activeMenu: undefined })
    const displayType = this.props.responseRef?.state?.displayType
    const isPivotTable = displayType === 'pivot_table'
    const uniqueId = uuid()

    // A pivot table's CSV is built from its rows in the browser, and so is any table of an answer made there from
    // several sources' answers (isCombinedResponse): there is no one query on the server to export.
    if (isPivotTable || isCombinedResponse(this.props.responseRef?.queryResponse)) {
      const tableRef = isPivotTable ? this.props.responseRef?.pivotTableRef : this.props.responseRef?.tableRef
      if (tableRef?._isMounted) {
        this.props.onCSVDownloadStart({ id: uniqueId })
        // saveAsCSV throws, rather than rejects, when the table has no Tabulator yet: either way the download ends
        Promise.resolve()
          .then(() => tableRef.saveAsCSV(2000))
          .then(() => {
            this.props.onCSVDownloadProgress({ id: uniqueId, progress: 100 })
            this.props.onCSVDownloadFinish({ id: uniqueId })
          })
          .catch((error) => {
            console.error(error)
            this.props.onCSVDownloadFinish({ id: uniqueId, error: error ?? new Error('CSV export failed') })
          })
      }
    } else {
      this.fetchCSVAndExport()
    }
  }

  saveChartAsPNG = () => {
    try {
      this.props.responseRef?.saveChartAsPNG()
      this.props.onPNGDownloadFinish()
    } catch (error) {
      console.error('error downloading PNG:', error)
    }
  }

  deleteMessage = () => {
    this.props.deleteMessageCallback()
  }

  copySQL = () => {
    const sql = this.props.responseRef?.queryResponse?.data?.data?.sql
    const el = document.createElement('textarea')
    el.value = sql
    document.body.appendChild(el)
    el.select()
    document.execCommand('copy')
    this.setTemporaryState('copiedSQL', true, 1000)
    this.props.onSuccessAlert('Successfully copied generated query to clipboard!')

    this.setState({ sqlCopySuccess: true })
  }

  showHideColumnsModal = () => this.setState({ isHideColumnsModalVisible: true })
  closeColumnVisibilityModal = () => this.setState({ isHideColumnsModalVisible: false })

  closeDataAlertModal = () => this.setState({ activeMenu: undefined })

  onColumnVisibilitySave = (columns) => {
    const formattedColumns = columns.map((col) => ({
      ...col,
      visible: col.checked ?? col.is_visible,
      is_visible: col.checked ?? col.is_visible,
    }))
    this.props.responseRef?.updateColumns(formattedColumns)
    this.closeColumnVisibilityModal()
  }

  renderHideColumnsModal = () => {
    const cols = this.props.responseRef?._isMounted && this.props.responseRef?.getColumns()
    if (!cols || !cols.length) return null
    const columns = cols.map((col) => ({ ...col, content: col.display_name, checked: col.is_visible }))
    return (
      <ErrorBoundary>
        <ColumnVisibilityModal
          columns={columns}
          isVisible={this.state.isHideColumnsModalVisible}
          onClose={this.closeColumnVisibilityModal}
          onConfirm={this.onColumnVisibilitySave}
        />
      </ErrorBoundary>
    )
  }

  onDataAlertSave = () => {
    this.setState({ activeMenu: undefined })
  }

  renderDataAlertModal = () => {
    const queryResponse = _cloneDeep(this.props.responseRef?.queryResponse)
    const filters = this.props.responseRef?.getCombinedFilters()

    // Pin the alert to the same query id drilldowns use. On a dashboard a cached-refresh response can
    // carry a different query_id than the tile's cached one, and that id has no usable post-proc data.
    const queryId = this.getResponseQueryId()
    if (queryId && queryResponse?.data?.data) {
      queryResponse.data.data.query_id = queryId
    }

    return (
      <ErrorBoundary>
        <DataAlertModal
          authentication={this.props.authentication}
          dataFormatting={this.props.dataFormatting}
          isVisible={this.state.activeMenu === 'notification'}
          onClose={this.closeDataAlertModal}
          onErrorCallback={this.props.onErrorCallback}
          onSuccessAlert={this.props.onSuccessAlert}
          onSave={this.onDataAlertSave}
          tooltipID={this.props.tooltipID}
          queryResponse={queryResponse}
          filters={filters}
          autoQLConfig={this.props.autoQLConfig}
          enableAlphaAlertSettings={!!this.props.autoQLConfig?.projectId}
        />
      </ErrorBoundary>
    )
  }

  renderReportProblemModal = () => {
    return (
      <ReportProblemModal
        ref={(r) => (this.reportProblemRef = r)}
        authentication={this.props.authentication}
        onClose={() => {
          this.setState({
            activeMenu: undefined,
          })
        }}
        onReportProblem={({ successMessage, error }) => {
          if (successMessage) {
            this.props.onSuccessAlert(successMessage)
            if (this._isMounted) {
              this.setState({
                activeMenu: undefined,
              })
            }
          } else if (error) {
            this.props.onErrorCallback(error)
          }
        }}
        responseRef={this.props.responseRef}
        isVisible={this.state.activeMenu === 'report-problem'}
      />
    )
  }

  reportQueryProblem = (reason) => {
    if (this.reportProblemRef?._isMounted) {
      this.reportProblemRef.reportQueryProblem(reason)
    }
  }

  renderResetQueryConfirmModal = () => {
    return (
      <ConfirmModal
        isVisible={this.state.isResetQueryConfirmVisible}
        onClose={() => this.setState({ isResetQueryConfirmVisible: false })}
        onConfirm={() => {
          this.setState({ isResetQueryConfirmVisible: false })

          if (this.props.onResetClick) {
            this.props.onResetClick()
          } else if (this.props.onRefreshClick) {
            this.props.onRefreshClick()
          }
        }}
        title='Reset query?'
        confirmText='Reset'
        backText='Cancel'
      >
        <p>This will reset the query to its default state and rerun it. Are you sure you want to continue? </p>
      </ConfirmModal>
    )
  }

  // What a custom option's callback is handed, whether it was clicked on the toolbar or in the menu
  onCustomOptionClick = (option) => {
    const responseRef = this.props.responseRef
    const responseCopy = _cloneDeep(responseRef?.queryResponse)
    this.setState({ activeMenu: undefined })
    const cols = responseRef?.state?.columns
    const columnVisibility = {}
    cols?.forEach((col) => {
      if (col.name) columnVisibility[col.name] = col.is_visible
    })
    // A second argument, which callbacks written before it ignore: a way to capture the
    // answer as it's shown now (QueryOutput.captureForReport), for "Add to Report…".
    const extra = {
      captureForReport: (options) => responseRef?.captureForReport?.(options) ?? { ok: false, reason: 'unsupported' },
    }
    option.callback?.(
      {
        query: responseRef?.queryResponse?.data?.data?.text,
        queryId: this.getResponseQueryId(),
        queryResponse: responseCopy,
        aggConfig: _cloneDeep(responseRef?.state?.aggConfig),
        displayType: responseRef?.state?.displayType,
        columnSelects: responseCopy?.data?.data?.fe_req?.additional_selects,
        displayOverrides: responseCopy?.data?.data?.fe_req?.display_overrides,
        filters: responseCopy?.data?.data?.fe_req?.session_filter_locks,
        tableFilters: responseRef?.getCombinedFilters?.(),
        orders: responseCopy?.data?.data?.fe_req?.orders,
        dataConfig: {
          tableConfig: _cloneDeep(responseRef?.tableConfig),
          pivotTableConfig: _cloneDeep(responseRef?.pivotTableConfig),
        },
        networkColumnConfig: _cloneDeep(responseRef?.state?.networkColumnConfig),
        chartControls: _cloneDeep(responseRef?.state?.chartControls),
        columnVisibility,
      },
      extra,
    )
  }

  getMenuItemClass = (className) => {
    return `react-autoql-toolbar-btn react-autoql-btn ${className || ''}`
  }

  renderMoreOptionsMenu = (props, shouldShowButton) => {
    return (
      <div className='more-options-menu' data-test='react-autoql-toolbar-more-options'>
        <ul className='context-menu-list'>
          {shouldShowButton.showSaveAsCSVButton && (
            <li
              onClick={this.onCSVMenuButtonClick}
              style={
                this.state.isCSVDownloading
                  ? {
                      pointerEvents: 'none', // This makes it not clickable
                      opacity: 0.6, // This grays it out to look disabled
                    }
                  : null
              }
            >
              <Icon
                type='download'
                style={{
                  marginRight: '7px',
                }}
              />
              {this.state.isCSVDownloading ? 'CSV file downloading...' : 'Download as CSV'}
            </li>
          )}
          {shouldShowButton.showSaveAsPNGButton && (
            <li
              onClick={() => {
                this.setState({ activeMenu: undefined })
                this.saveChartAsPNG()
              }}
            >
              <Icon
                type='download'
                style={{
                  marginRight: '7px',
                }}
              />
              Download as PNG
            </li>
          )}
          {shouldShowButton.showCopyButton && (
            <li
              onClick={() => {
                this.setState({ activeMenu: undefined })
                this.copyTableToClipboard()
              }}
            >
              <Icon
                type='copy'
                style={{
                  marginRight: '7px',
                }}
              />
              Copy table to clipboard
            </li>
          )}
          {shouldShowButton.showSQLButton && (
            <li
              onClick={() => {
                this.setState({ activeMenu: 'sql' })
              }}
            >
              <Icon type='database' /> View generated SQL
            </li>
          )}
          {shouldShowButton.showCreateNotificationIcon && (
            <li
              onClick={() => {
                this.setState({ activeMenu: 'notification' })
                this.props.createDataAlertCallback()
              }}
            >
              <Icon style={{ verticalAlign: 'middle', marginRight: '7px' }} type='notification' />
              Create a Data Alert...
            </li>
          )}
          {shouldShowButton.showCustomOptions &&
            this.props.customOptions
              .filter((option) => !isToolbarOption(option))
              .map((option, i) => {
                return (
                  <li key={`custom-option-${i}`} onClick={() => this.onCustomOptionClick(option)}>
                    <Icon style={{ verticalAlign: 'middle', marginRight: '7px' }} type={option.icon} />
                    {option.name}
                  </li>
                )
              })}
          {this.props.isEditing && this.props.showResetQueryOption && (
            <li
              className='context-menu-divider-top'
              onClick={() => this.setState({ activeMenu: undefined, isResetQueryConfirmVisible: true })}
            >
              <Icon type='refresh' style={{ marginRight: '7px' }} />
              Reset query
            </li>
          )}
        </ul>
      </div>
    )
  }

  isDrilldownResponse = (props) => {
    try {
      const queryText = props.responseRef?.queryResponse?.data?.data?.text

      if (queryText.split(' ')[0] === 'Drilldown:') {
        return true
      }
      return false
    } catch (error) {
      return false
    }
  }

  openReportProblemModal = () => {
    this.setState({ activeMenu: 'report-problem' })
  }

  renderSQLModal = () => {
    const sql = this.props.responseRef?.queryResponse?.data?.data?.sql?.[0]
    if (!sql) {
      return null
    }

    return (
      <ErrorBoundary>
        <Modal
          isVisible={this.state.activeMenu === 'sql'}
          footer={
            <div>
              <Button type='primary' onClick={() => this.setState({ activeMenu: undefined })}>
                Ok
              </Button>
            </div>
          }
          onClose={() => this.setState({ activeMenu: undefined })}
          title='Generated SQL'
          enableBodyScroll={false}
          width='600px'
        >
          <div className='copy-sql-modal-content'>
            <textarea className='copy-sql-formatted-text' value={`${format(sql)}`} disabled />
            <Button
              className={`copy-sql-btn ${this.state.sqlCopySuccess ? 'sql-copied' : ''}`}
              onClick={this.copySQL}
              tooltip='Copy to Clipboard'
              tooltipID={this.props.tooltipID}
            >
              <Icon type='copy' />
              {this.state.sqlCopySuccess && <Icon type='check' className='sql-copied' />}
            </Button>
          </div>
        </Modal>
      </ErrorBoundary>
    )
  }

  // Filters describing a client-side drilldown (isClientSideFilter) can't be edited or sent, so they don't count
  hasActiveFilters = (responseRef) =>
    !!(
      responseRef?.formattedTableParams?.filters?.length ||
      responseRef?.props?.drilldownFilters?.some((filter) => !filter?.isClientSideFilter)
    )

  renderFilterBtn = () => {
    const responseData = this.props.responseRef?.queryResponse?.data?.data
    const isDataResponse = responseData?.display_type === 'data'
    const isFiltered = isDataResponse && this.hasActiveFilters(this.props.responseRef)
    const displayType = this.props.responseRef?.state?.displayType
    const isTable = displayType === 'table'

    let tooltip = this.state.isFiltering ? 'Hide filters' : 'Filter table'
    if (!isTable) {
      tooltip = isFiltered ? 'Edit table filters' : 'Filter data from table'
    }

    return (
      <Button
        onClick={() => {
          if (this.props.responseRef?.state?.displayType === 'table') {
            // Currently on table - toggle filters
            const currentlyFiltering = this.props.responseRef?.isFilteringTable()
            const toggleFiltersOn = !currentlyFiltering

            if (toggleFiltersOn) {
              // Turning filters on
              this.setState({ isFiltering: true })
              this.props.responseRef?.toggleTableFilter(true)
            } else {
              // Turning filters off - switch back to chart (filters will be applied to chart if they exist)
              const previousDisplayType = this.state.previousDisplayType

              this.setState({ isFiltering: false })
              this.props.responseRef?.toggleTableFilter(false)

              // If we have a previous display type, switch back to it immediately
              // The chart will automatically show filtered data if filters are active
              if (previousDisplayType) {
                this.props.responseRef?.changeDisplayType(previousDisplayType)
                this.setState({ previousDisplayType: null })
              }
            }
          } else {
            // Currently on chart - switch to table and enable filters
            // Store the current display type so we can switch back
            this.setState({
              previousDisplayType: displayType,
              isFiltering: true,
            })
            this.props.responseRef?.changeDisplayType('table', () => {
              this.props.responseRef?.toggleTableFilter(true, true)
            })
          }
        }}
        className={`${this.getMenuItemClass('filter-btn')}
          ${this.state.isFiltering && isTable ? 'react-autoql-toolbar-btn-selected' : ''}`}
        tooltip={tooltip}
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        ariaLabel={tooltip}
        data-test='react-autoql-filter-button'
        size='small'
      >
        <Icon type='filter' showBadge={isFiltered} />
      </Button>
    )
  }

  renderColumnVizBtn = (shouldShowButton) => {
    return (
      <Button
        onClick={this.showHideColumnsModal}
        className={this.getMenuItemClass()}
        tooltip='Show/hide columns'
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        ariaLabel='Show/hide columns'
        data-test='options-toolbar-col-vis'
        size='small'
      >
        <Icon type='eye' showBadge={shouldShowButton.showHiddenColsBadge} />
      </Button>
    )
  }

  renderReportProblemBtn = () => {
    return (
      <Button
        onClick={this.openReportProblemModal}
        className={this.getMenuItemClass()}
        tooltip='Report a problem'
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        ariaLabel='Report a problem'
        size='small'
      >
        <Icon type='warning-triangle' />
      </Button>
    )
  }

  openSummaryModal = (focusPrompt = '') => {
    this.setState({
      isSummaryModalVisible: true,
      summaryFocusPrompt: focusPrompt,
      summaryFocusError: null,
      billingGateState: null,
    })
  }

  closeSummaryModal = () => {
    this.setState({
      isSummaryModalVisible: false,
      summaryFocusPrompt: '',
      summaryFocusError: null,
      billingGateState: null,
    })
  }

  handleSummaryFocusPromptChange = (e) => {
    this.setState({ summaryFocusPrompt: e.target.value, summaryFocusError: null, quoteResult: null, billingGateState: null })
  }

  handleSummaryGetQuote = async () => {
    const queryResponse = this.props.responseRef?.queryResponse
    const filteredRows = this.props.responseRef?.tableData || queryResponse?.data?.data?.rows || []
    const currentColumns = queryResponse?.data?.data?.columns || []
    const queryData = queryResponse?.data?.data

    if (!filteredRows?.length || !currentColumns?.length || !queryData) return

    if (this.props.enableBillingGate && this.props.quotaStatus === 'at_or_over_quota') {
      this.setState({ summaryFocusError: null, quoteResult: null, billingGateState: 'over_quota' })
      return
    }

    this.setState({ isFetchingQuote: true, summaryFocusError: null, quoteResult: null, billingGateState: null })

    const auth = getAuthentication(this.props.authentication, this.props.autoQLConfig)
    if (!auth.apiKey || !auth.domain) {
      this.setState({ isFetchingQuote: false })
      return
    }

    try {
      const isOverRowLimit = filteredRows.length > MAX_DATA_PAGE_SIZE
      const response = await fetchLLMSummaryQuote({
        data: {
          additional_context: {
            text: queryData.text,
            interpretation: queryData.interpretation,
            focus_prompt: this.state.summaryFocusPrompt?.trim() || '',
          },
          rows: isOverRowLimit ? [] : filteredRows,
          columns: isOverRowLimit ? [] : currentColumns,
          ...(isOverRowLimit && { override_row_limit: true }),
        },
        queryID: queryData.query_id,
        apiKey: auth.apiKey,
        token: auth.token,
        domain: auth.domain,
      })

      const envelope = response?.data
      const quoteData = envelope?.data ?? envelope
      const wandable = quoteData?.wandable
      const cost = quoteData?.cost

      if (wandable !== undefined) {
        this.setState({
          quoteResult: {
            wandable: !!wandable,
            cost: wandable ? (cost != null ? Number(cost) : 0) : null,
          },
          summaryFocusError: null,
        })
      } else {
        this.setState({ summaryFocusError: 'Unable to get quote. Please try again.' })
      }
    } catch (error) {
      const gateState = this.props.enableBillingGate ? getMagicWandBillingErrorState(error) : null
      if (gateState) {
        this.setState({ billingGateState: gateState })
      } else {
        const errorMessage =
          error?.response?.data?.data?.message ||
          error?.response?.data?.message ||
          error?.message ||
          'Unable to get quote. Please try again.'
        this.setState({ summaryFocusError: errorMessage })
      }
    } finally {
      this.setState({ isFetchingQuote: false })
    }
  }

  handleSummaryFocusPromptKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      this.openSummaryModal(this.state.summaryFocusPrompt)
    }
  }

  renderSummaryPopoverContent = () => {
    const queryResponse = this.props.responseRef?.queryResponse
    const rows = queryResponse?.data?.data?.rows || []
    const hasNoData = rows.length === 0

    return (
      <div className='options-toolbar-summary-dropdown-content'>
        <span
          className='analyze-beta-badge-popover'
          data-tooltip-content='This feature is in beta'
          data-tooltip-id={`${this.props.tooltipID ?? this.TOOLTIP_ID}-beta-popover`}
        >
          Beta
        </span>
        <FocusPromptPopoverContent
          contentClassName='focus-prompt-popover-content'
          focusPrompt={this.state.summaryFocusPrompt}
          onFocusPromptChange={this.handleSummaryFocusPromptChange}
          onGetQuote={this.handleSummaryGetQuote}
          onAnalyze={() => {
            this.openSummaryModal(this.state.summaryFocusPrompt)
            this.setState({ isSummaryPopoverOpen: false })
          }}
          quoteResult={this.state.quoteResult}
          isFetchingQuote={this.state.isFetchingQuote}
          focusError={this.state.summaryFocusError}
          billingGateState={this.state.billingGateState}
          onIncreaseQuota={this.props.onQuotaExceeded}
          billingExecutionType={this.props.billingExecutionType}
          isAnalyzeDisabled={hasNoData}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              this.openSummaryModal(this.state.summaryFocusPrompt)
              this.setState({ isSummaryPopoverOpen: false })
            } else {
              this.handleSummaryFocusPromptKeyDown(e)
            }
          }}
          // The quote endpoint needs a query id
          showQuoteButton={this.props.showMagicWandQuoteButton && !this.props.summarizeWithoutQueryID}
        />
        <Tooltip tooltipId={`${this.props.tooltipID ?? this.TOOLTIP_ID}-beta-popover`} delayShow={500} />
      </div>
    )
  }

  renderMagicWandBtn = () => {
    const queryResponse = this.props.responseRef?.queryResponse
    const { isDisabled, tooltip: disabledTooltip } = getSummaryButtonDisabledState({
      queryResponse,
      isGenerating: false,
      isChataThinking: false,
    })

    return (
      <Popover
        key={`magic-wand-button-${this.COMPONENT_KEY}`}
        isOpen={this.state.isSummaryPopoverOpen}
        padding={8}
        onClickOutside={() => this.setState({ isSummaryPopoverOpen: false, quoteResult: null })}
        content={this.renderSummaryPopoverContent}
        parentElement={this.props.popoverParentElement}
        boundaryElement={this.props.popoverParentElement}
        positions={this.props.popoverPositions ?? ['top', 'bottom', 'left', 'right']}
        align={this.props.popoverAlign}
        contentClassName='options-toolbar-summary-dropdown-popover'
      >
        <Button
          onClick={() => {
            if (isDisabled) return
            this.setState({ isSummaryPopoverOpen: !this.state.isSummaryPopoverOpen })
          }}
          className={this.getMenuItemClass()}
          tooltip={disabledTooltip || 'Auto Analyze'}
          tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
          ariaLabel='Auto Analyze'
          size='small'
          disabled={isDisabled}
        >
          <Icon type='magic-wand' />
        </Button>
      </Popover>
    )
  }

  renderSummaryModal = () => {
    return (
      <SummaryModal
        authentication={this.props.authentication}
        autoQLConfig={this.props.autoQLConfig}
        isOpen={this.state.isSummaryModalVisible}
        onClose={this.closeSummaryModal}
        responseRef={this.props.responseRef}
        queryResponse={this.props.responseRef?.queryResponse}
        onSuccessAlert={this.props.onSuccessAlert}
        onErrorCallback={this.props.onErrorCallback}
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        initialFocusPrompt={this.state.summaryFocusPrompt}
        enableBillingGate={this.props.enableBillingGate}
        quotaStatus={this.props.quotaStatus}
        billingExecutionType={this.props.billingExecutionType}
        onQuotaExceeded={this.props.onQuotaExceeded}
        summarizeWithoutQueryID={this.props.summarizeWithoutQueryID}
      />
    )
  }

  renderCopyMarkdownBtn = () => {
    return (
      <Button
        onClick={() => {
          if (this.props.onCopyMarkdown) {
            this.props.onCopyMarkdown()
          }
        }}
        className={this.getMenuItemClass()}
        tooltip='Copy analysis'
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        ariaLabel='Copy analysis'
        data-test='options-toolbar-copy-markdown-btn'
        size='small'
      >
        <Icon type='copy' />
      </Button>
    )
  }

  // The custom options given `placement: 'toolbar'`, a button each. `name` is the button's accessible name, and its
  // tooltip unless the option gives a `tooltip` of its own.
  renderCustomToolbarBtns = () => {
    return this.props.customOptions.filter(isToolbarOption).map((option, i) => (
      <Button
        key={`custom-toolbar-option-${i}`}
        onClick={() => this.onCustomOptionClick(option)}
        className={this.getMenuItemClass()}
        tooltip={option.tooltip ?? option.name}
        tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
        ariaLabel={option.name}
        data-test='options-toolbar-custom-btn'
        size='small'
      >
        <Icon type={option.icon} />
      </Button>
    ))
  }

  renderToolbar = (shouldShowButton) => {
    const isMarkdownOnly =
      this.props.isMarkdownMessage &&
      !shouldShowButton.showFilterButton &&
      !shouldShowButton.showHideColumnsButton &&
      !shouldShowButton.showReportProblemButton &&
      !shouldShowButton.showRefreshDataButton

    return (
      <ErrorBoundary>
        <div
          className={`${isMobile ? 'react-autoql-toolbar-mobile' : 'react-autoql-toolbar'} options-toolbar
			${this.state.activeMenu || this.state.isSummaryPopoverOpen ? 'active' : ''}
			${this.props.className || ''}`}
          data-test='autoql-options-toolbar'
        >
          {!isMarkdownOnly && shouldShowButton.showFilterButton && this.renderFilterBtn()}
          {!isMarkdownOnly && shouldShowButton.showHideColumnsButton && this.renderColumnVizBtn(shouldShowButton)}
          {!isMarkdownOnly &&
            this.props.enableMagicWand &&
            shouldShowButton.showMagicWandButton &&
            this.renderMagicWandBtn()}
          {!isMarkdownOnly && shouldShowButton.showReportProblemButton && this.renderReportProblemBtn()}
          {shouldShowButton.showCopyMarkdownButton && this.renderCopyMarkdownBtn()}
          {!isMarkdownOnly && shouldShowButton.showCustomToolbarOptions && this.renderCustomToolbarBtns()}
          {shouldShowButton.showDeleteButton && (
            <Button
              onClick={this.deleteMessage}
              className={this.getMenuItemClass()}
              tooltip={this.props.isMarkdownMessage ? 'Delete analysis' : 'Delete data response'}
              tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
              ariaLabel={this.props.isMarkdownMessage ? 'Delete analysis' : 'Delete data response'}
              data-test='options-toolbar-trash-btn'
              size='small'
            >
              <Icon type='trash' />
            </Button>
          )}
          {!isMarkdownOnly && shouldShowButton.showMoreOptionsButton && (
            <Popover
              key={`more-options-button-${this.COMPONENT_KEY}`}
              isOpen={this.state.activeMenu === 'more-options'}
              padding={8}
              onClickOutside={() => this.setState({ activeMenu: undefined })}
              content={(props) => this.renderMoreOptionsMenu(props, shouldShowButton)}
              parentElement={this.props.popoverParentElement}
              boundaryElement={this.props.popoverParentElement}
              positions={this.props.popoverPositions ?? ['bottom', 'top', 'left', 'right']}
              align={this.props.popoverAlign}
            >
              <Button
                onClick={() => {
                  this.setState({ activeMenu: 'more-options' })
                }}
                className={this.getMenuItemClass('more-options')}
                tooltip='More options'
                tooltipID={this.props.tooltipID ?? this.TOOLTIP_ID}
                ariaLabel='More options'
                data-test='react-autoql-toolbar-more-options-btn'
                size='small'
              >
                <Icon type='more-vertical' />
              </Button>
            </Popover>
          )}
        </div>
      </ErrorBoundary>
    )
  }

  getShouldShowButtonObj = (props) => {
    let shouldShowButton = {}
    try {
      if (props.responseRef?.state?.customResponse) {
        return shouldShowButton
      }

      const displayType = props.responseRef?.state?.displayType
      const columns = props.responseRef?.getColumns()
      const isTable = isTableType(displayType)
      const isChart = isChartType(displayType)
      const response = props.responseRef?.queryResponse
      const isDataResponse = response?.data?.data?.display_type === 'data'
      const allColumnsHidden = areAllColumnsHidden(columns)
      const someColumnsHidden = areSomeColumnsHidden(columns)
      const numRows = response?.data?.data?.rows?.length
      const hasData = numRows > 0
      const isFiltered = this.hasActiveFilters(props.responseRef)
      const hasMoreThanOneRow = (numRows > 1 && !isFiltered) || !!isFiltered
      const autoQLConfig = getAutoQLConfig(props.autoQLConfig)

      // For markdown messages, only show copy and delete buttons
      const isMarkdownOnly = props.isMarkdownMessage && props.onCopyMarkdown

      /**
       * While the rows on screen are a preview, every option that reads them is
       * withdrawn rather than left to hand back ten rows dressed up as the answer.
       *
       * Copy and PNG read the rendered table or chart directly. Sorting and filtering
       * are answered from those same rows (ChataTable disables them at the header), so
       * the filter button has nothing left to open.
       *
       * CSV is the exception, and only for regular tables: it is fetched server-side
       * from the query id and returns the full result, so it stays - it is the one way
       * to get the whole answer without restoring it. A pivot table's CSV is built from
       * the rows in the browser, so that one goes with the rest.
       *
       * Custom options and Create a Data Alert are withdrawn for the same reason even
       * though neither draws anything: a custom option is handed a deep clone of
       * `queryResponse`, which while truncated carries the preview rows and nothing to
       * say so - whatever the consumer does with it (saving a dashboard tile, most
       * often) would persist ten rows as the answer. A data alert is built off the same
       * response and then goes on running unattended, so seeding it from a preview is
       * worse still.
       *
       * An answer made in the browser from several data sources' answers (a combined
       * dashboard tile's, isCombinedResponse) has no query on the server at all. Its CSV
       * is built from the rows in the browser, like a pivot table's, and what needs one
       * query id (report a problem, a data alert, the summary) is left off.
       */
      const isDataTruncated = !!props.isDataTruncated
      const isCombined = isCombinedResponse(response)
      const isClientSideCSV = displayType === 'pivot_table' || isCombined
      const customOptions = props.customOptions ?? []
      const canShowCustomOptions = !isDataTruncated && !this.isDrilldownResponse(props)

      shouldShowButton = {
        showFilterButton:
          !isMarkdownOnly &&
          !isDataTruncated &&
          this.props.enableFilterBtn &&
          (displayType === 'table' || isChartType(displayType)) &&
          !allColumnsHidden &&
          hasMoreThanOneRow,
        showCopyButton:
          !isMarkdownOnly &&
          !isDataTruncated &&
          isDataResponse &&
          this.props.enableCopyBtn &&
          isTable &&
          !allColumnsHidden,
        showCopyMarkdownButton: isMarkdownOnly,
        showSaveAsPNGButton: !isMarkdownOnly && !isDataTruncated && isChart,
        showHideColumnsButton:
          !isMarkdownOnly &&
          autoQLConfig.enableColumnVisibilityManager &&
          hasData &&
          (displayType === 'table' || displayType === 'single-value' || (displayType === 'text' && allColumnsHidden)),
        showHiddenColsBadge: !isMarkdownOnly && someColumnsHidden,
        showSQLButton: !isMarkdownOnly && isDataResponse && autoQLConfig.translation === 'include',
        showSaveAsCSVButton:
          !isMarkdownOnly &&
          !(isDataTruncated && isClientSideCSV) &&
          isDataResponse &&
          isTable &&
          hasMoreThanOneRow &&
          autoQLConfig.enableCSVDownload,
        showDeleteButton: props.enableDeleteBtn,
        showReportProblemButton:
          !isMarkdownOnly &&
          !props.hideReportProblem &&
          !isCombined &&
          autoQLConfig.enableReportProblem &&
          !!response?.data?.data?.query_id,
        showCreateNotificationIcon:
          !isMarkdownOnly &&
          !isDataTruncated &&
          !isCombined &&
          (isMobile ? false : isDataResponse && autoQLConfig.enableNotifications && !this.isDrilldownResponse(props)),
        // The menu's custom options. The toolbar's follow the same rule and, like the menu behind More options, never
        // show on a markdown-only message.
        showCustomOptions: canShowCustomOptions && customOptions.some((option) => !isToolbarOption(option)),
        showCustomToolbarOptions: !isMarkdownOnly && canShowCustomOptions && customOptions.some(isToolbarOption),
        showRefreshDataButton:
          (!isMarkdownOnly && isDataResponse && !!props.onRefreshClick) ||
          (!!props.onRefreshClick && !!props.showRefreshInEdit),
        showMagicWandButton:
          !isCombined &&
          shouldShowSummaryButton({
            enableMagicWand: props.enableMagicWand,
            queryResponse: response,
            isMarkdownOnly,
          }),
      }

      // Hide reset button when there's no query text or display type is single-value.
      try {
        const queryText = props.responseRef?.queryResponse?.data?.data?.text || ''
        const currentDisplayType = props.responseRef?.state?.displayType
        if (!queryText || String(queryText).trim().length === 0 || currentDisplayType === 'single-value') {
          shouldShowButton.showRefreshDataButton = false
        }
      } catch (e) {
        // swallow and leave existing value
      }

      // Don't show more options button if it's a markdown-only message
      const willShowRefreshInMenu =
        !!props.showResetQueryOption && (shouldShowButton.showRefreshDataButton || !!props.showRefreshInEdit)
      const willShowResetQuery = !!props.showResetQueryOption && !!props.isEditing

      shouldShowButton.showMoreOptionsButton =
        !isMarkdownOnly &&
        (shouldShowButton.showCopyButton ||
          shouldShowButton.showSQLButton ||
          shouldShowButton.showCreateNotificationIcon ||
          shouldShowButton.showSaveAsCSVButton ||
          shouldShowButton.showSaveAsPNGButton ||
          willShowRefreshInMenu ||
          willShowResetQuery ||
          shouldShowButton.showCustomOptions)
    } catch (error) {
      console.error(error)
    }

    return shouldShowButton
  }

  render = () => {
    const shouldShowButton = this.getShouldShowButtonObj(this.props)

    // If there is nothing to put in the toolbar, don't render it
    if (!Object.values(shouldShowButton).find((showButton) => showButton === true)) {
      return null
    }

    return (
      <ErrorBoundary>
        {this.renderToolbar(shouldShowButton)}
        {shouldShowButton.showHideColumnsButton && this.renderHideColumnsModal()}
        {shouldShowButton.showReportProblemButton && this.renderReportProblemModal()}
        {shouldShowButton.showCreateNotificationIcon && this.renderDataAlertModal()}
        {shouldShowButton.showSQLButton && this.renderSQLModal()}
        {this.props.enableMagicWand && shouldShowButton.showMagicWandButton && this.renderSummaryModal()}
        {this.props.isEditing && this.props.showResetQueryOption && this.renderResetQueryConfirmModal()}
        {!this.props.tooltipID && <Tooltip tooltipId={this.TOOLTIP_ID} delayShow={800} />}
      </ErrorBoundary>
    )
  }
}

export default React.forwardRef(({ ...props }, ref) => {
  const { quotaStatus, billingExecutionType } = useMagicWandBillingGate({
    authentication: props.authentication,
    enabled: !!props.enableBillingGate,
  })

  return (
    <OptionsToolbar
      {...props}
      quotaStatus={quotaStatus}
      billingExecutionType={billingExecutionType}
      ref={ref}
    />
  )
})
