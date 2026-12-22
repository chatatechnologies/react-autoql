import React from 'react'
import PropTypes from 'prop-types'

import { Input } from '../../Input'
import { Select } from '../../Select'

// Search plus optional filter selects. Each filter is { key, value, options: [{ value, label }], ariaLabel }.
export default function AlertsToolbar({ search, onSearchChange, filters, onFilterChange, children }) {
  return (
    <div className='react-autoql-alerts-toolbar'>
      <Input
        className='react-autoql-alerts-search'
        icon='search'
        size='small'
        placeholder='Search Alerts'
        aria-label='Search Alerts'
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
      />
      {filters.map((filter) =>
        filter && filter.options?.length > 2 ? (
          <div key={filter.key} className='react-autoql-alerts-filter' aria-label={filter.ariaLabel}>
            {/* Large is 38px, the search input's fixed height, so the row lines up */}
            <Select
              size='large'
              options={filter.options}
              value={filter.value}
              onChange={(value) => onFilterChange(filter.key, value)}
            />
          </div>
        ) : null,
      )}
      {children}
    </div>
  )
}

AlertsToolbar.propTypes = {
  search: PropTypes.string,
  onSearchChange: PropTypes.func,
  filters: PropTypes.arrayOf(PropTypes.shape({})),
  onFilterChange: PropTypes.func,
  children: PropTypes.node,
}

AlertsToolbar.defaultProps = {
  search: '',
  onSearchChange: () => {},
  filters: [],
  onFilterChange: () => {},
  children: null,
}
