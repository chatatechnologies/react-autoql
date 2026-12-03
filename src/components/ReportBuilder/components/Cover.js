import React from 'react'
import { RB } from '../constants'
import { STRINGS } from '../strings'
import { COVER_LINES, coverLineText, hasCoverLine } from '../model/cover'
import { AutoGrowTextarea } from './AutoGrowTextarea'
import { RichTextEditor, RichTextView } from './RichText'
import { FormattingBar } from './FormattingBar'
import { BrandMark, dataAgeText } from './PageFurniture'
import { ChooseImageButton, ImageDropZone, ImageStatus, useImageDrop } from './ImageControls'

// A report's cover with what RW-391 adds (model/cover.js): the organisation's lockup, a hero image, the title with a
// few lines under it, who it's prepared for and by, when its data is from, and a disclosure over its foot. It prints
// this way (mode 'page'), and the editor draws it as its first page (mode 'edit', components/CoverSheet.js), where its
// words are typed in where they sit and its image is chosen, dropped or pasted. `defaults` are what its lines say until
// they're typed over: { preparedFor (the report's filter lock), preparedBy (the signed-in user) }.

// The selection while the cover is selected, and its formatted texts' places (RichTextEditor finds its "block" by
// these, for the formatting bar on top of it).
export const COVER_ID = 'react-autoql-report-cover'
export const COVER_FIELD_IDS = { text: `${COVER_ID}-text`, disclosure: `${COVER_ID}-disclosure` }

const C = STRINGS.cover

const LINE_LABELS = { preparedFor: C.preparedFor, preparedBy: C.preparedBy }
const LINE_PLACEHOLDERS = { preparedFor: C.preparedForPlaceholder, preparedBy: C.preparedByPlaceholder }

// Enter ends typing in a one-line field, and Escape puts back what it said before.
const endOnKeys = (restore) => (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    restore()
    e.currentTarget.blur()
  }
}

// The report's title, renamed on the cover as it is in the page's header.
const CoverTitleField = ({ title, onTitleChange }) => {
  const opened = React.useRef(title)
  return (
    <AutoGrowTextarea
      className={`${RB}-cover-title`}
      singleLine
      value={title}
      placeholder={STRINGS.untitled}
      aria-label={C.titleLabel}
      data-test='report-cover-title'
      onFocus={() => {
        opened.current = title
      }}
      onChange={onTitleChange}
      onKeyDown={endOnKeys(() => onTitleChange(opened.current))}
    />
  )
}

// A line (Prepared for, Prepared by), typed over where it sits. It shows what it prints, and while it's typed in, what's
// typed: emptied, it goes back to its default once it's left.
const CoverLineField = ({ line, cover, defaults, onPartChange }) => {
  const [draft, setDraft] = React.useState(null)
  const opened = React.useRef(undefined)
  const shown = draft ?? coverLineText(cover, line, defaults)
  const fallback = (defaults[line] || '').trim()
  return (
    <AutoGrowTextarea
      className={`${RB}-cover-line-value`}
      singleLine
      value={shown}
      placeholder={draft !== null && fallback ? fallback : LINE_PLACEHOLDERS[line]}
      aria-label={LINE_LABELS[line]}
      data-test={`report-cover-${line}`}
      onFocus={() => {
        opened.current = cover?.[line]
        setDraft(coverLineText(cover, line, defaults))
      }}
      onChange={(text) => {
        setDraft(text)
        onPartChange(line, text.trim() ? text : undefined)
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={endOnKeys(() => {
        setDraft(null)
        onPartChange(line, opened.current)
      })}
    />
  )
}

// A template's line (edit.isTemplate, RW-400), which isn't typed in: each report started from the template says what
// it's for and who prepared it, so the line shows what this one would say. One typed over some other way shows what
// was typed, until its default is put back in the panel.
const CoverLineFixed = ({ line, cover, defaults }) => {
  const text = coverLineText(cover, line, defaults)
  return (
    <span
      className={`${RB}-cover-line-value`}
      data-placeholder={text ? undefined : ''}
      title={C.templateLine}
      data-test={`report-cover-${line}`}
    >
      {text || LINE_PLACEHOLDERS[line]}
    </span>
  )
}

// The text under the title, or the disclosure, formatted as a Text block's words are, with the formatting bar on top
// of it while it has the caret.
const CoverRichField = ({ part, cover, placeholder, label, edit }) => {
  const id = COVER_FIELD_IDS[part]
  return (
    <div className={`${RB}-cover-field`} data-part={part} data-block-id={id} tabIndex={-1}>
      {edit.richEditor && edit.richBlockId === id ? (
        <FormattingBar editor={edit.richEditor} onLeave={edit.onFormattingLeave} />
      ) : null}
      <RichTextEditor
        className={`${RB}-cover-${part}`}
        value={cover?.[part] || ''}
        placeholder={placeholder}
        label={label}
        testId={`report-cover-${part}`}
        onChange={(markdown) => edit.onPartChange(part, markdown)}
      />
    </div>
  )
}

// The hero image across the cover. In the editor, another image dropped on it takes its place, Replace… and Remove sit
// on it, and without one there's where one goes.
const CoverHero = ({ image, edit }) => {
  const [over, drop] = useImageDrop(edit ? edit.onImageFile : null)
  if (!image) {
    return edit ? (
      <ImageDropZone
        compact
        chooseLabel={C.addImage}
        work={edit.imageWork}
        onFile={edit.onImageFile}
        testId='report-cover-image-drop'
      />
    ) : null
  }
  return (
    <div className={`${RB}-cover-hero`} data-over={over || undefined} data-test='report-cover-hero' {...drop}>
      <img className={`${RB}-cover-hero-picture`} src={image.url} alt='' draggable={false} />
      {edit ? (
        <>
          <div className={`${RB}-cover-hero-tools`} role='toolbar' aria-label={C.imageLabel}>
            <ChooseImageButton
              label={STRINGS.image.replace}
              ariaLabel={`${STRINGS.image.replace} ${C.imageLabel}`}
              testId='report-cover-image-replace'
              disabled={!!edit.imageWork?.reading}
              onFile={edit.onImageFile}
            />
            <button
              type='button'
              className={`${RB}-button`}
              aria-label={`${STRINGS.image.remove} ${C.imageLabel}`}
              data-test='report-cover-image-remove'
              onClick={() => edit.onPartChange('image', undefined)}
            >
              {STRINGS.image.remove}
            </button>
          </div>
          <ImageStatus work={edit.imageWork} />
        </>
      ) : null}
    </div>
  )
}

// `edit`, in the editor: { onTitleChange, onPartChange(part, value), onImageFile(file), imageWork, richEditor,
// richBlockId, onFormattingLeave, isTemplate (its lines aren't typed in: CoverLineFixed) }.
export const CoverDetails = ({
  title,
  branding,
  generated,
  dataAsOf,
  hasData,
  cover,
  defaults = {},
  mode = 'page',
  edit = null,
}) => {
  const editing = mode === 'edit' && !!edit
  const image = cover?.image || null
  const age = dataAgeText({ dataAsOf, hasData })
  // A line taken off the cover isn't on it, and one with nothing to say prints nothing.
  const lines = COVER_LINES.filter(
    (line) => hasCoverLine(cover, line) && (editing || coverLineText(cover, line, defaults)),
  )
  return (
    <div
      className={`${RB}-cover`}
      data-brand-position={branding?.position || undefined}
      data-details=''
      data-hero={image ? '' : undefined}
    >
      <BrandMark branding={branding} size='large' />
      <CoverHero image={image} edit={editing ? edit : null} />
      <div className={`${RB}-cover-middle`}>
        {editing ? (
          <CoverTitleField title={title} onTitleChange={edit.onTitleChange} />
        ) : (
          <div className={`${RB}-cover-title`} role='heading' aria-level={1}>
            {title || STRINGS.untitled}
          </div>
        )}
        {editing ? (
          <CoverRichField part='text' cover={cover} placeholder={C.textPlaceholder} label={C.textLabel} edit={edit} />
        ) : cover?.text ? (
          <RichTextView className={`${RB}-cover-text`} markdown={cover.text} testId='report-cover-text' />
        ) : null}
        {lines.length || age ? (
          <div className={`${RB}-cover-lines`}>
            {lines.map((line) => (
              <div key={line} className={`${RB}-cover-line`} data-line={line}>
                <span className={`${RB}-cover-line-label`}>{LINE_LABELS[line]}</span>
                {editing && edit.isTemplate ? (
                  <CoverLineFixed line={line} cover={cover} defaults={defaults} />
                ) : editing ? (
                  <CoverLineField line={line} cover={cover} defaults={defaults} onPartChange={edit.onPartChange} />
                ) : (
                  <span className={`${RB}-cover-line-value`} data-test={`report-cover-${line}`}>
                    {coverLineText(cover, line, defaults)}
                  </span>
                )}
              </div>
            ))}
            {age ? <div className={`${RB}-cover-sub`}>{age}</div> : null}
          </div>
        ) : null}
      </div>
      <div className={`${RB}-cover-end`}>
        {editing ? (
          <CoverRichField
            part='disclosure'
            cover={cover}
            placeholder={C.disclosurePlaceholder}
            label={C.disclosureLabel}
            edit={edit}
          />
        ) : cover?.disclosure ? (
          <RichTextView
            className={`${RB}-cover-disclosure`}
            markdown={cover.disclosure}
            testId='report-cover-disclosure'
          />
        ) : null}
        <div className={`${RB}-cover-foot`}>
          <span>{generated ? `${STRINGS.preview.generated} ${generated}` : ''}</span>
          <span>{branding?.name || ''}</span>
        </div>
      </div>
    </div>
  )
}
