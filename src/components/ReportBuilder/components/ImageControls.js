import React from 'react'
import { RB } from '../constants'
import { STRINGS } from '../strings'
import { IMAGE_INPUT_TYPES } from '../model/images'
import { carriesFiles, imageFileOf } from '../run/imageFile'

// Choosing an image for an Image block or a cover (RW-391): a button that opens the file picker, a place to drop one,
// and what an image being read says. `onFile` gets the file; the builder reads it (run/imageFile.js). `work` is how
// that's going for the block or the cover: { reading } while it's read, { error } when it couldn't be kept.

const I = STRINGS.image

export const ChooseImageButton = ({ label = I.choose, ariaLabel, variant, testId, disabled, onFile }) => {
  const input = React.useRef(null)
  return (
    <>
      <button
        type='button'
        className={`${RB}-button`}
        data-variant={variant}
        aria-label={ariaLabel}
        data-test={testId}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation()
          input.current?.click()
        }}
      >
        {label}
      </button>
      <input
        ref={input}
        type='file'
        accept={IMAGE_INPUT_TYPES.join(',')}
        hidden
        tabIndex={-1}
        aria-hidden='true'
        data-test={testId ? `${testId}-file` : undefined}
        onChange={(e) => {
          const file = e.target.files?.[0]
          // So choosing the same file again still reads it.
          e.target.value = ''
          if (file) {
            onFile?.(file)
          }
        }}
      />
    </>
  )
}

// Where an image can be dropped: its handlers, and whether one is being dragged over it. A drop here is this place's
// alone: the builder doesn't also take it as an image for a new block.
export const useImageDrop = (onFile) => {
  const [over, setOver] = React.useState(false)
  if (!onFile) {
    return [false, {}]
  }
  const handlers = {
    onDragEnter: (e) => {
      if (carriesFiles(e.dataTransfer)) {
        e.preventDefault()
        setOver(true)
      }
    },
    onDragOver: (e) => {
      if (carriesFiles(e.dataTransfer)) {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
      }
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        setOver(false)
      }
    },
    onDrop: (e) => {
      setOver(false)
      if (!carriesFiles(e.dataTransfer)) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      const file = imageFileOf(e.dataTransfer)
      if (file) {
        onFile(file)
      }
    },
  }
  return [over, handlers]
}

export const ImageStatus = ({ work }) => {
  if (work?.reading) {
    return (
      <span className={`${RB}-image-status`} role='status'>
        {I.reading}
      </span>
    )
  }
  if (work?.error) {
    return (
      <span className={`${RB}-ask-error`} role='alert' data-test='report-builder-image-error'>
        {work.error}
      </span>
    )
  }
  return null
}

// Where an Image block's picture goes, or a cover's, until it has one: in the editor only, it never prints. Choose an
// image, or drop or paste one here.
export const ImageDropZone = ({ title, chooseLabel, work, onFile, testId, compact = false }) => {
  const [over, drop] = useImageDrop(onFile)
  return (
    <div
      className={`${RB}-placeholder ${RB}-image-drop`}
      data-over={over || undefined}
      data-compact={compact || undefined}
      data-test={testId}
      {...drop}
    >
      {title ? <div className={`${RB}-placeholder-title`}>{title}</div> : null}
      <div className={`${RB}-placeholder-body`}>
        <ChooseImageButton
          label={chooseLabel}
          variant='primary'
          testId={testId ? `${testId}-choose` : undefined}
          disabled={!!work?.reading}
          onFile={onFile}
        />
        <span>{I.dropHint}</span>
        <ImageStatus work={work} />
      </div>
    </div>
  )
}
