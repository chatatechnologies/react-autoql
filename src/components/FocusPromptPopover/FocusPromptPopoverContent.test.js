import React, { useState } from 'react'
import PropTypes from 'prop-types'
import { act, fireEvent, render, screen } from '@testing-library/react'

import FocusPromptPopoverContent from './FocusPromptPopoverContent'
import { DEFAULT_ANALYZE_QUESTION } from '../../utils/autoAnalyze'

jest.mock('react-tooltip', () => ({ Tooltip: () => null, __esModule: true }))

// The popover's parents keep the objective in their own state, as ChatMessage and OptionsToolbar do.
const Parent = ({ initial = '', inputDisabled = false, onChange = () => {} }) => {
  const [objective, setObjective] = useState(initial)
  return (
    <FocusPromptPopoverContent
      focusPrompt={objective}
      onFocusPromptChange={(e) => {
        onChange(e.target.value)
        setObjective(e.target.value)
      }}
      onGetQuote={() => {}}
      onAnalyze={() => {}}
      inputDisabled={inputDisabled}
    />
  )
}

Parent.propTypes = { initial: PropTypes.string, inputDisabled: PropTypes.bool, onChange: PropTypes.func }

const getInput = () => screen.getByTestId('analysis-objective-input')

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

describe('analysis objective', () => {
  test('is labelled as the analysis objective', () => {
    render(<Parent />)
    expect(screen.getByText('Analysis objective')).toBeTruthy()
    expect(screen.queryByText(/focus on a specific topic/i)).toBeNull()
  })

  test('opens filled with the default question, focused and selected so typing replaces it', () => {
    const onChange = jest.fn()
    render(<Parent onChange={onChange} />)
    act(() => jest.runAllTimers())

    const input = getInput()
    expect(onChange).toHaveBeenCalledWith(DEFAULT_ANALYZE_QUESTION)
    expect(input.value).toBe(DEFAULT_ANALYZE_QUESTION)
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(DEFAULT_ANALYZE_QUESTION.length)
  })

  test('keeps an objective already typed, and selects it', () => {
    const onChange = jest.fn()
    render(<Parent initial='Find anomalies by region' onChange={onChange} />)
    act(() => jest.runAllTimers())

    const input = getInput()
    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('Find anomalies by region')
    expect(document.activeElement).toBe(input)
    expect(input.selectionEnd - input.selectionStart).toBe('Find anomalies by region'.length)
  })

  test('stays empty once cleared, rather than filling the default back in', () => {
    render(<Parent />)
    act(() => jest.runAllTimers())

    fireEvent.change(getInput(), { target: { value: '' } })
    act(() => jest.runAllTimers())

    expect(getInput().value).toBe('')
  })

  test('takes a detailed objective of several paragraphs, with no length limit', () => {
    render(<Parent />)
    act(() => jest.runAllTimers())

    const detailed = `${'Compare each region against last quarter. '.repeat(40)}\n\nThen flag any account whose growth is unusual.`
    fireEvent.change(getInput(), { target: { value: detailed } })

    expect(getInput().tagName).toBe('TEXTAREA')
    expect(getInput().value).toBe(detailed)
    expect(getInput().getAttribute('maxlength')).toBeNull()
  })

  test("doesn't take the focus while the input is disabled", () => {
    render(<Parent inputDisabled />)
    act(() => jest.runAllTimers())

    expect(document.activeElement).not.toBe(getInput())
  })
})
