import React from 'react'
import { RB } from '../../constants'
import { STRINGS } from '../../strings'
import { BrandMark, dataAgeText } from '../PageFurniture'
import { CoverDetails } from '../Cover'

// The cover has no running header or footer. The table of contents gets a page of its own after it. A report with a
// filter lock says under its title what it's for. With `details` (the builder's enableCoverAndImages, or a report that
// has a cover of its own), it's the cover RW-391 adds (components/Cover.js), with its hero image and its lines:
// `cover` is the report's, `defaults` what its lines say until they're typed over, and `template` that it's a
// template's (RW-400).

export const CoverPage = ({ details = false, cover, defaults, template = false, ...rest }) =>
  details ? <CoverDetails cover={cover} defaults={defaults} template={template} {...rest} /> : <PlainCover {...rest} />

const PlainCover = ({ title, lock, branding, generated, dataAsOf, hasData }) => (
  <div className={`${RB}-cover`} data-brand-position={branding?.position || undefined}>
    <BrandMark branding={branding} size='large' />
    <div className={`${RB}-cover-middle`}>
      <div className={`${RB}-cover-title`} role='heading' aria-level={1}>
        {title || STRINGS.untitled}
      </div>
      {lock ? (
        <div className={`${RB}-cover-lock`} data-test='report-cover-lock'>
          {lock}
        </div>
      ) : null}
      <div className={`${RB}-cover-sub`}>{dataAgeText({ dataAsOf, hasData })}</div>
    </div>
    <div className={`${RB}-cover-foot`}>
      <span>{generated ? `${STRINGS.preview.generated} ${generated}` : ''}</span>
      <span>{branding?.name || ''}</span>
    </div>
  </div>
)

// A heading's lines, as one line of the contents.
const oneLine = (text) => (text || '').replace(/\s*\n\s*/g, ' ')

// entries: [{ id, text, level, page }] — page is the printed page number.
export const TableOfContents = ({ entries }) => (
  <nav className={`${RB}-toc`} aria-label={STRINGS.preview.contents}>
    <div className={`${RB}-toc-title`}>{STRINGS.preview.contents}</div>
    {entries.map((entry) => (
      <div key={entry.id} className={`${RB}-toc-entry`} data-level={entry.level}>
        <span>{oneLine(entry.text)}</span>
        <i aria-hidden='true' />
        <b>{entry.page}</b>
      </div>
    ))}
  </nav>
)
