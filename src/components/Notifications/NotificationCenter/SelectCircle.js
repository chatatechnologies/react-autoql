import React from 'react'
import PropTypes from 'prop-types'

import { Icon } from '../../Icon'

// A small round check for select mode. Purely visual: the row or button around it is the control.
const SelectCircle = ({ checked, indeterminate }) => (
  <span
    className={`react-autoql-notifications-select-circle${checked ? ' is-checked' : ''}${
      indeterminate && !checked ? ' is-indeterminate' : ''
    }`}
    aria-hidden='true'
  >
    {checked && <Icon type='check' />}
  </span>
)

SelectCircle.propTypes = {
  checked: PropTypes.bool,
  indeterminate: PropTypes.bool,
}

SelectCircle.defaultProps = {
  checked: false,
  indeterminate: false,
}

export default SelectCircle
