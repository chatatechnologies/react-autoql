import React, { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { isMobile } from 'react-device-detect'
import { authenticationDefault } from 'autoql-fe-utils'

import { Icon } from '../Icon'
import { Popover } from '../Popover'
import { LoadingDots } from '../LoadingDots'
import { formatShareTime, getSharerName, isOwnShare } from './shareFormat'
import { describeSavedQuerySettings } from './savedQueryRun'
import * as sharingApi from './sharingApi'
import { QUERY_SAVED_EVENT } from './savedQueriesSignal'
import { authenticationType } from '../../props/types'

import './SavedQueriesMenu.scss'

const sortNewestFirst = (shares) =>
  [...shares].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())

// "+ Provider wallet · Sales ↓"
const getSettingsSummary = (share) =>
  describeSavedQuerySettings(share?.query)
    .map((setting) => setting.label)
    .join(' · ')

const TABS = [
  { key: 'mine', label: 'Mine' },
  { key: 'shared', label: 'Shared with me' },
]

// A row of the menu: a share, and the shares it stands for. The same question shared again by the same person is
// one row, the newest, so removing it leaves them all.
const toRows = (shares, tab) => {
  const rows = []
  const rowsByKey = {}
  sortNewestFirst(shares).forEach((share) => {
    if (isOwnShare(share) !== (tab === 'mine')) {
      return
    }
    const key =
      tab === 'shared'
        ? `${getSharerName(share).toLowerCase()}|${String(share.query?.query ?? '')
            .trim()
            .toLowerCase()}`
        : share.id
    if (rowsByKey[key]) {
      rowsByKey[key].ids.push(share.id)
      return
    }
    const row = { share, ids: [share.id], summary: getSettingsSummary(share), sharer: getSharerName(share) }
    rowsByKey[key] = row
    rows.push(row)
  })
  return rows
}

// The menu's list, in two tabs: the viewer's own saved queries, and ones shared with them, newest first. It mounts
// each time the menu opens, so the list is loaded fresh each time. No search yet: it will come from the API.
export function SavedQueriesMenuContent({
  authentication,
  listShares,
  deleteShare,
  onSelect,
  onClose,
  onErrorCallback,
  tooltipID,
  isRunDisabled,
  showCloseButton,
}) {
  const [shares, setShares] = useState(undefined)
  const [loadError, setLoadError] = useState(undefined)
  const [tab, setTab] = useState('mine')
  // The row whose remove was clicked once, waiting for the second click
  const [confirmingId, setConfirmingId] = useState(undefined)
  const [removingId, setRemovingId] = useState(undefined)
  const isMountedRef = useRef(true)
  const menuRef = useRef()

  const load = () => {
    setLoadError(undefined)
    setShares(undefined)
    Promise.resolve()
      .then(() => listShares(authentication))
      .then((result) => {
        if (!isMountedRef.current) return
        setShares(result || [])
      })
      .catch((error) => {
        if (!isMountedRef.current) return
        setLoadError(error)
        onErrorCallback?.(error)
      })
  }

  useEffect(() => {
    load()
    // So Escape closes it straight away
    menuRef.current?.focus?.()
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const rowsByTab = useMemo(
    () => ({ mine: toRows(shares || [], 'mine'), shared: toRows(shares || [], 'shared') }),
    [shares],
  )
  const rows = rowsByTab[tab]

  const onRemoveClick = (row) => {
    const { id } = row.share
    if (confirmingId !== id) {
      setConfirmingId(id)
      return
    }

    setConfirmingId(undefined)
    setRemovingId(id)
    Promise.all(row.ids.map((shareId) => Promise.resolve().then(() => deleteShare(shareId, authentication))))
      .then(() => {
        if (!isMountedRef.current) return
        setShares((current) => current?.filter((s) => !row.ids.includes(s.id)))
      })
      .catch((error) => onErrorCallback?.(error))
      .finally(() => isMountedRef.current && setRemovingId(undefined))
  }

  const renderMessage = (content) => (
    <div className='react-autoql-saved-queries-menu-message' data-test='react-autoql-saved-queries-menu-message'>
      {content}
    </div>
  )

  const renderList = () => {
    if (loadError) {
      return renderMessage(
        <>
          <span>Couldn’t load your saved queries.</span>
          <button className='react-autoql-saved-queries-menu-retry' onClick={load}>
            Try again
          </button>
        </>,
      )
    }

    if (!shares) {
      return renderMessage(<LoadingDots />)
    }

    if (!rows.length) {
      return renderMessage(
        tab === 'mine'
          ? 'No saved queries yet. Use the bookmark on an answer to save it.'
          : 'Nothing has been shared with you yet.',
      )
    }

    return (
      <ul className='react-autoql-saved-queries-menu-list' role='tabpanel'>
        {rows.map((row) => {
          const { share, summary, sharer } = row
          const isConfirming = confirmingId === share.id
          return (
            <li
              key={share.id}
              className={`react-autoql-saved-queries-menu-item${removingId === share.id ? ' removing' : ''}`}
              data-test='react-autoql-saved-queries-menu-item'
            >
              <button
                className={`react-autoql-saved-queries-menu-run${isRunDisabled ? ' disabled' : ''}`}
                // Not `disabled`, which would swallow the hover that shows why
                aria-disabled={!!isRunDisabled}
                data-tooltip-id={isRunDisabled ? tooltipID : undefined}
                data-tooltip-content={isRunDisabled ? 'Wait for the current query to finish' : undefined}
                onClick={() => {
                  if (isRunDisabled) {
                    return
                  }
                  onClose?.()
                  onSelect?.(share)
                }}
              >
                <span className='react-autoql-saved-queries-menu-question'>{share.query?.query}</span>
                {tab === 'mine' ? (
                  <>
                    {!!summary && <span className='react-autoql-saved-queries-menu-settings'>{summary}</span>}
                    <span className='react-autoql-saved-queries-menu-time'>{formatShareTime(share.created_at)}</span>
                  </>
                ) : (
                  <>
                    <span className='react-autoql-saved-queries-menu-from'>
                      {[sharer && `from ${sharer}`, formatShareTime(share.created_at)].filter(Boolean).join(' · ')}
                    </span>
                    {!!share.note && <span className='react-autoql-saved-queries-menu-note'>{share.note}</span>}
                  </>
                )}
              </button>
              <button
                className={`react-autoql-saved-queries-menu-remove${isConfirming ? ' confirming' : ''}`}
                onClick={() => onRemoveClick(row)}
                onBlur={() => isConfirming && setConfirmingId(undefined)}
                disabled={removingId === share.id}
                aria-label='Remove'
                data-tooltip-id={isConfirming ? undefined : tooltipID}
                data-tooltip-content={tab === 'mine' ? 'Remove from saved' : 'Remove from your list'}
              >
                {isConfirming ? 'Remove' : <Icon type='trash' />}
              </button>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <div
      ref={menuRef}
      className='react-autoql-saved-queries-menu'
      data-test='react-autoql-saved-queries-menu'
      tabIndex={-1}
      onKeyDown={(e) => e.key === 'Escape' && onClose?.()}
    >
      <div className='react-autoql-saved-queries-menu-header'>
        <div className='react-autoql-saved-queries-menu-header-row'>
          <div className='react-autoql-saved-queries-menu-tabs' role='tablist'>
            {TABS.map(({ key, label }) => (
              <button
                key={key}
                role='tab'
                aria-selected={tab === key}
                className={`react-autoql-saved-queries-menu-tab${tab === key ? ' active' : ''}`}
                data-test={`react-autoql-saved-queries-menu-tab-${key}`}
                onClick={() => {
                  setTab(key)
                  setConfirmingId(undefined)
                }}
              >
                {label}
                {!!shares && <span className='react-autoql-saved-queries-menu-tab-count'>{rowsByTab[key].length}</span>}
              </button>
            ))}
          </div>
          {showCloseButton && (
            <button
              className='react-autoql-saved-queries-menu-close'
              data-test='react-autoql-saved-queries-menu-close'
              onClick={() => onClose?.()}
              aria-label='Close'
            >
              <Icon type='close' />
            </button>
          )}
        </div>
      </div>
      {renderList()}
    </div>
  )
}

SavedQueriesMenuContent.propTypes = {
  authentication: authenticationType,
  // (authentication) => Promise<share[]>. Defaults to the saved queries API.
  listShares: PropTypes.func,
  // (shareId, authentication) => Promise. Leaves a saved query.
  deleteShare: PropTypes.func,
  // (share) => void. Asks the saved query.
  onSelect: PropTypes.func,
  // While a query is running: the list can still be looked through, but none can be asked
  isRunDisabled: PropTypes.bool,
  // An x to close it: on phones, where the menu is a sheet across the screen and tapping outside isn't obvious
  showCloseButton: PropTypes.bool,
  onClose: PropTypes.func,
  onErrorCallback: PropTypes.func,
  tooltipID: PropTypes.string,
}

SavedQueriesMenuContent.defaultProps = {
  authentication: authenticationDefault,
  listShares: sharingApi.listShares,
  deleteShare: sharingApi.deleteShare,
  onSelect: undefined,
  isRunDisabled: false,
  showCloseButton: isMobile,
  onClose: undefined,
  onErrorCallback: () => {},
  tooltipID: undefined,
}

// Set once the first-save note has been seen (dismissed, or the menu opened)
export const COACH_MARK_SEEN_KEY = 'react-autoql-saved-queries-coach-mark-seen'
// Long enough to catch after looking down from the answer
const JUST_SAVED_DURATION = 2000

const hasSeenCoachMark = () => {
  try {
    return window.localStorage?.getItem(COACH_MARK_SEEN_KEY) === 'true'
  } catch (error) {
    return true
  }
}

const setCoachMarkSeen = () => {
  try {
    window.localStorage?.setItem(COACH_MARK_SEEN_KEY, 'true')
  } catch (error) {
    // Without storage the note may show again on another save; nothing else depends on it
  }
}

// A bookmark button that opens the viewer's saved queries; picking one asks it. Opened and closed by its owner
// (isOpen, onOpen, onClose), so something else (the "View" link after a save) can open it too.
//
// After a save (QUERY_SAVED_EVENT, from the answer's toolbar) it shows where the query went: a short pulse every
// time, and the first time, a note pointing it out.
export default function SavedQueriesMenu({
  isOpen,
  onOpen,
  onClose,
  popoverParentElement,
  tooltipID,
  className,
  ...contentProps
}) {
  const [isJustSaved, setIsJustSaved] = useState(false)
  // A new key remounts the icon, so a second save in a row pulses again
  const [pulseKey, setPulseKey] = useState(0)
  const [isCoachMarkShown, setIsCoachMarkShown] = useState(false)
  // Inside the button: the Popover puts its own ref on the button itself
  const iconRef = useRef()

  const dismissCoachMark = () => {
    setCoachMarkSeen()
    setIsCoachMarkShown(false)
  }

  useEffect(() => {
    const button = iconRef.current?.parentElement
    if (!button) {
      return
    }

    let timer
    const onQuerySaved = () => {
      clearTimeout(timer)
      setIsJustSaved(true)
      setPulseKey((key) => key + 1)
      timer = setTimeout(() => setIsJustSaved(false), JUST_SAVED_DURATION)
      if (!hasSeenCoachMark()) {
        setIsCoachMarkShown(true)
      }
    }

    button.addEventListener(QUERY_SAVED_EVENT, onQuerySaved)
    return () => {
      clearTimeout(timer)
      button.removeEventListener(QUERY_SAVED_EVENT, onQuerySaved)
    }
  }, [])

  const isCoachMarkOpen = isCoachMarkShown && !isOpen

  const renderCoachMark = () => (
    <div className='react-autoql-saved-queries-coach-mark' data-test='react-autoql-saved-queries-coach-mark'>
      <div className='react-autoql-saved-queries-coach-mark-title'>Your saved queries are here</div>
      <div className='react-autoql-saved-queries-coach-mark-text'>Ask one again, or see ones shared with you.</div>
      <button
        className='react-autoql-saved-queries-coach-mark-dismiss'
        data-test='react-autoql-saved-queries-coach-mark-dismiss'
        onClick={dismissCoachMark}
      >
        Got it
      </button>
    </div>
  )

  return (
    <Popover
      isOpen={!!isOpen || isCoachMarkOpen}
      padding={8}
      onClickOutside={isCoachMarkOpen ? dismissCoachMark : onClose}
      content={() =>
        isCoachMarkOpen ? (
          renderCoachMark()
        ) : (
          <SavedQueriesMenuContent {...contentProps} onClose={onClose} tooltipID={tooltipID} />
        )
      }
      parentElement={popoverParentElement}
      boundaryElement={popoverParentElement}
      positions={['top', 'bottom']}
      align='end'
    >
      <button
        type='button'
        className={`react-autoql-saved-queries-menu-btn${isOpen ? ' active' : ''}${isJustSaved ? ' just-saved' : ''}${
          className ? ` ${className}` : ''
        }`}
        data-test='react-autoql-saved-queries-menu-btn'
        onClick={() => {
          if (isOpen) {
            onClose?.()
            return
          }
          if (isCoachMarkShown) {
            dismissCoachMark()
          }
          onOpen?.()
        }}
        aria-label='Saved queries'
        aria-expanded={!!isOpen}
        data-tooltip-id={tooltipID}
        data-tooltip-content={isOpen || isCoachMarkOpen ? undefined : 'Saved queries'}
      >
        <span key={pulseKey} ref={iconRef} className='react-autoql-saved-queries-menu-btn-icon'>
          <Icon type={isJustSaved ? 'bookmark-filled' : 'bookmark-outline'} />
        </span>
      </button>
    </Popover>
  )
}

SavedQueriesMenu.propTypes = {
  ...SavedQueriesMenuContent.propTypes,
  isOpen: PropTypes.bool,
  onOpen: PropTypes.func,
  popoverParentElement: PropTypes.object,
  className: PropTypes.string,
}
