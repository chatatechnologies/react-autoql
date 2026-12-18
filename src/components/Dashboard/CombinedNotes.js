import React from 'react'
import PropTypes from 'prop-types'

// What a combined answer leaves out, and why (combineTile.js data.combined.notes): under a combined tile, and in the
// drilldown window of one. A note said twice is shown once.
export default function CombinedNotes({ notes, className }) {
  const shown = [...new Set((notes ?? []).filter(Boolean))]
  if (!shown.length) {
    return null
  }
  return (
    <div className={`dashboard-tile-combine-notes${className ? ` ${className}` : ''}`} role='status'>
      {shown.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  )
}

CombinedNotes.propTypes = {
  notes: PropTypes.arrayOf(PropTypes.string),
  className: PropTypes.string,
}
