import React from 'react'
import { v4 as uuid } from 'uuid'
import PropTypes from 'prop-types'
import {
  authenticationDefault,
  dataFormattingDefault,
  getAuthentication,
  getDataFormatting,
  formatElement,
  fetchDataAlerts,
  previewDataAlert,
  createDataAlert,
  updateDataAlert,
} from 'autoql-fe-utils'

import { Icon } from '../../../Icon'
import { Modal } from '../../../Modal'
import { Input } from '../../../Input'
import { Button } from '../../../Button'
import { Select } from '../../../Select'
import { ErrorBoundary } from '../../../../containers/ErrorHOC'
import { withTheme } from '../../../../theme'
import { authenticationType, dataFormattingType } from '../../../../props/types'
import {
  buildCombinedAlert,
  getAlertProjectId,
  getAlertQueryText,
  getIntersectionPreview,
  getSuggestedJoinColumnPairs,
  isCompositeAlert,
  parseCombinedAlert,
} from './combinedAlertHelpers'

import './CombinedAlertModal.scss'

const FIRST = 'first'
const SECOND = 'second'
const PREVIEW_ROW_LIMIT = 8
const MAX_MATCH_OPTIONS = 8

const getErrorDetail = (error) => error?.response?.data?.message || error?.message || ''
const sameText = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase()
const getColumnLabel = (column) => column?.display_name || column?.name || ''
const withArticle = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`

const dataAlertShape = PropTypes.shape({
  id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  title: PropTypes.string,
  message: PropTypes.string,
  expression: PropTypes.array,
})

/**
 * Combines two saved data alerts into one: the user is notified when the same value (a
 * household, an account...) shows up in both. Saved through the end-user data alerts API as a
 * composite alert (evaluation_mode COMPOSITE, two DATA_ALERT terms joined with INTERSECTS).
 *
 * Choosing both alerts runs a preview of each (a real query), which tells us their columns -
 * the composite stores only the alerts' ids, not their columns. From those we suggest the
 * column to match on and estimate, in the browser, what would match right now.
 */
export class CombinedAlertModal extends React.Component {
  constructor(props) {
    super(props)

    this.COMPONENT_KEY = uuid()
    this.state = this.getInitialState(props, {})
  }

  static propTypes = {
    authentication: authenticationType,
    dataFormatting: dataFormattingType,
    isVisible: PropTypes.bool,
    /** A saved combined alert to edit. */
    currentDataAlert: dataAlertShape,
    /** Fills in the first alert, e.g. when starting from an alert's "Combine with…" action. */
    initialDataAlert: dataAlertShape,
    /** Alerts the user can choose from. When left out, the user's own alerts are fetched. */
    dataAlerts: PropTypes.arrayOf(dataAlertShape),
    onSave: PropTypes.func,
    onClose: PropTypes.func,
    onOpened: PropTypes.func,
    onClosed: PropTypes.func,
    onErrorCallback: PropTypes.func,
    onSuccessAlert: PropTypes.func,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    dataFormatting: dataFormattingDefault,
    isVisible: false,
    currentDataAlert: undefined,
    initialDataAlert: undefined,
    dataAlerts: undefined,
    onSave: () => {},
    onClose: () => {},
    onOpened: () => {},
    onClosed: () => {},
    onErrorCallback: () => {},
    onSuccessAlert: () => {},
  }

  componentDidMount = () => {
    this._isMounted = true
    if (this.props.isVisible) {
      this.onOpen()
    }
  }

  componentDidUpdate = (prevProps) => {
    const opened = this.props.isVisible && !prevProps.isVisible
    const alertChanged =
      this.props.isVisible &&
      (this.props.currentDataAlert?.id !== prevProps.currentDataAlert?.id ||
        this.props.initialDataAlert?.id !== prevProps.initialDataAlert?.id)

    if (opened || alertChanged) {
      // Previews are kept between opens: each one is a query run, and the refresh button
      // re-runs them on request. Start from the latest previews, not this render's: under React 18
      // a preview that finishes as the user opens the modal is applied after the click's render, so
      // copying this render's previews would put it back to loading with no request to finish it.
      this.setState((state, props) => this.getInitialState(props, state.previews), this.onOpen)
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
  }

  getInitialState = (props, previews) => {
    const saved = parseCombinedAlert(props.currentDataAlert)
    const firstAlertId = saved?.firstAlertId ?? props.initialDataAlert?.id ?? null

    return {
      firstAlertId,
      secondAlertId: saved?.secondAlertId ?? null,
      openPicker: saved ? null : firstAlertId ? SECOND : FIRST,
      searchText: '',
      previews,
      pairKey: saved ? `${saved.firstJoinColumn}|${saved.secondJoinColumn}` : null,
      titleInput: props.currentDataAlert?.title ?? '',
      isTitleEdited: !!props.currentDataAlert,
      messageInput: props.currentDataAlert?.message ?? '',
      isNoteOpen: !!props.currentDataAlert?.message,
      fetchedAlerts: null,
      isLoadingAlerts: false,
      alertsError: false,
      isSaving: false,
      saveError: null,
      openedWith: null,
    }
  }

  onOpen = () => {
    this.setState({ openedWith: this.getSnapshot() })

    if (!this.props.dataAlerts) {
      this.loadAlerts()
    }

    this.loadPreview(this.state.firstAlertId)
    this.loadPreview(this.state.secondAlertId)
  }

  hasAuthentication = () => {
    const { domain, apiKey, token } = getAuthentication(this.props.authentication) ?? {}
    return !!(domain && apiKey && token)
  }

  loadAlerts = () => {
    if (!this.hasAuthentication()) {
      return
    }

    this.setState({ isLoadingAlerts: true, alertsError: false })
    fetchDataAlerts({ ...getAuthentication(this.props.authentication) })
      .then((response) => {
        if (this._isMounted) {
          this.setState({ fetchedAlerts: response?.data?.custom_alerts ?? [], isLoadingAlerts: false })
        }
      })
      .catch((error) => {
        console.error(error)
        if (this._isMounted) {
          this.setState({ isLoadingAlerts: false, alertsError: true })
        }
      })
  }

  loadPreview = (alertId, { force = false } = {}) => {
    if (!alertId || !this.hasAuthentication()) {
      return
    }

    const status = this.state.previews[alertId]?.status
    if (!force && (status === 'ready' || status === 'loading')) {
      return
    }

    this.setPreview(alertId, { status: 'loading' })
    previewDataAlert({ dataAlertId: alertId, ...getAuthentication(this.props.authentication) })
      .then((response) => {
        const queryResult = response?.data?.data?.query_result
        this.setPreview(
          alertId,
          queryResult ? { status: 'ready', queryResponse: { data: queryResult } } : { status: 'error' },
        )
      })
      .catch((error) => {
        console.error('Error getting data alert preview:', error)
        this.setPreview(alertId, { status: 'error' })
      })
  }

  setPreview = (alertId, preview) => {
    if (this._isMounted) {
      this.setState((state) => ({ previews: { ...state.previews, [alertId]: preview } }))
    }
  }

  refreshPreviews = () => {
    this.loadPreview(this.state.firstAlertId, { force: true })
    this.loadPreview(this.state.secondAlertId, { force: true })
  }

  // Re-runs only the previews that failed: each one is a query, and the other is still good
  retryPreviews = () => {
    this.loadPreview(this.state.firstAlertId)
    this.loadPreview(this.state.secondAlertId)
  }

  getAlerts = () => {
    const alerts = this.props.dataAlerts ?? this.state.fetchedAlerts ?? []
    // Composites can't be inputs: the backend has no cycle check, and nothing has been tested
    // with a composite inside a composite.
    return alerts.filter(
      (alert) => alert?.id && !isCompositeAlert(alert) && alert.id !== this.props.currentDataAlert?.id,
    )
  }

  getAlert = (alertId) => {
    if (!alertId) {
      return null
    }

    const listed = this.getAlerts().find((alert) => alert.id === alertId)
    if (listed) {
      return listed
    }

    if (this.props.initialDataAlert?.id === alertId) {
      return this.props.initialDataAlert
    }

    // An alert the list doesn't include (still loading, or not offered here): use what the saved
    // combined alert knows about it, so editing keeps working.
    const saved = parseCombinedAlert(this.props.currentDataAlert)
    if (saved?.firstAlertId === alertId) {
      return { id: alertId, project: { id: saved.firstProjectId } }
    }
    if (saved?.secondAlertId === alertId) {
      return { id: alertId, project: { id: saved.secondProjectId } }
    }
    return { id: alertId }
  }

  getAlertTitle = (alert) => alert?.title || (this.state.isLoadingAlerts ? 'Loading…' : 'Unnamed alert')

  getSuggestedTitle = () => {
    const first = this.getAlert(this.state.firstAlertId)
    const second = this.getAlert(this.state.secondAlertId)
    return first?.title && second?.title ? `${first.title} + ${second.title}` : ''
  }

  getTitleValue = () => (this.state.isTitleEdited ? this.state.titleInput : this.getSuggestedTitle())

  getSnapshot = () => ({
    firstAlertId: this.state.firstAlertId,
    secondAlertId: this.state.secondAlertId,
    pairKey: this.state.pairKey,
    title: this.state.isTitleEdited ? this.state.titleInput : null,
    message: this.state.messageInput,
  })

  isDirty = () => {
    const { openedWith } = this.state
    if (!openedWith) {
      return false
    }
    const now = this.getSnapshot()
    return Object.keys(now).some((key) => now[key] !== openedWith[key])
  }

  /**
   * Everything derived from the two previews: the match column options, the chosen one,
   * and the estimate of what's in both right now.
   */
  getComparison = () => {
    const { firstAlertId, secondAlertId, previews, pairKey } = this.state
    if (!firstAlertId || !secondAlertId) {
      return { status: 'incomplete' }
    }

    const first = previews[firstAlertId]
    const second = previews[secondAlertId]
    if (first?.status === 'error' || second?.status === 'error') {
      return { status: 'error' }
    }
    if (first?.status !== 'ready' || second?.status !== 'ready') {
      return { status: 'loading' }
    }

    const pairs = getSuggestedJoinColumnPairs(first.queryResponse, second.queryResponse, { keepKey: pairKey })
    if (!pairs.length) {
      return { status: 'unmatched', pairs }
    }

    const pair = pairKey ? pairs.find((candidate) => candidate.key === pairKey) : pairs[0]
    if (!pair) {
      // The chosen (or saved) match columns aren't in the latest results. Ask for new ones
      // rather than quietly saving another pair.
      return { status: 'choose', pairs, missingPairKey: pairKey }
    }

    const preview = getIntersectionPreview(first.queryResponse, second.queryResponse, pair)
    return { status: 'ready', pairs, pair, preview }
  }

  /** The pairs to offer: the best few, plus the selected one wherever it ranks. */
  getMatchOptions = ({ pairs, pair }) => {
    const options = pairs.slice(0, MAX_MATCH_OPTIONS)
    return pair && !options.some((option) => option.key === pair.key) ? [...options, pair] : options
  }

  // "a|b" as the column names, for a pair whose columns aren't in the results to label it
  describePairKey = (pairKey) => {
    const [columnA, columnB] = String(pairKey ?? '').split('|')
    return !columnB || columnA === columnB ? columnA : `${columnA} ↔ ${columnB}`
  }

  /** Why an option can't be combined with the other chosen alert, when we already know. */
  getIncompatibility = (alert, otherAlertId) => {
    const preview = this.state.previews[alert.id]
    const otherPreview = this.state.previews[otherAlertId]
    if (preview?.status !== 'ready' || otherPreview?.status !== 'ready') {
      return null
    }

    const pairs = getSuggestedJoinColumnPairs(preview.queryResponse, otherPreview.queryResponse)
    return pairs.length ? null : `Nothing to match with ${this.getAlertTitle(this.getAlert(otherAlertId))}`
  }

  onTogglePicker = (which) => {
    this.setState((state) => ({ openPicker: state.openPicker === which ? null : which, searchText: '' }))
  }

  onChooseAlert = (which, alertId) => {
    const otherId = which === FIRST ? this.state.secondAlertId : this.state.firstAlertId
    this.setState(
      {
        [which === FIRST ? 'firstAlertId' : 'secondAlertId']: alertId,
        openPicker: which === FIRST && !otherId ? SECOND : null,
        searchText: '',
        pairKey: null,
        saveError: null,
      },
      () => this.loadPreview(alertId),
    )
  }

  onSwap = () => {
    this.setState((state) => ({
      firstAlertId: state.secondAlertId,
      secondAlertId: state.firstAlertId,
      pairKey: state.pairKey ? state.pairKey.split('|').reverse().join('|') : null,
      openPicker: null,
      saveError: null,
    }))
  }

  onSave = () => {
    const comparison = this.getComparison()
    const title = this.getTitleValue()
    if (comparison.status !== 'ready' || !title.trim() || this.state.isSaving) {
      return
    }

    const firstAlert = this.getAlert(this.state.firstAlertId)
    const secondAlert = this.getAlert(this.state.secondAlertId)
    if (!getAlertProjectId(firstAlert) || !getAlertProjectId(secondAlert)) {
      this.setState({ saveError: "Couldn't save: one of the alerts is missing its project. Choose it again." })
      return
    }

    const dataAlert = buildCombinedAlert({
      firstAlert,
      secondAlert,
      pair: comparison.pair,
      title,
      message: this.state.messageInput,
      currentDataAlert: this.props.currentDataAlert,
    })
    const save = dataAlert.id ? updateDataAlert : createDataAlert

    this.setState({ isSaving: true, saveError: null })
    save({ dataAlert, ...getAuthentication(this.props.authentication) })
      .then((response) => {
        if (this._isMounted) {
          this.setState({ isSaving: false })
        }
        this.props.onSave(response)
        this.props.onSuccessAlert(dataAlert.id ? 'Combined alert updated' : 'Combined alert created')
      })
      .catch((error) => {
        console.error(error)
        const detail = getErrorDetail(error)
        const saveError = detail
          ? `Couldn't save the combined alert: ${detail}`
          : "Couldn't save the combined alert. Your choices are still here, so try again."
        if (this._isMounted) {
          this.setState({ isSaving: false, saveError })
        }
        this.props.onErrorCallback(saveError)
      })
  }

  describePair = (pair, isSuggested) =>
    [
      isSuggested ? 'Suggested' : null,
      sameText(pair.columnA.name, pair.columnB.name)
        ? 'Same column in both alerts'
        : `${getColumnLabel(pair.columnA)} in the first, ${getColumnLabel(pair.columnB)} in the second`,
      pair.isUnique === false ? 'Repeats across rows' : null,
    ]
      .filter(Boolean)
      .join(' · ')

  formatValue = (value, column) => {
    try {
      return formatElement({ element: value, column, config: getDataFormatting(this.props.dataFormatting) })
    } catch (error) {
      return value === null || value === undefined ? '' : String(value)
    }
  }

  renderPreviewStatus = (preview) => {
    if (preview?.status === 'loading') {
      return 'Loading latest results…'
    }
    if (preview?.status === 'error') {
      return "Couldn't load its latest results"
    }
    if (preview?.status === 'ready') {
      const count = preview.queryResponse?.data?.data?.rows?.length ?? 0
      return `${count} ${count === 1 ? 'result' : 'results'} now`
    }
    return ''
  }

  renderAlertField = (which) => {
    const isFirst = which === FIRST
    const alertId = isFirst ? this.state.firstAlertId : this.state.secondAlertId
    const alert = this.getAlert(alertId)
    const isOpen = this.state.openPicker === which
    const labelId = `${this.COMPONENT_KEY}-${which}-label`
    const queryText = getAlertQueryText(alert)
    const status = alert ? this.renderPreviewStatus(this.state.previews[alertId]) : ''

    return (
      <div className='react-autoql-combined-alert-field'>
        <span className='react-autoql-combined-alert-label' id={labelId}>
          {isFirst ? 'First alert' : 'Second alert'}
        </span>
        <button
          type='button'
          className={`react-autoql-combined-alert-slot${alert ? '' : ' is-empty'}`}
          aria-labelledby={labelId}
          aria-expanded={isOpen}
          onClick={() => this.onTogglePicker(which)}
        >
          {alert ? (
            <>
              <span className='react-autoql-combined-alert-slot-title'>{this.getAlertTitle(alert)}</span>
              {!!queryText && <span className='react-autoql-combined-alert-slot-query'>{queryText}</span>}
              <span className='react-autoql-combined-alert-slot-meta'>{status ? `${status} · Change` : 'Change'}</span>
            </>
          ) : (
            <span className='react-autoql-combined-alert-slot-add'>
              <Icon type='plus' />
              Choose an alert
            </span>
          )}
        </button>
        {isOpen && this.renderPicker(which)}
      </div>
    )
  }

  renderPickerOptions = (which) => {
    const isFirst = which === FIRST
    const selectedId = isFirst ? this.state.firstAlertId : this.state.secondAlertId
    const otherId = isFirst ? this.state.secondAlertId : this.state.firstAlertId
    const search = this.state.searchText.trim().toLowerCase()

    if (this.state.isLoadingAlerts) {
      return <div className='react-autoql-combined-alert-picker-message'>Loading your alerts…</div>
    }

    if (this.state.alertsError) {
      return (
        <div className='react-autoql-combined-alert-picker-message'>
          {"Couldn't load your alerts."}{' '}
          <button type='button' className='react-autoql-combined-alert-link' onClick={this.loadAlerts}>
            Try again
          </button>
        </div>
      )
    }

    const options = this.getAlerts()
      .filter((alert) => alert.id !== otherId)
      .filter((alert) => !search || `${alert.title ?? ''} ${getAlertQueryText(alert)}`.toLowerCase().includes(search))

    if (!options.length) {
      return (
        <div className='react-autoql-combined-alert-picker-message'>
          {search ? `No alerts match "${this.state.searchText}".` : 'There are no other alerts to choose from.'}
        </div>
      )
    }

    return options.map((alert) => {
      const reason = otherId ? this.getIncompatibility(alert, otherId) : null
      const queryText = getAlertQueryText(alert)
      return (
        <button
          key={alert.id}
          type='button'
          role='option'
          aria-selected={alert.id === selectedId}
          aria-disabled={reason ? true : undefined}
          className={`react-autoql-combined-alert-option${reason ? ' is-disabled' : ''}`}
          onClick={() => !reason && this.onChooseAlert(which, alert.id)}
        >
          <span className='react-autoql-combined-alert-option-title'>{this.getAlertTitle(alert)}</span>
          {!!queryText && <span className='react-autoql-combined-alert-option-query'>{queryText}</span>}
          {!!reason && (
            <span className='react-autoql-combined-alert-option-reason'>
              <Icon type='warning' />
              {reason}
            </span>
          )}
        </button>
      )
    })
  }

  renderPicker = (which) => (
    <div className='react-autoql-combined-alert-picker'>
      <Input
        icon='search'
        size='small'
        fullWidth
        placeholder='Search your alerts'
        aria-label='Search your alerts'
        value={this.state.searchText}
        onChange={(e) => this.setState({ searchText: e.target.value })}
        focusOnMount
      />
      <div className='react-autoql-combined-alert-options' role='listbox' aria-label='Your alerts'>
        {this.renderPickerOptions(which)}
      </div>
    </div>
  )

  renderMatchField = (comparison) => {
    const labelId = `${this.COMPONENT_KEY}-match-label`
    const placeholders = {
      incomplete: 'Choose both alerts first',
      loading: 'Checking the columns…',
      error: "Couldn't load the alerts' results",
      unmatched: 'Nothing to match on',
    }

    return (
      <div className='react-autoql-combined-alert-field'>
        <span className='react-autoql-combined-alert-label' id={labelId}>
          Match on
        </span>
        {comparison.status === 'ready' || comparison.status === 'choose' ? (
          <>
            <Select
              fullWidth
              outlined
              value={comparison.pair?.key ?? null}
              placeholder='Choose a column'
              onChange={(pairKey) => this.setState({ pairKey })}
              options={this.getMatchOptions(comparison).map((pair) => ({
                value: pair.key,
                label: pair.label,
                listLabel: pair.label,
                subtitle: this.describePair(pair, pair.key === comparison.pairs[0].key),
              }))}
            />
            {!!comparison.pair && (
              <span className='react-autoql-combined-alert-help'>
                {this.describePair(comparison.pair, comparison.pair.key === comparison.pairs[0].key)}
              </span>
            )}
          </>
        ) : (
          <div className='react-autoql-combined-alert-placeholder' aria-labelledby={labelId}>
            {placeholders[comparison.status]}
          </div>
        )}
      </div>
    )
  }

  renderBuilder = (comparison) => (
    <div className='react-autoql-combined-alert-builder'>
      {this.renderAlertField(FIRST)}
      {!!this.state.firstAlertId && !!this.state.secondAlertId && (
        <div className='react-autoql-combined-alert-swap'>
          <button type='button' className='react-autoql-combined-alert-link' onClick={this.onSwap}>
            Swap order
          </button>
          <span>The notification lists rows from the first alert.</span>
        </div>
      )}
      {this.renderAlertField(SECOND)}
      {this.renderMatchField(comparison)}
      <div className='react-autoql-combined-alert-field'>
        {/* Our own label rather than Input's, so it matches the other fields */}
        <label className='react-autoql-combined-alert-label' htmlFor={`${this.COMPONENT_KEY}-name`}>
          Name
        </label>
        <Input
          id={`${this.COMPONENT_KEY}-name`}
          aria-label='Name'
          fullWidth
          maxLength={90}
          value={this.getTitleValue()}
          placeholder='Filled in when you choose both alerts'
          onChange={(e) => this.setState({ titleInput: e.target.value, isTitleEdited: true })}
        />
        <span className='react-autoql-combined-alert-help'>Shown in your alerts list and on each notification.</span>
      </div>
      {this.state.isNoteOpen ? (
        <div className='react-autoql-combined-alert-field'>
          <label className='react-autoql-combined-alert-label' htmlFor={`${this.COMPONENT_KEY}-note`}>
            Note (optional)
          </label>
          <Input
            id={`${this.COMPONENT_KEY}-note`}
            area
            fullWidth
            value={this.state.messageInput}
            placeholder='A reminder of what to do when this alert fires'
            onChange={(e) => this.setState({ messageInput: e.target.value })}
          />
        </div>
      ) : (
        <button
          type='button'
          className='react-autoql-combined-alert-link'
          onClick={() => this.setState({ isNoteOpen: true })}
        >
          Add a note to the notification
        </button>
      )}
    </div>
  )

  renderReadback = (comparison) => {
    const first = this.getAlert(this.state.firstAlertId)
    const second = this.getAlert(this.state.secondAlertId)
    const firstTitle = <strong>{this.getAlertTitle(first)}</strong>
    const secondTitle = <strong>{this.getAlertTitle(second)}</strong>

    let content
    if (!first && !second) {
      content = "Choose two alerts. Before you save, you'll see what's in both right now."
    } else if (!first || !second) {
      content = <>Now choose a second alert to combine with {first ? firstTitle : secondTitle}.</>
    } else if (comparison.status === 'loading') {
      content = (
        <>
          Checking what {firstTitle} and {secondTitle} have in common…
        </>
      )
    } else if (comparison.status === 'error') {
      content = (
        <>
          {"Couldn't check what "}
          {firstTitle} and {secondTitle} have in common.
        </>
      )
    } else if (comparison.status === 'unmatched') {
      content = "These two alerts can't be combined."
    } else if (comparison.status === 'choose') {
      content = (
        <>
          Choose what to match {firstTitle} and {secondTitle} on.
        </>
      )
    } else {
      const noun = getColumnLabel(comparison.pair.columnA).toLowerCase()
      content = (
        <>
          Notify me when {withArticle(noun)} is in both {firstTitle} and {secondTitle}.
        </>
      )
    }

    return (
      <p
        className={`react-autoql-combined-alert-readback${comparison.status === 'ready' ? '' : ' is-waiting'}`}
        aria-live='polite'
      >
        {content}
      </p>
    )
  }

  renderPreviewTable = (comparison) => {
    const { preview, pair } = comparison
    const columns = preview.columns
      .map((column, index) => ({ column, index }))
      .filter(({ column }) => column?.is_visible !== false)
    const rows = preview.rows.slice(0, PREVIEW_ROW_LIMIT)
    const hidden = preview.rows.length - rows.length

    return (
      <>
        <div className='react-autoql-combined-alert-table-scroll'>
          <table className='react-autoql-combined-alert-table'>
            <thead>
              <tr>
                {columns.map(({ column, index }) => (
                  <th key={`${column.name}-${index}`}>{getColumnLabel(column)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={`row-${rowIndex}`}>
                  {columns.map(({ column, index }) => (
                    <td
                      key={`${column.name}-${index}`}
                      className={index === pair.columnA.index ? 'is-match-column' : undefined}
                    >
                      {this.formatValue(row?.[index], column)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {hidden > 0 && <span className='react-autoql-combined-alert-help'>And {hidden} more.</span>}
      </>
    )
  }

  renderPreview = (comparison) => {
    const first = this.getAlert(this.state.firstAlertId)
    const second = this.getAlert(this.state.secondAlertId)

    if (comparison.status === 'incomplete') {
      return (
        <div className='react-autoql-combined-alert-preview-empty'>
          <Icon type='layers' />
          <span>The rows that are in both alerts will show here.</span>
        </div>
      )
    }

    if (comparison.status === 'loading') {
      return (
        <div className='react-autoql-combined-alert-preview' aria-busy='true'>
          <div className='react-autoql-combined-alert-skeleton'>
            <i />
            <i />
            <i />
          </div>
        </div>
      )
    }

    if (comparison.status === 'error') {
      const failedIds = [this.state.firstAlertId, this.state.secondAlertId].filter(
        (id) => this.state.previews[id]?.status === 'error',
      )
      return (
        <div className='react-autoql-combined-alert-hint is-error'>
          <Icon type='warning' />
          <span>
            {failedIds.length === 1 ? (
              <>
                {"Couldn't load the latest results for "}
                <strong>{this.getAlertTitle(this.getAlert(failedIds[0]))}</strong>.
              </>
            ) : (
              "Couldn't load the latest results for either alert."
            )}{' '}
            <button type='button' className='react-autoql-combined-alert-link' onClick={this.retryPreviews}>
              Try again
            </button>
          </span>
        </div>
      )
    }

    if (comparison.status === 'unmatched') {
      return (
        <div className='react-autoql-combined-alert-hint is-error'>
          <Icon type='warning' />
          <span>
            {this.getAlertTitle(first)} and {this.getAlertTitle(second)} have no column to match on. Choose two alerts
            that list the same kind of thing, such as households or accounts.
          </span>
        </div>
      )
    }

    if (comparison.status === 'choose') {
      return (
        <div className='react-autoql-combined-alert-hint is-warning'>
          <Icon type='warning' />
          <span>
            <strong>{this.describePairKey(comparison.missingPairKey)}</strong>
            {" isn't in these alerts' latest results any more. Choose what to match on."}
          </span>
        </div>
      )
    }

    const { preview, pair, pairs } = comparison
    const betterPair = pair.isUnique === false ? pairs.find((candidate) => candidate.isUnique) : null
    const noun = getColumnLabel(pair.columnA).toLowerCase()

    return (
      <div className='react-autoql-combined-alert-preview'>
        <div className='react-autoql-combined-alert-preview-header'>
          <div className='react-autoql-combined-alert-counts'>
            <span>
              {this.getAlertTitle(first)} <strong>{preview.rowCountA}</strong>
            </span>
            <span>
              {this.getAlertTitle(second)} <strong>{preview.rowCountB}</strong>
            </span>
            <span className='react-autoql-combined-alert-both'>
              <Icon type='layers' />
              In both now <strong>{preview.matchCount}</strong>
            </span>
          </div>
          <button type='button' className='react-autoql-combined-alert-link' onClick={this.refreshPreviews}>
            <Icon type='refresh' />
            Refresh
          </button>
        </div>
        <div className='react-autoql-combined-alert-preview-body'>
          {pair.isUnique === false && (
            <div className='react-autoql-combined-alert-hint is-warning'>
              <Icon type='warning' />
              <span>
                {pair.label} repeats in these alerts, so the notification can list the same row more than once.
                {!!betterPair && (
                  <>
                    {' '}
                    <button
                      type='button'
                      className='react-autoql-combined-alert-link'
                      onClick={() => this.setState({ pairKey: betterPair.key })}
                    >
                      Match on {betterPair.label.toLowerCase()} instead
                    </button>
                  </>
                )}
              </span>
            </div>
          )}
          {preview.matchCount === 0 ? (
            <div className='react-autoql-combined-alert-hint'>
              <Icon type='hour-glass' />
              <span>
                {`No ${noun} is in both right now. You can still save it, and you'll be notified when one shows up.`}
              </span>
            </div>
          ) : (
            this.renderPreviewTable(comparison)
          )}
          <span className='react-autoql-combined-alert-help'>
            {`The notification lists rows from ${this.getAlertTitle(
              first,
            )}. Estimated here from each alert's latest results.`}
          </span>
        </div>
      </div>
    )
  }

  renderPreviewPane = (comparison) => {
    const first = this.getAlert(this.state.firstAlertId)
    const second = this.getAlert(this.state.secondAlertId)

    return (
      <div className='react-autoql-combined-alert-preview-pane'>
        {this.renderReadback(comparison)}
        {this.renderPreview(comparison)}
        {!!first && !!second && (
          <>
            <div className='react-autoql-combined-alert-note'>
              <Icon type='schedule' />
              <span>
                {
                  "Checked whenever one of these alerts fires, against the other alert's latest results. The first notification can only come after both have run again."
                }
              </span>
            </div>
            <div className='react-autoql-combined-alert-note'>
              <Icon type='notification-off' />
              <span>
                {`While this alert is on, ${this.getAlertTitle(first)} and ${this.getAlertTitle(
                  second,
                )} won't notify you separately.`}
              </span>
            </div>
          </>
        )}
      </div>
    )
  }

  renderFooter = (comparison) => {
    const isEditing = !!this.props.currentDataAlert?.id
    const canSave = comparison.status === 'ready' && !!this.getTitleValue().trim() && !this.state.isSaving
    let note = ''
    if (comparison.status === 'incomplete') {
      note = 'Choose both alerts to continue.'
    } else if (comparison.status === 'choose') {
      note = 'Choose what to match on to save it.'
    } else if (comparison.status === 'ready' && !this.getTitleValue().trim()) {
      note = 'Give it a name to save it.'
    }

    return (
      <div className='react-autoql-combined-alert-footer'>
        <div className='react-autoql-combined-alert-footer-message' role={this.state.saveError ? 'alert' : undefined}>
          {this.state.saveError ? (
            <span className='react-autoql-combined-alert-save-error'>
              <Icon type='warning' />
              {this.state.saveError}
            </span>
          ) : (
            note
          )}
        </div>
        <div className='react-autoql-combined-alert-footer-buttons'>
          <Button border={false} onClick={() => this.modalRef?.onClose()}>
            Cancel
          </Button>
          <Button type='primary' loading={this.state.isSaving} disabled={!canSave} onClick={this.onSave}>
            {isEditing ? 'Save changes' : 'Create alert'}
          </Button>
        </div>
      </div>
    )
  }

  render = () => {
    const comparison = this.getComparison()
    const isEditing = !!this.props.currentDataAlert?.id

    return (
      <ErrorBoundary>
        <Modal
          contentClassName='react-autoql-combined-alert-modal'
          bodyClassName='react-autoql-combined-alert-modal-body'
          overlayStyle={{ zIndex: '9998' }}
          title={isEditing ? 'Edit combined alert' : 'Combine two alerts'}
          subtitle='Get one notification when both alerts find the same thing.'
          ref={(r) => (this.modalRef = r)}
          isVisible={this.props.isVisible}
          onClose={this.props.onClose}
          confirmOnClose={this.isDirty()}
          enableBodyScroll
          width='960px'
          height='auto'
          footer={this.renderFooter(comparison)}
          onOpened={this.props.onOpened}
          onClosed={this.props.onClosed}
        >
          {this.props.isVisible && (
            <div className='react-autoql-combined-alert-content'>
              {this.renderBuilder(comparison)}
              {this.renderPreviewPane(comparison)}
            </div>
          )}
        </Modal>
      </ErrorBoundary>
    )
  }
}

export default withTheme(CombinedAlertModal)
