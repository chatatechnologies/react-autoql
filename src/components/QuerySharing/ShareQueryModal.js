import React, { useEffect, useState } from 'react'
import PropTypes from 'prop-types'

import { Icon } from '../Icon'
import { Modal } from '../Modal'
import { Input } from '../Input'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'
import EmailChipInput, { addEmails, hasInvalidEmails, splitEmails } from './EmailChipInput'
import { normalizeFilterLocks } from '../ReportBuilder/model/filterLocks'
import * as sharingApi from './sharingApi'
import { authenticationDefault } from 'autoql-fe-utils'
import { authenticationType } from '../../props/types'

import './ShareQueryModal.scss'

// Share an answer from Data Messenger with other people by email. Shares are live: what's sent is the query
// (`query`, built by OptionsToolbar.getSharePayload), and each recipient's view runs it again with their own access.
export default function ShareQueryModal({
  isVisible,
  onClose,
  query,
  authentication,
  createShare,
  onSuccessAlert,
  onErrorCallback,
  tooltipID,
}) {
  const [recipients, setRecipients] = useState([])
  const [pendingText, setPendingText] = useState('')
  const [note, setNote] = useState('')
  const [recipientErrors, setRecipientErrors] = useState({})
  const [isSharing, setIsSharing] = useState(false)

  // Start fresh each time it opens.
  useEffect(() => {
    if (isVisible) {
      setRecipients([])
      setPendingText('')
      setNote('')
      setRecipientErrors({})
      setIsSharing(false)
    }
  }, [isVisible])

  const onRecipientsChange = (next) => {
    setRecipients(next)
    // A server error belongs to the address it was about; drop errors for addresses that were removed.
    setRecipientErrors((errors) =>
      Object.keys(errors).reduce(
        (kept, email) => (next.includes(email) ? { ...kept, [email]: errors[email] } : kept),
        {},
      ),
    )
  }

  // An address typed without pressing Enter or comma still counts, as in most email fields.
  const allRecipients = addEmails(recipients, splitEmails(pendingText))
  const canShare = !!allRecipients.length && !hasInvalidEmails(allRecipients, recipientErrors) && !isSharing

  const onShare = async () => {
    if (!canShare) {
      return
    }

    // Turn the typed address into a chip, so a server error about it has somewhere to show.
    const recipients = allRecipients
    setRecipients(recipients)
    setPendingText('')

    setIsSharing(true)
    try {
      await createShare({ recipients, note: note.trim() || undefined, query, authentication })
      // Done: the toast says who it went to, and the modal closes.
      onSuccessAlert?.(`Shared with ${recipients.length === 1 ? recipients[0] : `${recipients.length} people`}`)
      onClose?.()
    } catch (error) {
      if (error?.recipientErrors) {
        // Keep the modal open so the flagged addresses can be fixed and sent again.
        setRecipientErrors(error.recipientErrors)
      } else {
        onErrorCallback?.(error)
      }
    } finally {
      setIsSharing(false)
    }
  }

  const renderPreview = () => {
    const locks = normalizeFilterLocks(query?.filters)
    return (
      <div className='react-autoql-share-preview' data-test='react-autoql-share-preview'>
        <div className='react-autoql-share-label'>Query</div>
        <div className='react-autoql-share-query-text'>{query?.query}</div>
        {!!locks.length && (
          <div className='react-autoql-share-filters'>
            {locks.map((lock, i) => (
              <span
                key={`${lock.key}-${i}`}
                className='react-autoql-share-filter'
                data-tooltip-id={tooltipID}
                data-tooltip-html={lock.show_message || lock.key}
              >
                <Icon type='lock' />
                {lock.format_txt || lock.value}
              </span>
            ))}
          </div>
        )}
      </div>
    )
  }

  const renderForm = () => (
    <div className='react-autoql-share-form'>
      <div className='react-autoql-share-field'>
        <label className='react-autoql-share-label'>To</label>
        <EmailChipInput
          value={recipients}
          onChange={onRecipientsChange}
          text={pendingText}
          onTextChange={setPendingText}
          errors={recipientErrors}
          disabled={isSharing}
          tooltipID={tooltipID}
          autoFocus
        />
        {Object.keys(recipientErrors).length ? (
          <div className='react-autoql-share-error' data-test='react-autoql-share-error'>
            Remove or fix the highlighted addresses, then share again.
          </div>
        ) : (
          <div className='react-autoql-share-hint' data-test='react-autoql-share-hint'>
            Separate multiple addresses with a comma or Enter.
          </div>
        )}
      </div>
      <div className='react-autoql-share-field'>
        <Input
          area
          fullWidth
          label='Note (optional)'
          placeholder='Add a message'
          value={note}
          disabled={isSharing}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {renderPreview()}
      <div className='react-autoql-share-live-notice'>
        <Icon type='info' />
        <span>Each person sees this query run with their own data access, so their numbers may differ from yours.</span>
      </div>
    </div>
  )

  return (
    <ErrorBoundary>
      <Modal
        contentClassName='react-autoql-share-query-modal'
        title='Share query'
        isVisible={isVisible}
        onClose={onClose}
        width='560px'
        enableBodyScroll
        confirmText='Share'
        confirmLoading={isSharing}
        confirmDisabled={!canShare}
        onConfirm={onShare}
      >
        {renderForm()}
      </Modal>
    </ErrorBoundary>
  )
}

ShareQueryModal.propTypes = {
  isVisible: PropTypes.bool,
  onClose: PropTypes.func,
  // What's shared: { query, queryId, displayType, filters, tableFilters, orders, columnSelects, displayOverrides,
  // chartControls, aggConfig, dataConfig, columnVisibility }
  query: PropTypes.object,
  authentication: authenticationType,
  // ({ recipients, note, query, authentication }) => Promise<share>. Defaults to the saved queries API. May
  // reject with `recipientErrors` ({ [email]: message }) to flag addresses.
  createShare: PropTypes.func,
  onSuccessAlert: PropTypes.func,
  onErrorCallback: PropTypes.func,
  tooltipID: PropTypes.string,
}

ShareQueryModal.defaultProps = {
  isVisible: false,
  onClose: () => {},
  query: undefined,
  authentication: authenticationDefault,
  createShare: sharingApi.createShare,
  onSuccessAlert: () => {},
  onErrorCallback: () => {},
  tooltipID: undefined,
}
