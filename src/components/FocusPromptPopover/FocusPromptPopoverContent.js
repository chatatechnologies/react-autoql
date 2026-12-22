import React, { useEffect, useRef } from 'react'
import PropTypes from 'prop-types'
import { Button } from '../Button'
import { Input } from '../Input'
import { MagicWandBillingGateNotice } from '../MagicWandBillingGate'
import { DEFAULT_ANALYZE_QUESTION } from '../../utils/autoAnalyze'

const DEFAULT_NOT_WANDABLE_MESSAGE =
  "This result can't be analyzed with AI for this dataset. Try a different query or analysis objective."

/** Quote API may return many fractional digits (e.g. 0.0583518); always show USD with exactly 2 decimals. */
function formatQuoteCostUsd(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) {
    return '0.00'
  }
  return n.toFixed(2)
}

export default function FocusPromptPopoverContent({
  focusPrompt,
  onFocusPromptChange,
  onGetQuote,
  onAnalyze,
  quoteResult,
  isFetchingQuote,
  focusError,
  billingGateState,
  onIncreaseQuota,
  billingExecutionType,
  isAnalyzeDisabled,
  isAnalyzeLoading,
  onKeyDown,
  inputDisabled,
  contentClassName,
  notWandableMessage,
  showQuoteButton,
}) {
  const containerRef = useRef(null)
  const hasSelectedRef = useRef(false)

  // The objective can be a detailed question, several paragraphs long. The box grows with
  // it up to its CSS max-height, then scrolls.
  useEffect(() => {
    const textarea = containerRef.current?.querySelector('textarea')
    if (!textarea) {
      return
    }
    textarea.style.height = 'auto'
    if (textarea.scrollHeight) {
      textarea.style.height = `${textarea.scrollHeight + (textarea.offsetHeight - textarea.clientHeight)}px`
    }
  }, [focusPrompt])

  // The analysis objective is the question the analysis is asked. It opens filled with
  // the default one (what's sent when it's left empty), focused and selected, so typing
  // replaces it.
  useEffect(() => {
    if (hasSelectedRef.current) {
      return
    }

    if (!focusPrompt) {
      onFocusPromptChange({ target: { value: DEFAULT_ANALYZE_QUESTION } })
      return
    }

    hasSelectedRef.current = true
    // After the popover has placed itself, so focusing doesn't scroll anything.
    const timeout = setTimeout(() => {
      const input = containerRef.current?.querySelector('textarea')
      if (input && !input.disabled) {
        input.focus({ preventScroll: true })
        input.select()
      }
    }, 0)
    return () => clearTimeout(timeout)
  }, [focusPrompt])

  return (
    <div ref={containerRef} className={contentClassName || 'focus-prompt-popover-content'}>
      <div className='focus-prompt-popover-header'>
        <label className='focus-prompt-popover-label'>Analysis objective</label>
        <div className='focus-prompt-popover-description'>
          Tell Auto Analyze what kind of analysis you want. Shift+Enter adds a new line.
        </div>
      </div>
      <div className='focus-prompt-popover-input-wrapper'>
        <Input
          area
          rows={1}
          value={focusPrompt}
          onChange={onFocusPromptChange}
          onKeyDown={onKeyDown}
          placeholder={DEFAULT_ANALYZE_QUESTION}
          disabled={inputDisabled}
          style={{ width: '100%' }}
          inputStyle={{ width: '100%' }}
          data-test='analysis-objective-input'
        />
      </div>
      {quoteResult &&
        (quoteResult.wandable ? (
          <div className='focus-prompt-popover-estimated-cost'>
            <div className='focus-prompt-popover-estimated-cost-left'>
              <span className='focus-prompt-popover-estimated-cost-label'>Estimated cost</span>
            </div>
            <div className='focus-prompt-popover-estimated-cost-price'>${formatQuoteCostUsd(quoteResult.cost)}</div>
          </div>
        ) : (
          <div className='focus-prompt-popover-not-wandable' role='status'>
            {notWandableMessage}
          </div>
        ))}
      {billingGateState ? (
        <MagicWandBillingGateNotice
          state={billingGateState}
          onIncreaseQuota={onIncreaseQuota}
          billingExecutionType={billingExecutionType}
        />
      ) : (
        focusError && <div className='focus-prompt-popover-error'>{focusError}</div>
      )}
      <div className='focus-prompt-popover-actions'>
        {showQuoteButton && (
          <Button
            type='default'
            size='medium'
            icon='sparkles'
            onClick={onGetQuote}
            loading={isFetchingQuote}
            border={true}
          >
            Get quote
          </Button>
        )}
        <Button
          type='primary'
          size='medium'
          icon='magic-wand'
          onClick={onAnalyze}
          disabled={isAnalyzeDisabled || (quoteResult && !quoteResult.wandable)}
          loading={isAnalyzeLoading}
        >
          Auto Analyze
        </Button>
      </div>
    </div>
  )
}

FocusPromptPopoverContent.propTypes = {
  focusPrompt: PropTypes.string,
  onFocusPromptChange: PropTypes.func.isRequired,
  onGetQuote: PropTypes.func.isRequired,
  onAnalyze: PropTypes.func.isRequired,
  quoteResult: PropTypes.shape({
    wandable: PropTypes.bool,
    cost: PropTypes.number,
  }),
  isFetchingQuote: PropTypes.bool,
  focusError: PropTypes.string,
  billingGateState: PropTypes.oneOf(['over_quota', 'unavailable']),
  onIncreaseQuota: PropTypes.func,
  billingExecutionType: PropTypes.oneOf(['STRIPE', 'EXPORT']),
  isAnalyzeDisabled: PropTypes.bool,
  isAnalyzeLoading: PropTypes.bool,
  onKeyDown: PropTypes.func,
  inputDisabled: PropTypes.bool,
  contentClassName: PropTypes.string,
  notWandableMessage: PropTypes.string,
  showQuoteButton: PropTypes.bool,
}

FocusPromptPopoverContent.defaultProps = {
  focusPrompt: '',
  quoteResult: null,
  isFetchingQuote: false,
  focusError: null,
  billingGateState: undefined,
  onIncreaseQuota: undefined,
  billingExecutionType: undefined,
  isAnalyzeDisabled: false,
  isAnalyzeLoading: false,
  onKeyDown: undefined,
  inputDisabled: false,
  contentClassName: '',
  notWandableMessage: DEFAULT_NOT_WANDABLE_MESSAGE,
  showQuoteButton: true,
}
