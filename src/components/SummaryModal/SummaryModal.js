import React from 'react'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import { getAuthentication, authenticationDefault, autoQLConfigDefault, dataFormattingDefault } from 'autoql-fe-utils'

import { Modal } from '../Modal'
import { LoadingDots } from '../LoadingDots'
import { Button } from '../Button'
import { Icon } from '../Icon'
import { Input } from '../Input'
import SummaryFooter from '../ChatMessage/SummaryFooter'
import SummaryContent from '../SummaryContent/SummaryContent'
import { CustomScrollbars } from '../CustomScrollbars'
import { ErrorBoundary } from '../../containers/ErrorHOC'
import { MagicWandBillingGateNotice } from '../MagicWandBillingGate'
import { getMagicWandBillingErrorState } from '../../hooks/billing'
import { runAutoAnalyze, getAnalysisObjectiveUsed, getAnalysisMarkdown } from '../../utils/autoAnalyze'

import { authenticationType, autoQLConfigType, dataFormattingType } from '../../props/types'

import './SummaryModal.scss'

export default class SummaryModal extends React.Component {
  constructor(props) {
    super(props)

    this.COMPONENT_KEY = uuid()
    this.markdownContentRef = React.createRef()

    this.state = {
      summary: null,
      // The analysis's text and tables, as the agent sent them (what's shown)
      summaryItems: null,
      isGenerating: false,
      focusPromptUsed: '',
      focusError: null,
      billingGateState: null,
      queryId: null,
      // The latest status line the agent streamed while this analysis runs.
      statusText: null,
    }
  }

  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    isOpen: PropTypes.bool,
    onClose: PropTypes.func,
    responseRef: PropTypes.object, // QueryOutput ref
    queryResponse: PropTypes.object, // Query response data
    onSuccessAlert: PropTypes.func,
    onErrorCallback: PropTypes.func,
    tooltipID: PropTypes.string,
    initialFocusPrompt: PropTypes.string, // Focus prompt passed from popover
    enableBillingGate: PropTypes.bool,
    quotaStatus: PropTypes.string,
    billingExecutionType: PropTypes.oneOf(['STRIPE', 'EXPORT']),
    onQuotaExceeded: PropTypes.func,
    // The rows come from somewhere other than a live query (e.g. a data alert notification), so the summary is
    // requested for the dataset itself rather than for a query id
    summarizeWithoutQueryID: PropTypes.bool,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    isOpen: false,
    onClose: () => {},
    responseRef: null,
    queryResponse: null,
    onSuccessAlert: () => {},
    onErrorCallback: () => {},
    tooltipID: undefined,
    initialFocusPrompt: '',
    enableBillingGate: false,
    quotaStatus: undefined,
    billingExecutionType: undefined,
    onQuotaExceeded: undefined,
    summarizeWithoutQueryID: false,
  }

  componentDidMount = () => {
    this._isMounted = true
  }

  componentDidUpdate = (prevProps) => {
    // Reset state when modal opens and auto-generate summary
    if (this.props.isOpen && !prevProps.isOpen) {
      const focusPrompt = this.props.initialFocusPrompt || ''
      this.setState({
        summary: null,
        summaryItems: null,
        isGenerating: false,
        focusPromptUsed: focusPrompt,
        focusError: null,
        billingGateState: null,
        statusText: null,
        queryId: this.props.summarizeWithoutQueryID ? null : this.props.queryResponse?.data?.data?.query_id || null,
      })

      // Auto-generate summary when modal opens (with or without focus prompt)
      // Small delay to ensure state is set
      clearTimeout(this.generateSummaryTimeout)
      this.generateSummaryTimeout = setTimeout(() => {
        this.handleGenerateSummary(focusPrompt)
      }, 100)
    } else if (!this.props.isOpen && prevProps.isOpen) {
      // Closed: an analysis that hasn't been sent yet isn't, and one under way is stopped
      // and its answer ignored, so it can't land in the modal the next time it opens.
      this.cancelAnalysis()
      this.setState({ isGenerating: false, statusText: null })
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
    this.cancelAnalysis()
  }

  cancelAnalysis = () => {
    clearTimeout(this.generateSummaryTimeout)
    this.analyzeRunId = (this.analyzeRunId || 0) + 1
    this.analyzeController?.abort()
    this.analyzeController = null
  }

  safeSetState = (state) => {
    if (this._isMounted) {
      this.setState(state)
    }
  }

  handleGenerateSummary = async (focusPrompt = '') => {
    const queryResponse = this.props.queryResponse || this.props.responseRef?.queryResponse
    if (!queryResponse?.data?.data?.rows || !queryResponse?.data?.data?.columns) {
      return
    }

    const auth = getAuthentication(this.props.authentication, this.props.autoQLConfig)
    if (!auth.apiKey || !auth.domain) {
      this.props.onErrorCallback?.('Missing authentication credentials for summary generation')
      return
    }

    // Use provided focus prompt or fall back to prop
    const promptToUse = focusPrompt || this.props.initialFocusPrompt || ''

    if (this.props.enableBillingGate && this.props.quotaStatus === 'at_or_over_quota') {
      this.setState({ focusError: null, billingGateState: 'over_quota', focusPromptUsed: promptToUse })
      return
    }

    this.setState({
      isGenerating: true,
      focusError: null,
      billingGateState: null,
      focusPromptUsed: promptToUse,
      statusText: null,
    })

    // Only the latest run's status lines and answer are shown: an earlier one (e.g. from
    // before the modal was closed and reopened) is stopped and anything it sends dropped.
    this.analyzeController?.abort()
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    this.analyzeController = controller
    const runId = (this.analyzeRunId = (this.analyzeRunId || 0) + 1)
    const isCurrentRun = () => runId === this.analyzeRunId
    const onStatus = (status) => {
      const text = typeof status?.text === 'string' ? status.text.trim() : ''
      if (isCurrentRun() && text) {
        this.safeSetState({ statusText: text })
      }
    }

    try {
      // Get filtered data from QueryOutput's tableData (already filtered)
      const filteredRows = this.props.responseRef?.tableData || queryResponse.data.data.rows

      const { items } = await runAutoAnalyze({
        focusPrompt: promptToUse,
        rows: filteredRows,
        columns: queryResponse.data.data.columns,
        text: queryResponse.data.data.text,
        interpretation: queryResponse.data.data.interpretation,
        // Rows from somewhere other than a live query (e.g. a data alert notification) have no query of their own
        queryId: this.props.summarizeWithoutQueryID ? undefined : queryResponse.data.data.query_id,
        authentication: this.props.authentication,
        signal: controller?.signal,
        onStatus,
      })

      if (!isCurrentRun()) {
        return
      }

      if (items.length) {
        this.safeSetState({
          summary: getAnalysisMarkdown(items),
          summaryItems: items,
          focusPromptUsed: getAnalysisObjectiveUsed(promptToUse) || '',
          queryId: this.props.summarizeWithoutQueryID ? null : queryResponse.data.data.query_id,
        })
      } else {
        // The agent wrote no text
        const displayMessage = 'Failed to generate summary. Please try again.'
        this.safeSetState({ focusError: displayMessage })
        this.props.onErrorCallback?.(displayMessage)
      }
    } catch (error) {
      if (!isCurrentRun() || error?.isCancelled) {
        return
      }

      const gateState = this.props.enableBillingGate ? getMagicWandBillingErrorState(error) : null
      if (gateState) {
        this.safeSetState({ billingGateState: gateState })
      } else {
        const errorMessage =
          error?.response?.data?.data?.message ||
          error?.response?.data?.message ||
          error?.message ||
          'Failed to generate summary. Please try again.'

        this.safeSetState({ focusError: errorMessage })
        this.props.onErrorCallback?.(errorMessage)
      }
    } finally {
      // A newer run owns the loading state now.
      if (isCurrentRun()) {
        this.analyzeController = null
        this.safeSetState({ isGenerating: false, statusText: null })
      }
    }
  }

  copyMarkdownAsPlainText = async () => {
    if (!this.state.summary || !this.markdownContentRef.current) {
      return
    }

    try {
      const text = this.markdownContentRef.current.innerText

      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
        this.props.onSuccessAlert?.('Successfully copied Analysis to clipboard!')
      } else {
        const textarea = document.createElement('textarea')
        textarea.value = text
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
        this.props.onSuccessAlert?.('Successfully copied Analysis to clipboard!')
      }
    } catch (error) {
      console.error('Failed to copy markdown:', error)
      this.props.onErrorCallback?.(error)
    }
  }

  renderContent = () => {
    const queryResponse = this.props.queryResponse || this.props.responseRef?.queryResponse
    const rows = queryResponse?.data?.data?.rows || []
    const rowCount = rows.length
    const hasNoData = rowCount === 0

    if (this.state.isGenerating) {
      return (
        <div className='summary-modal-loading'>
          <LoadingDots />
          {/* The agent's status lines ("Fetching data…") as they come, as the data agent shows them.
              Keyed so each new line fades in. */}
          <p
            key={this.state.statusText || 'default'}
            className='summary-modal-loading-text'
            aria-live='polite'
            data-test='summary-modal-loading-text'
          >
            {this.state.statusText || 'Analyzing data...'}
          </p>
        </div>
      )
    }

    if (this.state.summary) {
      // Get the focus prompt that was used (stored before clearing)
      const focusPromptUsed = getAnalysisObjectiveUsed(this.state.focusPromptUsed) || ''

      return (
        <CustomScrollbars className='summary-modal-scroll-container' suppressScrollX>
          <div className='summary-modal-content'>
            <div className='summary-modal-actions'>
              <Button
                onClick={this.copyMarkdownAsPlainText}
                className='summary-modal-copy-btn'
                tooltip='Copy analysis'
                tooltipID={this.props.tooltipID}
                data-test='summary-modal-copy-markdown-btn'
                size='small'
              >
                <Icon type='copy' />
              </Button>
            </div>
            <div ref={this.markdownContentRef}>
              <SummaryContent
                content={this.state.summary}
                items={this.state.summaryItems}
                dataFormatting={this.props.dataFormatting}
                focusPromptUsed={focusPromptUsed}
                className='summary-modal-summary-content'
                titleClassName='summary-modal-title'
                markdownClassName='summary-modal-markdown'
              />
            </div>
            {/* Feedback is reported against the query id, so there is nothing to attach it to without one */}
            {!this.props.summarizeWithoutQueryID && (
              <div className='summary-modal-feedback-footer'>
                <SummaryFooter
                  messageId={`summary-modal-${this.COMPONENT_KEY}`}
                  queryId={this.state.queryId}
                  authentication={this.props.authentication}
                  onSuccessAlert={this.props.onSuccessAlert}
                  onErrorCallback={this.props.onErrorCallback}
                  tooltipID={this.props.tooltipID}
                />
              </div>
            )}
          </div>
        </CustomScrollbars>
      )
    }

    // Show the proactive/reactive billing gate notice in place of the generic error
    if (this.state.billingGateState) {
      return (
        <div className='summary-modal-empty'>
          <Icon type='magic-wand' size='large' />
          <h3>Auto Analyze</h3>
          <MagicWandBillingGateNotice
            state={this.state.billingGateState}
            onIncreaseQuota={this.props.onQuotaExceeded}
            billingExecutionType={this.props.billingExecutionType}
          />
        </div>
      )
    }

    // Show error if generation failed
    if (this.state.focusError) {
      return (
        <div className='summary-modal-empty'>
          <Icon type='magic-wand' size='large' />
          <h3>Auto Analyze</h3>
          <p className='summary-modal-error'>{this.state.focusError}</p>
        </div>
      )
    }

    return (
      <div className='summary-modal-empty'>
        <Icon type='magic-wand' size='large' />
        <h3>Auto Analyze</h3>
        <p>Generating an AI-powered summary of your data...</p>
        {hasNoData && <p className='summary-modal-error'>No data available to generate a summary.</p>}
      </div>
    )
  }

  renderFooter = () => {
    // No footer - errors are shown in the modal body
    return null
  }

  render = () => {
    const queryResponse = this.props.queryResponse || this.props.responseRef?.queryResponse
    const title = queryResponse?.data?.data?.text || 'Analyze'
    const footer = this.renderFooter()

    return (
      <ErrorBoundary>
        <Modal
          className='summary-modal'
          contentClassName='summary-modal-content-wrapper'
          title={title}
          isVisible={this.props.isOpen}
          width='90vw'
          height='90vh'
          showFooter={!!footer}
          footer={footer}
          enableBodyScroll={false}
          shouldRender={this.props.isOpen}
          onClose={this.props.onClose}
        >
          {this.renderContent()}
        </Modal>
      </ErrorBoundary>
    )
  }
}
