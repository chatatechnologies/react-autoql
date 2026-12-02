import React from 'react'
import PropTypes from 'prop-types'
import { Button } from '../Button'
import { Menu, MenuItem } from '../Menu'
import { Popover } from '../Popover'
import { ErrorBoundary } from '../../containers/ErrorHOC'
import { ConfirmModal } from '../ConfirmModal'
import { Modal } from '../Modal'
import { Input } from '../Input'
import { Icon } from '../Icon'
import { Tooltip } from '../Tooltip'
import FilterAutocomplete from './DashboardFilterAutocomplete'
import { Chip } from '../Chip'
import DashboardSlicer from './DashboardSlicer'
import SlicerChip from './SlicerChip'

import './DashboardToolbar.scss'

export class DashboardToolbarWithoutRef extends React.Component {
  constructor(props) {
    super(props)

    this.dashboardSlicingFeatureToggle = false
  }

  static propTypes = {
    onSaveClick: PropTypes.func,
    onCancelClick: PropTypes.func,
    onDeleteClick: PropTypes.func,
    onEditClick: PropTypes.func,
    onRefreshClick: PropTypes.func,
    onAddTileClick: PropTypes.func,
    onUndoClick: PropTypes.func,
    onRedoClick: PropTypes.func,
    onRenameClick: PropTypes.func,
    onDownloadClick: PropTypes.func,
    onSlicerChange: PropTypes.func,
    onRemoveSlicer: PropTypes.func,
    tooltipID: PropTypes.string,
    title: PropTypes.string,
    refreshInterval: PropTypes.number,
    enableAutoRefresh: PropTypes.bool,
    dashboardId: PropTypes.string,
    authentication: PropTypes.shape({}),
    context: PropTypes.string,
    slicerSuggestion: PropTypes.string,
    enableSlicers: PropTypes.bool,
    isDashboardFullyExecuted: PropTypes.bool,
    isProjectDashboard: PropTypes.bool,
    hasTiles: PropTypes.bool,
    hasDirtyTiles: PropTypes.bool,
    hasFailedTiles: PropTypes.bool,
    slicers: PropTypes.arrayOf(PropTypes.shape({})),
  }

  static defaultProps = {
    onSaveClick: () => {},
    onCancelClick: () => {},
    onDeleteClick: () => {},
    onEditClick: () => {},
    onRefreshClick: () => {},
    onAddTileClick: () => {},
    onUndoClick: () => {},
    onRedoClick: () => {},
    onRenameClick: () => {},
    onDownloadClick: () => {},
    onSlicerChange: () => {},
    onRemoveSlicer: () => {},
    tooltipID: undefined,
    title: 'Untitled Dashboard',
    refreshInterval: 60,
    enableAutoRefresh: false,
    dashboardId: undefined,
    authentication: undefined,
    context: undefined,
    enableSlicers: false,
    value: null,
    slicerSuggestion: undefined,
    isDashboardFullyExecuted: false,
    hasTiles: false,
    hasDirtyTiles: false,
    hasFailedTiles: false,
    slicers: [],
  }

  state = {
    isOptionsMenuOpen: false,
    isConfirmCloseModalOpen: false,
    isRenameModalOpen: false,
    dashboardFilters: [],
    dashboardName: '',
  }

  handleSlicerChange = (slicer) => {
    // Notify parent to add slicer to array
    if (slicer) {
      this.props.onSlicerChange(slicer)
    }
  }

  handleRemoveSlicer = (slicerToRemove) => {
    // Notify parent to remove slicer from array
    this.props.onRemoveSlicer(slicerToRemove)
  }


  componentDidUpdate = (prevProps, prevState) => {
    if (!prevState.isRenameModalOpen && this.state.isRenameModalOpen) {
      requestAnimationFrame(() => {
        this.inputRef?.focus()
      })
    } else if (prevState.isRenameModalOpen && !this.state.isRenameModalOpen) {
      this.setState({ dashboardName: '' })
    }

    if (this.state.dashboardFilters?.length !== prevState.dashboardFilters?.length) {
      // TODO: Apply filters to dashboard once API changes are complete
    }
  }

  handleDashboardRename = () => {
    this.props.onRenameClick(this.state.dashboardName)
    this.setState({ isRenameModalOpen: false })
  }

  formatRefreshInterval = () => {
    const { refreshInterval } = this.props
    const totalMinutes = Math.floor(refreshInterval / 60)

    if (totalMinutes >= 60) {
      // Handle hours (60 minutes = 1 hour)
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60

      if (minutes === 0) {
        return `${hours} ${hours === 1 ? 'hr' : 'hrs'}`
      } else {
        return `${hours} ${hours === 1 ? 'hr' : 'hrs'} ${minutes} ${minutes === 1 ? 'min' : 'mins'}`
      }
    } else {
      // Minutes only (minimum is 1 minute)
      return `${totalMinutes} ${totalMinutes === 1 ? 'min' : 'mins'}`
    }
  }

  getRefreshButtonTooltip = () => {
    const { refreshInterval, enableAutoRefresh } = this.props
    if (!refreshInterval || !enableAutoRefresh) {
      return 'Refresh Dashboard Data'
    }
    return `Click to refresh now. Dashboard auto-refreshes every ${this.formatRefreshInterval()}.`
  }

  optionsMenu = () => {
    return (
      <Menu>
        {this.props.isEditable && (
          <MenuItem
            title='Edit Dashboard'
            icon='edit'
            onClick={() => {
              this.props.onEditClick()
              this.setState({ isOptionsMenuOpen: false })
            }}
          />
        )}
        {!this.props.isProjectDashboard && (
          <MenuItem
            title='Export Snapshot (.aqldash)'
            icon='download'
            disabled={!this.props.isDashboardFullyExecuted}
            tooltip={
              !this.props.isDashboardFullyExecuted
                ? 'All tiles must complete successfully with data before you can export.'
                : undefined
            }
            tooltipID={this.props.tooltipID}
            onClick={() => {
              this.props.onDownloadClick()
              this.setState({ isOptionsMenuOpen: false })
            }}
          />
        )}
        {this.props.isEditable && (
          <MenuItem
            title='Delete Dashboard'
            icon='trash'
            style={{ color: 'var(--react-autoql-danger-color)' }}
            onClick={() => {
              this.setState({ isOptionsMenuOpen: false, isConfirmDeleteModalVisible: true })
            }}
          />
        )}
      </Menu>
    )
  }

  removeFilter = (filterToRemove) => {
    this.setState((prevState) => ({
      dashboardFilters: prevState.dashboardFilters.filter((f) => f.keyword !== filterToRemove.keyword),
    }))
  }

  renderFilterInput = () => {
    return (
      <FilterAutocomplete
        authentication={this.props.authentication}
        onSelect={(selected) => {
          const filterExists = this.state.dashboardFilters.find((filter) => filter.keyword === selected.keyword)
          if (!filterExists) {
            this.setState({ dashboardFilters: [...this.state.dashboardFilters, selected] })
          }
        }}
      />
    )
  }

  renderFilterList = () => {
    return (
      <div>
        {this.state.dashboardFilters?.length ? <span>Filters: </span> : null}
        {this.state.dashboardFilters?.map((filter, i) => {
          const displayName = filter.format_txt ?? filter.keyword

          let displayNameType = ''
          if (filter.show_message) {
            displayNameType = `(${filter.show_message})`
          }

          return (
            <Chip key={filter.keyword} onDelete={() => this.removeFilter(filter)}>
              <span>
                <strong>{displayName}</strong> <em>{displayNameType}</em>
              </span>
            </Chip>
          )
        })}
      </div>
    )
  }

  renderRenameModal = () => {
    return (
      <Modal
        isVisible={this.state.isRenameModalOpen}
        onClose={() => this.setState({ isRenameModalOpen: false })}
        onConfirm={this.handleDashboardRename}
        title='Rename Dashboard'
        enableBodyScroll={false}
        width='400px'
        confirmText='Save'
        confirmDisabled={!this.state.dashboardName}
      >
        <Input
          fullWidth
          ref={(r) => (this.inputRef = r)}
          placeholder='Dashboard Name'
          value={this.state.dashboardName}
          label='Enter a new name for the dashboard'
          onChange={(e) => this.setState({ dashboardName: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              this.handleDashboardRename()
            }
          }}
        />
      </Modal>
    )
  }

  render = () => {
    return (
      <ErrorBoundary>
        <div
          className={`react-autoql-dashboard-toolbar-container
            ${this.props.isEditing ? 'react-autoql-dashboard-toolbar-container-editing' : ''}`}
        >
          <div className='react-autoql-dashboard-title-and-tools-container'>
            <div className='react-autoql-dashboard-title-container'>
              <div>{this.props.title}</div>
              {this.props.isEditable ? (
                <Button
                  className='react-autoql-dashboard-rename-btn'
                  iconOnly
                  icon='edit'
                  border={false}
                  tooltip='Rename Dashboard'
                  tooltipID={this.props.tooltipID}
                  onClick={() => {
                    this.setState({ isRenameModalOpen: true })
                  }}
                />
              ) : (
                <Icon
                  type='info'
                  info
                  tooltip='This Dashboard is static and cannot be edited or removed.'
                  tooltipID={this.props.tooltipID}
                  style={{ marginBottom: '3px', marginLeft: '10px' }}
                />
              )}
            </div>
            <div className='react-autoql-dashboard-title-tools-container'>
              {this.dashboardSlicingFeatureToggle && !this.props.isEditing && this.renderFilterInput()}
              {!this.props.isEditing ? (
                <>
                  {this.props.hasTiles && (
                    <Button
                      iconOnly
                      icon='refresh'
                      border={false}
                      tooltip={this.getRefreshButtonTooltip()}
                      tooltipID={this.props.tooltipID}
                      onClick={this.props.onRefreshClick}
                    />
                  )}
                </>
              ) : (
                <div className='react-autoql-dashboard-edit-toolbar-container-right'>
                  <Button
                    border={false}
                    tooltip='Close without saving'
                    tooltipID={this.props.tooltipID}
                    onClick={() => this.setState({ isConfirmCloseModalOpen: true })}
                  >
                    Cancel
                  </Button>
                  <Button
                    type='primary'
                    icon='save'
                    tooltip={
                      this.props.hasDirtyTiles || this.props.hasFailedTiles
                        ? 'Re-execute all queries before saving'
                        : 'Save and close'
                    }
                    tooltipID={this.props.tooltipID}
                    disabled={this.props.hasDirtyTiles || this.props.hasFailedTiles}
                    onClick={this.props.onSaveClick}
                  >
                    Save
                  </Button>
                </div>
              )}
              {!this.props.isEditing && (() => {
                const hasAvailableOptions = !!(
                  this.props.isEditable ||
                  (this.props.isDashboardFullyExecuted && !this.props.isProjectDashboard)
                )

                if (!hasAvailableOptions) return null

                return (
                  <Popover
                    align='end'
                    positions={['bottom', 'left', 'top', 'right']}
                    padding={0}
                    content={this.optionsMenu()}
                    isOpen={this.state.isOptionsMenuOpen}
                    onClickOutside={() => this.setState({ isOptionsMenuOpen: false })}
                  >
                    <Button
                      iconOnly
                      icon='more-vertical'
                      border={false}
                      tooltip='Options'
                      tooltipID={this.props.tooltipID}
                      onClick={() => this.setState({ isOptionsMenuOpen: true })}
                    />
                  </Popover>
                )
              })()}
            </div>
          </div>
          {this.dashboardSlicingFeatureToggle && this.renderFilterList()}

          {this.props.isEditing ? (
            <div className='react-autoql-dashboard-edit-toolbar-container'>
              <div className='react-autoql-dashboard-edit-toolbar-container-left'>
                <Button
                  iconOnly
                  icon='undo'
                  border={false}
                  tooltip='Undo'
                  tooltipID={this.props.tooltipID}
                  onClick={this.props.onUndoClick}
                />
                <Button
                  iconOnly
                  icon='redo'
                  border={false}
                  tooltip='Redo'
                  tooltipID={this.props.tooltipID}
                  onClick={this.props.onRedoClick}
                />
                <hr className='react-autoql-horizontal-divider' />
                <Button
                  icon='plus'
                  border={false}
                  tooltip='Add Tile'
                  tooltipID={this.props.tooltipID}
                  onClick={this.props.onAddTileClick}
                >
                  Add Tile
                </Button>
                {this.props.hasTiles && (
                  <>
                    <hr className='react-autoql-horizontal-divider' />
                    <Button
                      iconOnly
                      icon='refresh'
                      border={false}
                      tooltip='Refresh all tiles'
                      tooltipID={this.props.tooltipID}
                      onClick={this.props.onEditRefreshClick}
                    />
                  </>
                )}
              </div>
              <div className='react-autoql-dashboard-edit-toolbar-container-right'>
                {this.dashboardSlicingFeatureToggle && this.renderFilterInput()}
              </div>
            </div>
          ) : null}
          {this.props.hasTiles && this.props.enableSlicers && (
            <div className='react-autoql-dashboard-slicer-container'>
              <DashboardSlicer
                authentication={this.props.authentication}
                context={this.props.context}
                value={null}
                onChange={this.handleSlicerChange}
                placeholder='Select a slicer...'
                dashboardId={this.props.dashboardId}
                slicerSuggestion={this.props.slicerSuggestion}
              />
              {this.props.slicers && this.props.slicers.length > 0 && (
                <div className='react-autoql-dashboard-slicer-chips-container'>
                  {this.props.slicers.map((slicer, index) => (
                    <SlicerChip
                      key={`${slicer.key || slicer.canonical_key || index}-${slicer.value || ''}`}
                      slicer={slicer}
                      onDelete={() => this.handleRemoveSlicer(slicer)}
                      tooltipID={this.props.tooltipID}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <ConfirmModal
          isVisible={this.state.isConfirmCloseModalOpen}
          onClose={() => this.setState({ isConfirmCloseModalOpen: false })}
          confirmText='Discard Changes'
          onConfirm={() => {
            this.props.onCancelClick()
            this.setState({ isConfirmCloseModalOpen: false })
          }}
        >
          <h3 style={{ fontSize: '1rem', fontWeight: 600, margin: '0 0 0.5rem 0' }}>Are you sure you want to leave?</h3>
          <p style={{ fontSize: '0.9375rem', margin: 0 }}>Any unsaved changes will be lost.</p>
        </ConfirmModal>
        <ConfirmModal
          isVisible={this.state.isConfirmDeleteModalVisible}
          onClose={() => this.setState({ isConfirmDeleteModalVisible: false })}
          confirmText={this.props.isProjectDashboard ? 'Delete for everyone' : 'Delete Dashboard'}
          onConfirm={() => {
            this.props.onDeleteClick()
            this.setState({ isConfirmDeleteModalVisible: false })
          }}
        >
          {this.props.isProjectDashboard ? (
            // A project Dashboard is shared: deleting it takes it away from everyone who can see it, so say so.
            <>
              <h3 style={{ fontSize: '1rem', fontWeight: 600, margin: '0 0 0.5rem 0' }}>
                Delete this Dashboard for everyone?
              </h3>
              <p style={{ fontSize: '0.9375rem', margin: 0 }}>
                It’s a shared Dashboard, so deleting it removes it for everyone who can see it, along with all its
                Tiles. This can’t be undone.
              </p>
            </>
          ) : (
            <>
              <h3 style={{ fontSize: '1rem', fontWeight: 600, margin: '0 0 0.5rem 0' }}>
                Are you sure you want to delete this Dashboard?
              </h3>
              <p style={{ fontSize: '0.9375rem', margin: 0 }}>
                This will permanently delete this Dashboard and all Tiles housed within it. This action cannot be
                undone. Do you wish to continue?
              </p>
            </>
          )}
        </ConfirmModal>
        {this.renderRenameModal()}
        <Tooltip tooltipId={this.props.tooltipID} positionStrategy='fixed' />
      </ErrorBoundary>
    )
  }
}

export default React.forwardRef((props, ref) => <DashboardToolbarWithoutRef innerRef={ref} {...props} />)
