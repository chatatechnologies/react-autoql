import React from 'react'
import { RB } from '../constants'
import { STRINGS } from '../strings'
import { coverContentHeightIn, imageMaxStyle } from '../layout/pageGeometry'
import { paperFontStyle } from '../model/branding'
import { COVER_ID, CoverDetails } from './Cover'

// The cover as the editor's first page (enableCoverAndImages, RW-391): at a page's true size, laid out as it prints,
// over the report's other pages. Its words are typed in where they sit, and its image is chosen, dropped or pasted
// (components/Cover.js); selecting it shows its settings in the side panel. With `enableApproval`, the footer's room is
// kept as it is on the printed cover, where an approved report says who prepared it. `edit` and `template` (a
// template's cover, RW-400) are CoverDetails'.
export const CoverSheet = ({
  report,
  geometry,
  branding,
  selected,
  onSelect,
  enableApproval,
  generated,
  dataAsOf,
  hasData,
  defaults,
  edit,
  template,
}) => {
  const select = () => {
    if (!selected) {
      onSelect(COVER_ID)
    }
  }
  return (
    <div
      className={`${RB}-paper ${RB}-cover-sheet`}
      data-cover-sheet=''
      data-selected={selected || undefined}
      data-orientation={geometry.orientation}
      style={{
        width: `${geometry.widthIn}in`,
        height: `${geometry.heightIn}in`,
        padding: `${geometry.marginIn}in`,
        ...imageMaxStyle(geometry),
        ...paperFontStyle(report.page, branding),
      }}
      role='group'
      aria-label={STRINGS.cover.label}
      // It takes the focus, so an image can be pasted onto it.
      tabIndex={0}
      onMouseDown={select}
      onFocus={select}
      data-test='report-builder-cover-sheet'
    >
      {selected ? <span className={`${RB}-block-tag`}>{STRINGS.cover.label}</span> : null}
      <div
        className={`${RB}-page-content`}
        style={{ height: `${coverContentHeightIn(geometry, { approval: enableApproval })}in` }}
      >
        <CoverDetails
          mode='edit'
          title={report.title}
          branding={branding}
          generated={generated}
          dataAsOf={dataAsOf}
          hasData={hasData}
          cover={report.cover}
          defaults={defaults}
          edit={edit}
          template={!!template}
        />
      </div>
    </div>
  )
}
