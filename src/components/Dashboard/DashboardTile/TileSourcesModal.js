import React from 'react'
import PropTypes from 'prop-types'
import axios from 'axios'
import { v4 as uuid } from 'uuid'
import { REQUEST_CANCELLED_ERROR } from 'autoql-fe-utils'

import { Button } from '../../Button'
import { Checkbox } from '../../Checkbox'
import { Modal } from '../../Modal'
import { getAnswerStatus, getCombineEdit, isSameCombine } from '../combineEditor'
import { COMBINE_VIEW_LABELS, isDataAnswer, joinWords, projectIdsEqual, projectKey } from '../combineTile'

import './TileSourcesModal.scss'

const NOTHING_TICKED = { ticked: new Set(), answers: {}, addUp: {} }

const SourceRow = ({ source, isTicked, status, hasFailed, onToggle }) => (
  <label className='react-autoql-tile-source'>
    <Checkbox className='react-autoql-tile-source-checkbox' checked={isTicked} onChange={() => onToggle(source)} />
    <span className='react-autoql-tile-source-name'>{source.label}</span>
    <span className={`react-autoql-tile-source-status${hasFailed ? ' failed' : ''}`}>{status}</span>
  </label>
)

SourceRow.propTypes = {
  source: PropTypes.shape({ label: PropTypes.string }).isRequired,
  isTicked: PropTypes.bool,
  status: PropTypes.string,
  hasFailed: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
}

const LineUpEffect = ({ row, onAddUp }) => {
  if (!row.canAddUp) {
    return row.effect
  }
  return (
    <label className='react-autoql-tile-line-up-add'>
      <Checkbox
        className='react-autoql-tile-line-up-add-checkbox'
        aria-label={`Add up ${row.as}`}
        checked={row.isAddedUp}
        onChange={() => onAddUp(row.as, !row.isAddedUp)}
      />
      <span>Add up</span>
    </label>
  )
}

LineUpEffect.propTypes = {
  row: PropTypes.shape({
    as: PropTypes.string,
    effect: PropTypes.string,
    canAddUp: PropTypes.bool,
    isAddedUp: PropTypes.bool,
  }).isRequired,
  onAddUp: PropTypes.func.isRequired,
}

// A row per column on the tile: the column it takes from each source, and what it does
const LineUpTable = ({ labels, rows, labelledBy, onAddUp }) => (
  <div className='react-autoql-tile-line-up-container'>
    <table className='react-autoql-tile-line-up' aria-labelledby={labelledBy}>
      <thead>
        <tr>
          <th scope='col'>On the tile</th>
          {labels.map((label, i) => (
            <th key={`${label}-${i}`} scope='col'>
              {label}
            </th>
          ))}
          <th scope='col' aria-label='What it does' />
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={`${row.as}-${i}`}>
            <th scope='row'>{row.as}</th>
            {row.cells.map((cell) => (
              <td key={projectKey(cell.projectId)}>
                {cell.name}
                {!!cell.type && <span className='react-autoql-tile-line-up-type'>{cell.type}</span>}
              </td>
            ))}
            <td>
              <LineUpEffect row={row} onAddUp={onAddUp} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

LineUpTable.propTypes = {
  labels: PropTypes.arrayOf(PropTypes.string).isRequired,
  rows: PropTypes.arrayOf(PropTypes.shape({ as: PropTypes.string, cells: PropTypes.array })).isRequired,
  labelledBy: PropTypes.string,
  onAddUp: PropTypes.func.isRequired,
}

// The data sources of a dashboard tile (edit mode, with enableCombinedTiles). One ticked source makes a plain tile. Two
// or more make a combined one (combineTile.js): ticking a source asks the tile's question there at once, and the window
// shows how the answers line up, and what can't. The tile runs the requests and applies the choice; until then nothing
// about it changes.
export default class TileSourcesModal extends React.Component {
  static propTypes = {
    isVisible: PropTypes.bool,
    // The sources to choose from (Dashboard's projectSelectList)
    projectSelectList: PropTypes.arrayOf(
      PropTypes.shape({
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
        displayName: PropTypes.string.isRequired,
      }),
    ),
    // What the tile has as the window opens: { query, sources, combine, ownProjectId, answers, clearingNote }. `query`
    // is undefined for a tile with no question yet; `answers` holds the answers it has, by project key.
    getTileSources: PropTypes.func.isRequired,
    // (source, { query, axiosSource }) => Promise of the source's answer to the question
    askSource: PropTypes.func.isRequired,
    // ({ projectId, query, combine, answers, axiosSource }): the tile's own source and its question; with two or more
    // sources, its spec and a promise of each source's answer by project key, with what cancels them
    onApply: PropTypes.func.isRequired,
    onClose: PropTypes.func,
  }

  static defaultProps = {
    isVisible: false,
    projectSelectList: undefined,
    onClose: () => {},
  }

  HEADING_ID = `react-autoql-tile-line-up-${uuid()}`

  // What the tile had when the window opened (getTileSources), and each request made since, by project key
  tile = {}
  asked = {}

  state = NOTHING_TICKED

  componentDidMount = () => {
    this._isMounted = true
    if (this.props.isVisible) {
      this.open()
    }
  }

  componentDidUpdate = (prevProps) => {
    if (this.props.isVisible && !prevProps.isVisible) {
      this.open()
    }
    if (!this.props.isVisible && prevProps.isVisible) {
      this.stopAsking()
      this.setState(NOTHING_TICKED)
    }
  }

  componentWillUnmount = () => {
    this._isMounted = false
    this.stopAsking()
  }

  open = () => {
    this.tile = this.props.getTileSources()
    this.axiosSource = axios.CancelToken?.source()
    this.asked = {}
    this.setState(
      {
        ticked: new Set(this.tile.sources.map((source) => projectKey(source.projectId))),
        answers: this.tile.answers,
        addUp: {},
      },
      this.askTicked,
    )
  }

  stopAsking = () => {
    this.axiosSource?.cancel(REQUEST_CANCELLED_ERROR)
    this.axiosSource = undefined
    this.asked = {}
  }

  // The sources to choose from: the listed ones, by the name the tile has for them if it has one, then any other named
  // source the tile is on, so it can be unticked
  getSources = () => {
    const sources = new Map()
    const add = ({ projectId, label }) => {
      const key = projectKey(projectId)
      const listed = sources.get(key)
      if (label || listed) {
        sources.set(key, { projectId: listed?.projectId ?? projectId, label: label || listed.label })
      }
    }
    this.props.projectSelectList?.forEach(({ projectId, displayName }) => add({ projectId, label: displayName }))
    this.tile.sources?.forEach(add)
    return [...sources.values()]
  }

  getTickedSources = () => this.getSources().filter((source) => this.state.ticked.has(projectKey(source.projectId)))

  // The source the tile runs as its own query: the one it has while that stays ticked, else the first one ticked
  getOwnProjectId = (sources) =>
    (sources.find((source) => projectIdsEqual(source.projectId, this.tile.ownProjectId)) ?? sources[0])?.projectId

  // Asks the question on each ticked source that hasn't been asked, once there are two answers to line up
  askTicked = () => {
    const sources = this.getTickedSources()
    if (!this.tile.query || sources.length < 2) {
      return
    }
    sources.forEach((source) => {
      const key = projectKey(source.projectId)
      if (!(key in this.state.answers) && !this.asked[key]) {
        this.ask(source, key)
      }
    })
  }

  ask = (source, key) => {
    const { asked, axiosSource } = this
    // A failure is an answer too: it says why there is none
    asked[key] = this.props
      .askSource(source, { query: this.tile.query, axiosSource })
      .catch((error) => error?.response ?? error)
    asked[key].then((response) => {
      // The window may have closed since, or opened again
      if (this._isMounted && asked === this.asked) {
        this.setState(({ answers }) => ({ answers: { ...answers, [key]: response } }))
      }
    })
  }

  hasFailed = (key) => key in this.state.answers && !isDataAnswer(this.state.answers[key])

  // A source that failed is asked again when it's ticked again. Any other keeps its answer.
  toggleSource = (source) => {
    const key = projectKey(source.projectId)
    const ticked = new Set(this.state.ticked)
    const answers = { ...this.state.answers }
    if (ticked.delete(key)) {
      if (this.hasFailed(key)) {
        delete this.asked[key]
        delete answers[key]
      }
    } else {
      ticked.add(key)
    }
    this.setState({ ticked, answers }, this.askTicked)
  }

  toggleAddUp = (as, isAddedUp) => {
    this.setState(({ addUp }) => ({ addUp: { ...addUp, [as]: isAddedUp } }))
  }

  // What the ticked sources come to: the spec to save, how the answers line up, and whether it can be applied
  getChoice = () => {
    const { combine: saved, query, clearingNote } = this.tile
    const { answers, addUp } = this.state
    const sources = this.getTickedSources()
    const ownProjectId = this.getOwnProjectId(sources)

    if (sources.length < 2) {
      const isChanged = !!sources.length && (!!saved || !projectIdsEqual(ownProjectId, this.tile.ownProjectId))
      return {
        sources,
        ownProjectId,
        waiting: [],
        canApply: isChanged,
        hint: sources.length ? 'One source: the tile works as it does today' : 'Tick at least one source',
        // A plain tile keeps its settings when it moves to another source, as it always has
        clearingNote: isChanged && saved ? clearingNote : undefined,
      }
    }

    const waiting = query ? sources.filter((source) => !(projectKey(source.projectId) in answers)) : []
    const edit = getCombineEdit({ saved, sources, answers, ownProjectId, addUp })
    const isChanged = !isSameCombine(edit.combine, saved)
    return {
      sources,
      ownProjectId,
      waiting,
      // The tile's own source sets the names on the tile, so nothing is lined up before it answers
      edit: waiting.some((source) => projectIdsEqual(source.projectId, ownProjectId)) ? undefined : edit,
      combine: edit.combine,
      canApply: isChanged && !edit.hasMismatch,
      hint: this.getCombineHint({ waiting, edit, isChanged }),
      clearingNote: isChanged ? clearingNote : undefined,
    }
  }

  getCombineHint = ({ waiting, edit, isChanged }) => {
    if (waiting.length) {
      return `${joinWords(waiting.map((source) => source.label))} ${
        waiting.length === 1 ? 'is' : 'are'
      } still answering`
    }
    return isChanged && !edit.hasMismatch && edit.opensOn ? `Opens on ${COMBINE_VIEW_LABELS[edit.opensOn]}` : ''
  }

  onApply = () => {
    const { sources, ownProjectId, combine, canApply } = this.getChoice()
    const { query } = this.tile
    if (!canApply) {
      return
    }
    if (!combine) {
      this.props.onApply({ projectId: ownProjectId, query })
      return
    }
    const answers = {}
    sources.forEach(({ projectId }) => {
      const key = projectKey(projectId)
      const answer = key in this.state.answers ? Promise.resolve(this.state.answers[key]) : this.asked[key]
      if (answer) {
        answers[key] = answer
      }
    })
    // The tile waits for the answers still on their way, and cancels them from now on
    const { axiosSource } = this
    this.axiosSource = undefined
    this.props.onApply({ projectId: ownProjectId, query, combine, answers, axiosSource })
  }

  // What a ticked source's row says about its answer
  getStatus = (key, { waiting }) => {
    if (!this.state.ticked.has(key)) {
      return ''
    }
    if (key in this.state.answers) {
      return getAnswerStatus(this.state.answers[key])
    }
    return waiting.some((source) => projectKey(source.projectId) === key) ? 'Asking…' : ''
  }

  renderLineUp = ({ sources, edit, clearingNote }) => {
    const hasNoQuestion = sources.length > 1 && !this.tile.query
    return (
      <div aria-live='polite'>
        {!!edit?.rows.length && (
          <>
            <h3 id={this.HEADING_ID} className='react-autoql-tile-line-up-heading'>
              How the answers line up
            </h3>
            <LineUpTable
              labels={edit.labels}
              rows={edit.rows}
              labelledBy={this.HEADING_ID}
              onAddUp={this.toggleAddUp}
            />
          </>
        )}
        {edit?.warnings.map((warning) => (
          <p key={warning} className='react-autoql-tile-sources-note warning'>
            {warning}
          </p>
        ))}
        {hasNoQuestion && (
          <p className='react-autoql-tile-sources-note'>
            This tile has no question yet. Once it has one, this shows how the answers line up.
          </p>
        )}
        {!!clearingNote && <p className='react-autoql-tile-sources-note'>{clearingNote}</p>}
      </div>
    )
  }

  renderBody = (choice) => (
    <div className='react-autoql-tile-sources' data-test='react-autoql-tile-sources'>
      <div role='group' aria-label='Data sources'>
        {this.getSources().map((source) => {
          const key = projectKey(source.projectId)
          const isTicked = this.state.ticked.has(key)
          return (
            <SourceRow
              key={key}
              source={source}
              isTicked={isTicked}
              status={this.getStatus(key, choice)}
              hasFailed={isTicked && this.hasFailed(key)}
              onToggle={this.toggleSource}
            />
          )
        })}
      </div>
      {this.renderLineUp(choice)}
    </div>
  )

  renderFooter = ({ hint, canApply }) => (
    <div className='react-autoql-tile-sources-footer'>
      <span className='react-autoql-tile-sources-hint' role='status'>
        {hint}
      </span>
      <Button type='default' border={false} onClick={this.props.onClose}>
        Cancel
      </Button>
      <Button type='primary' disabled={!canApply} onClick={this.onApply}>
        Apply
      </Button>
    </div>
  )

  render = () => {
    // The body goes with the window: while it fades out, Modal goes on showing what it showed last
    const choice = this.props.isVisible ? this.getChoice() : undefined
    return (
      <Modal
        isVisible={this.props.isVisible}
        contentClassName='react-autoql-tile-sources-modal'
        title='Data sources'
        subtitle='Tick two or more to combine their answers in this tile.'
        width='560px'
        enableBodyScroll
        closeOnEscape
        onClose={this.props.onClose}
        footer={choice && this.renderFooter(choice)}
      >
        {choice && this.renderBody(choice)}
      </Modal>
    )
  }
}
