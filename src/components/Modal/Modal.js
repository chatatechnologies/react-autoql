import React from 'react'
import PropTypes from 'prop-types'
import ReactModal from 'react-modal'
import { isMobile } from 'react-device-detect'
import { deepEqual } from 'autoql-fe-utils'

import { Button } from '../Button'
import { Icon } from '../Icon'
import { ConfirmModal } from '../ConfirmModal'
import ErrorBoundary from '../../containers/ErrorHOC/ErrorHOC'

import './Modal.scss'

class Modal extends React.Component {
  static propTypes = {
    title: PropTypes.oneOfType([PropTypes.element, PropTypes.string]),
    titleIcon: PropTypes.oneOfType([PropTypes.element, PropTypes.instanceOf(Icon)]),
    subtitle: PropTypes.string,
    isVisible: PropTypes.bool,
    onClose: PropTypes.func,
    onConfirm: PropTypes.func,
    width: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    height: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    showCancelButton: PropTypes.bool,
    showFooter: PropTypes.bool,
    enableBodyScroll: PropTypes.bool,
    confirmLoading: PropTypes.bool,
    confirmText: PropTypes.string,
    confirmDisabled: PropTypes.bool,
    footer: PropTypes.element,
    headerAction: PropTypes.element,
    confirmOnClose: PropTypes.bool,
    // Whether the Escape key closes it, as its close button does
    closeOnEscape: PropTypes.bool,
    shouldRender: PropTypes.bool,
    onOpened: PropTypes.func,
    onClosed: PropTypes.func,
    className: PropTypes.string,
    contentClassName: PropTypes.string,
    bodyClassName: PropTypes.string,
    style: PropTypes.object,
    overlayStyle: PropTypes.object,
    children: PropTypes.node,
  }

  static defaultProps = {
    title: '',
    titleIcon: undefined,
    subtitle: '',
    isVisible: false,
    width: '80vw',
    height: undefined,
    showCancelButton: true,
    enableBodyScroll: false,
    showFooter: true,
    confirmLoading: false,
    confirmText: undefined,
    footer: undefined,
    headerAction: undefined,
    confirmDisabled: false,
    confirmOnClose: false,
    closeOnEscape: false,
    shouldRender: true,
    onClose: () => {},
    onConfirm: () => {},
    onOpened: () => {},
    onClosed: () => {},
  }

  state = {
    isConfirmCloseModalVisible: false,
  }

  shouldComponentUpdate = (nextProps, nextState) => {
    if (!nextProps.shouldRender && !this.props.shouldRender) {
      return false
    }

    return !deepEqual(this.props, nextProps) || !deepEqual(this.state, nextState)
  }

  componentDidMount = () => {
    this.rememberOpenProps()
  }

  componentDidUpdate = (prevProps) => {
    this.rememberOpenProps()

    if (this.props.isVisible && !prevProps.isVisible) {
      this.props.onOpened()
    }

    if (!this.props.isVisible && prevProps.isVisible) {
      this.props.onClosed()
    }
  }

  // react-modal keeps the window on screen for closeTimeoutMS after isVisible turns
  // false, so it can fade out. For that fade, the window keeps showing what it showed
  // when it was last open. A parent that renders its body only while it's visible (to
  // skip the work while closed), or that clears what the window shows as it closes,
  // would otherwise make the window collapse or change as it fades.
  rememberOpenProps = () => {
    if (this.props.isVisible) {
      this.openProps = this.props
    }
  }

  forgetOpenProps = () => {
    this.openProps = undefined
  }

  getShownProps = () => (this.props.isVisible || !this.openProps ? this.props : this.openProps)

  onClose = (deleteFromPortal = true) => {
    if (this.props.confirmOnClose && deleteFromPortal) {
      this.setState({ isConfirmCloseModalVisible: true })
    } else {
      this.props.onClose()
    }
  }

  renderFooter = (shown) => {
    if (shown.footer) {
      return shown.footer
    }

    return (
      <div className='modal-footer-button-container right'>
        {shown.showCancelButton && (
          <Button type='default' onClick={this.onClose} border={false}>
            Cancel
          </Button>
        )}
        <Button
          type='primary'
          onClick={shown.onConfirm}
          loading={shown.confirmLoading}
          disabled={shown.confirmDisabled}
        >
          {shown.confirmText || 'Ok'}
        </Button>
      </div>
    )
  }

  render = () => {
    const shown = this.getShownProps()

    return (
      <ErrorBoundary>
        <ReactModal
          ref={(r) => (this.ref = r)}
          isOpen={this.props.isVisible}
          onRequestClose={this.props.closeOnEscape ? () => this.onClose() : undefined}
          // A click outside the window never closes it. With no onRequestClose, react-modal only takes the focus back.
          shouldCloseOnOverlayClick={!this.props.closeOnEscape}
          onAfterClose={this.forgetOpenProps}
          className={`${isMobile ? 'react-autoql-modal-mobile' : 'react-autoql-modal'}${
            shown.contentClassName ? ` ${shown.contentClassName}` : ''
          }`}
          bodyOpenClassName={`react-autoql-modal-container${this.props.className ? ` ${this.props.className}` : ''}`}
          ariaHideApp={false}
          contentLocation={{ top: 0, left: 0 }}
          closeTimeoutMS={200}
          data-test='react-autoql-modal'
          style={{
            content: {
              ...shown.style,
              width: shown.width,
              height: shown.height,
            },
            overlay: { ...shown.overlayStyle },
          }}
        >
          <div
            className={`react-autoql-modal-content${isMobile ? ' react-autoql-modal-content-mobile' : ''}`}
            ref={(r) => (this.modalContent = r)}
            onClick={(e) => e.stopPropagation()}
          >
            <div className='react-autoql-modal-header'>
              <div className='react-autoql-modal-header-title-container'>
                <div className='react-autoql-modal-header-title'>
                  {shown.titleIcon}{' '}
                  {/* The text gets an element of its own so the ellipsis has
                      something to hang on: text sitting directly in this flex row
                      can only be clipped mid-word. Drilldown modals title
                      themselves with the whole query and the alert details modal
                      with the alert name, so on a narrow screen that clip used to
                      lose most of it - hence the tooltip too. */}
                  <span
                    className='react-autoql-modal-header-title-text'
                    title={typeof shown.title === 'string' ? shown.title : undefined}
                  >
                    {shown.title}
                  </span>
                </div>
                <div className='react-autoql-modal-header-subtitle'>{shown.subtitle}</div>
              </div>
              {!!shown.headerAction && <div className='react-autoql-modal-header-action'>{shown.headerAction}</div>}
              <Icon type='close' className='react-autoql-modal-close-btn' onClick={this.onClose} />
            </div>
            <div
              className={`react-autoql-modal-body ${shown.bodyClassName ?? ''}`}
              style={{
                overflow: shown.enableBodyScroll ? 'auto' : 'hidden',
              }}
            >
              {shown.children}
            </div>
            {shown.showFooter && <div className='react-autoql-modal-footer'>{this.renderFooter(shown)}</div>}
          </div>
        </ReactModal>
        {!!this.props.confirmOnClose && (
          <ConfirmModal
            isVisible={this.state.isConfirmCloseModalVisible}
            onClose={() => this.setState({ isConfirmCloseModalVisible: false })}
            confirmText='Discard Changes'
            onConfirm={() => {
              this.props.onClose()
              this.setState({ isConfirmCloseModalVisible: false })
            }}
          >
            <h3 style={{ fontSize: '1rem', fontWeight: 600, margin: '0 0 0.5rem 0' }}>
              Are you sure you want to leave this page?
            </h3>
            <p style={{ fontSize: '0.9375rem', margin: 0 }}>All unsaved changes will be lost.</p>
          </ConfirmModal>
        )}
      </ErrorBoundary>
    )
  }
}

export default Modal
