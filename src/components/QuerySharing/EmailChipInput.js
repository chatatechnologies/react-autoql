import React, { useRef, useState } from 'react'
import PropTypes from 'prop-types'

import { Chip } from '../Chip'

// Loose on purpose: the server decides who is a user. This only catches typos like a missing @ or domain.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const isValidEmail = (email) => EMAIL_REGEX.test(email)

// Splits pasted or typed text on commas, semicolons and whitespace.
export const splitEmails = (text) =>
  (text || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)

// Adds emails to the list, dropping any already in it (case-insensitive).
export const addEmails = (current, incoming) => {
  const seen = new Set(current.map((e) => e.toLowerCase()))
  const next = [...current]
  incoming.forEach((email) => {
    const key = email.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      next.push(email)
    }
  })
  return next
}

const COMMIT_KEYS = ['Enter', ',', ';', ' ', 'Tab']

export default function EmailChipInput({
  value,
  onChange,
  text: controlledText,
  onTextChange,
  errors,
  placeholder,
  disabled,
  tooltipID,
  autoFocus,
}) {
  // What's typed but not yet a chip. Controlled when the parent passes `text`, so it can count it as a recipient.
  const [ownText, setOwnText] = useState('')
  const text = controlledText ?? ownText
  const setText = (next) => {
    setOwnText(next)
    onTextChange?.(next)
  }
  const inputRef = useRef()

  const commit = (raw) => {
    const emails = splitEmails(raw)
    if (emails.length) {
      onChange(addEmails(value, emails))
    }
    setText('')
  }

  const onKeyDown = (e) => {
    if (COMMIT_KEYS.includes(e.key)) {
      // Tab with nothing typed moves focus as usual.
      if (e.key === 'Tab' && !text.trim()) {
        return
      }
      e.preventDefault()
      commit(text)
    } else if (e.key === 'Backspace' && !text && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const onPaste = (e) => {
    const pasted = e.clipboardData?.getData('text')
    if (pasted && splitEmails(pasted).length > 1) {
      e.preventDefault()
      commit(`${text} ${pasted}`)
    }
  }

  const removeEmail = (email) => onChange(value.filter((e) => e !== email))

  return (
    <div
      className={`react-autoql-email-chip-input ${disabled ? 'disabled' : ''}`}
      data-test='react-autoql-email-chip-input'
      onClick={() => inputRef.current?.focus()}
    >
      {value.map((email) => {
        const error = errors?.[email] || (!isValidEmail(email) ? 'Not a valid email address' : undefined)
        return (
          <Chip
            key={email}
            className={`react-autoql-email-chip ${error ? 'react-autoql-email-chip-error' : ''}`}
            onDelete={disabled ? undefined : () => removeEmail(email)}
            tooltip={error}
            tooltipID={error ? tooltipID : undefined}
          >
            {email}
          </Chip>
        )
      })}
      <input
        ref={inputRef}
        type='email'
        className='react-autoql-email-chip-input-field'
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={value.length ? '' : placeholder}
        aria-label='Recipient emails'
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => commit(text)}
      />
    </div>
  )
}

EmailChipInput.propTypes = {
  value: PropTypes.arrayOf(PropTypes.string),
  onChange: PropTypes.func,
  // Typed text not yet turned into a chip, if the parent wants to control it
  text: PropTypes.string,
  onTextChange: PropTypes.func,
  // Server-side errors keyed by email
  errors: PropTypes.objectOf(PropTypes.string),
  placeholder: PropTypes.string,
  disabled: PropTypes.bool,
  tooltipID: PropTypes.string,
  autoFocus: PropTypes.bool,
}

EmailChipInput.defaultProps = {
  value: [],
  onChange: () => {},
  text: undefined,
  onTextChange: undefined,
  errors: {},
  placeholder: 'Enter email addresses',
  disabled: false,
  tooltipID: undefined,
  autoFocus: false,
}

// The modal reads this to decide whether Share is enabled.
export const hasInvalidEmails = (emails, errors = {}) => emails.some((e) => !isValidEmail(e) || !!errors[e])
