import React from 'react'
import PropTypes from 'prop-types'

import { Icon } from '../../Icon'
import { Popover } from '../../Popover'

// The "⋯" menu on an alert row. A real button that opens a role="menu" of buttons, so it
// works from the keyboard: Enter/Space/ArrowDown open it, arrows move, Escape closes and
// returns focus to the trigger.
export default class AlertActionsMenu extends React.Component {
  static propTypes = {
    alertTitle: PropTypes.string,
    items: PropTypes.arrayOf(
      PropTypes.shape({
        key: PropTypes.string.isRequired,
        label: PropTypes.string.isRequired,
        icon: PropTypes.string,
        danger: PropTypes.bool,
        onSelect: PropTypes.func.isRequired,
      }),
    ),
  }

  static defaultProps = {
    alertTitle: '',
    items: [],
  }

  state = { isOpen: false }

  itemRefs = []

  componentWillUnmount = () => {
    clearTimeout(this.focusTimer)
  }

  open = () => {
    this.setState({ isOpen: true })
    // The menu is portalled by the popover, so wait for it to mount before focusing
    this.focusTimer = setTimeout(() => this.itemRefs[0]?.focus(), 0)
  }

  close = (returnFocus = true) => {
    // After the popover has unmounted, or its teardown takes focus back to <body>
    this.setState({ isOpen: false }, () => {
      if (returnFocus) {
        this.triggerRef?.focus()
      }
    })
  }

  onTriggerClick = (e) => {
    e.stopPropagation()
    if (this.state.isOpen) {
      this.close(false)
    } else {
      this.open()
    }
  }

  onTriggerKeyDown = (e) => {
    if (e.key === 'ArrowDown' && !this.state.isOpen) {
      e.preventDefault()
      this.open()
    }
  }

  onMenuKeyDown = (e) => {
    const items = this.itemRefs.filter(Boolean)
    const index = items.indexOf(document.activeElement)

    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') {
        e.preventDefault()
      }
      this.close(e.key === 'Escape')
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(index + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(index - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  onItemClick = (e, item) => {
    e.stopPropagation()
    this.close(false)
    item.onSelect()
  }

  renderMenu = () => (
    <div
      className='react-autoql-alert-actions-menu'
      role='menu'
      aria-label={`Actions for ${this.props.alertTitle}`}
      onKeyDown={this.onMenuKeyDown}
      onClick={(e) => e.stopPropagation()}
    >
      {this.props.items.map((item, i) => (
        <button
          key={item.key}
          type='button'
          role='menuitem'
          tabIndex={-1}
          ref={(r) => (this.itemRefs[i] = r)}
          className={`react-autoql-alert-actions-menu-item${item.danger ? ' is-danger' : ''}`}
          onClick={(e) => this.onItemClick(e, item)}
        >
          {item.icon && <Icon type={item.icon} />}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  )

  render = () => {
    if (!this.props.items.length) {
      return null
    }

    this.itemRefs = []

    return (
      <Popover
        align='end'
        positions={['bottom', 'top', 'left']}
        padding={4}
        containerClassName='react-autoql-alert-actions-popover'
        content={this.renderMenu()}
        isOpen={this.state.isOpen}
        onClickOutside={() => this.close(false)}
      >
        {/* The popover clones its child to take its ref, so the button sits inside a wrapper to keep its own */}
        <span className='react-autoql-alert-actions-anchor'>
          <button
            type='button'
            ref={(r) => (this.triggerRef = r)}
            className={`react-autoql-alert-actions-btn${this.state.isOpen ? ' is-open' : ''}`}
            aria-label={`Actions for ${this.props.alertTitle}`}
            aria-haspopup='menu'
            aria-expanded={this.state.isOpen}
            onClick={this.onTriggerClick}
            onKeyDown={this.onTriggerKeyDown}
          >
            <Icon type='more-horizontal' />
          </button>
        </span>
      </Popover>
    )
  }
}
