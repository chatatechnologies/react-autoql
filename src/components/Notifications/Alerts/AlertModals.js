import React from 'react'
import PropTypes from 'prop-types'

import { DataAlertModal } from '../DataAlertModal'
import { CustomFilteredAlertModal } from '../CompositeAlerts/CustomFilteredAlertModal'
import { CombinedAlertModal } from '../CompositeAlerts/CombinedAlertModal'
import { DataAlertDeleteDialog } from '../DataAlertDeleteDialog'
import { authenticationType } from '../../../props/types'
import { getAlertEditProjectId } from './alertHelpers'

// Hosts the existing alert editors for MyAlerts and BrowseAlerts. Opened through a ref:
//   openEditor(alert, target, step, options)   target from getAlertEditTarget
//   openCustomFiltered(alert)                  new custom filtered alert based on `alert`
//   openDelete(alert)
// An editor needs a token for the alert's own project. When the host passes
// getAuthenticationForProject, it is asked for one (it may return a promise); otherwise
// `authentication` is used.
export default class AlertModals extends React.Component {
  static propTypes = {
    authentication: authenticationType,
    getAuthenticationForProject: PropTypes.func,
    // Custom alerts, offered as base alerts in the combined editor
    customAlerts: PropTypes.arrayOf(PropTypes.shape({})),
    tooltipID: PropTypes.string,
    onChange: PropTypes.func,
    onDelete: PropTypes.func,
    onErrorCallback: PropTypes.func,
    onSuccessAlert: PropTypes.func,
  }

  static defaultProps = {
    getAuthenticationForProject: undefined,
    customAlerts: [],
    tooltipID: undefined,
    onChange: () => {},
    onDelete: () => {},
    onErrorCallback: () => {},
    onSuccessAlert: () => {},
  }

  state = {
    modal: null, // 'edit' | 'customFiltered' | 'combined' | 'delete'
    activeDataAlert: undefined,
    modalAuthentication: undefined,
    startInEditMode: false,
  }

  componentDidMount = () => {
    this._isMounted = true
  }

  componentWillUnmount = () => {
    this._isMounted = false
    clearTimeout(this.stepTimer)
  }

  resolveAuthentication = async (projectId) => {
    const { getAuthenticationForProject, authentication } = this.props
    if (!getAuthenticationForProject || !projectId) {
      return authentication
    }
    return getAuthenticationForProject(projectId)
  }

  // Each open gets a ticket, so a slow token for an earlier click can't open a stale editor
  open = async (modal, activeDataAlert, extraState = {}) => {
    const ticket = (this.ticket = (this.ticket ?? 0) + 1)
    let modalAuthentication
    try {
      modalAuthentication = await this.resolveAuthentication(getAlertEditProjectId(activeDataAlert))
    } catch (error) {
      console.error(error)
      this.props.onErrorCallback(error)
      return false
    }
    if (!this._isMounted || ticket !== this.ticket) {
      return false
    }
    if (!modalAuthentication) {
      this.props.onErrorCallback(new Error('This Alert’s project isn’t available to you.'))
      return false
    }
    this.setState({ modal, activeDataAlert, modalAuthentication, startInEditMode: false, ...extraState })
    return true
  }

  openEditor = async (dataAlert, target, step, { startInEditMode = false } = {}) => {
    if (target === 'combined') {
      return this.open('combined', dataAlert)
    }
    if (target === 'customFiltered') {
      return this.open('customFiltered', dataAlert)
    }
    if (target !== 'edit') {
      return false
    }

    // Jumping to a step is a request to change it, so skip the read-only view
    const opened = await this.open('edit', dataAlert, { startInEditMode: startInEditMode || !!step })
    if (opened && step === 'schedule') {
      this.stepTimer = setTimeout(() => this.editModalRef?.setStep(this.editModalRef?.FREQUENCY_STEP), 0)
    }
    return opened
  }

  openCustomFiltered = (dataAlert) => this.open('customFiltered', dataAlert)

  // Deleting uses the host's own token, as the old pages did
  openDelete = (dataAlert) => {
    this.ticket = (this.ticket ?? 0) + 1
    this.setState({ modal: 'delete', activeDataAlert: dataAlert, modalAuthentication: this.props.authentication })
  }

  close = () => this.setState({ modal: null, modalAuthentication: undefined })

  onSave = () => {
    this.close()
    this.props.onChange()
  }

  // Called once an alert is gone, by the delete dialog or by an editor's own delete
  onDelete = (dataAlertId) => {
    this.close()
    this.props.onDelete(dataAlertId)
    this.props.onChange()
  }

  // The editors report changes that don't close them (e.g. switching an alert on) this way;
  // the old page refetched on every one, so the list never shows stale rows
  onSuccessAlert = (message) => {
    this.props.onSuccessAlert(message)
    this.props.onChange()
  }

  render = () => {
    const { modal, activeDataAlert, modalAuthentication, startInEditMode } = this.state
    if (!modal || !modalAuthentication) {
      return null
    }

    const shared = {
      authentication: modalAuthentication,
      onErrorCallback: this.props.onErrorCallback,
      onSuccessAlert: this.onSuccessAlert,
      tooltipID: this.props.tooltipID,
      currentDataAlert: activeDataAlert,
      onClose: this.close,
      isVisible: true,
    }

    if (modal === 'edit') {
      return (
        <DataAlertModal
          {...shared}
          ref={(r) => (this.editModalRef = r)}
          onSave={this.onSave}
          onDelete={this.onDelete}
          startInEditMode={startInEditMode}
          editView
        />
      )
    }

    if (modal === 'customFiltered') {
      return <CustomFilteredAlertModal {...shared} onSave={this.onSave} onDelete={this.onDelete} editView />
    }

    if (modal === 'combined') {
      return <CombinedAlertModal {...shared} dataAlerts={this.props.customAlerts} onSave={this.onSave} />
    }

    return <DataAlertDeleteDialog {...shared} dataAlertId={activeDataAlert?.id} onDelete={this.onDelete} />
  }
}
