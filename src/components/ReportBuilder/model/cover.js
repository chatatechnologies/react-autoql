import { normalizeImage } from './images'
import { summarizeFilterLocks } from './filterLocks'

// A report's cover (RW-391), printed first when its page setup has a cover page: the organisation's lockup, a hero
// image, the title with a few lines under it, who it's prepared for and by, and a disclosure at its foot. It's kept in
// the report as `cover`, with only what's been set:
//   image        the hero image (model/images.js)
//   text         a few lines under the title: Markdown, as a Text block's words are
//   preparedFor  who it's for, as typed. Left out, it's the report's filter lock (its household, say); null takes the
//                line off the cover
//   preparedBy   who prepared it, as typed. Left out, it's the signed-in user (the builder's userName); null takes the
//                line off
//   disclosure   small print at its foot, a safe-harbour statement say: Markdown
// A report without one has the cover it always had. Anything else in it (from a newer version) is kept as it is.

export const COVER_LINES = ['preparedFor', 'preparedBy']
export const COVER_TEXTS = ['text', 'disclosure']
const COVER_PARTS = ['image', ...COVER_LINES, ...COVER_TEXTS]

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

const hasWords = (value) => typeof value === 'string' && value.trim() !== ''

// The cover as a report keeps it, or undefined when nothing on it has been set.
export const normalizeCover = (cover) => {
  if (!isObject(cover)) {
    return undefined
  }
  const out = {}
  Object.keys(cover).forEach((key) => {
    if (!COVER_PARTS.includes(key)) {
      out[key] = cover[key]
    }
  })
  const image = normalizeImage(cover.image)
  if (image) {
    out.image = image
  }
  COVER_LINES.forEach((key) => {
    if (cover[key] === null) {
      out[key] = null
    } else if (hasWords(cover[key])) {
      out[key] = cover[key]
    }
  })
  COVER_TEXTS.forEach((key) => {
    if (hasWords(cover[key])) {
      out[key] = cover[key]
    }
  })
  return Object.keys(out).length ? out : undefined
}

// The report with one part of its cover set: undefined, or words that are only spaces, put it back as it was before
// it was set (a line back to its default). The report loses `cover` once nothing on it is set.
export const setCoverPart = (report, part, value) => {
  const { cover, ...rest } = report
  const parts = { ...(cover || {}) }
  if (value === undefined) {
    delete parts[part]
  } else {
    parts[part] = value
  }
  const next = normalizeCover(parts)
  return next ? { ...rest, cover: next } : rest
}

// Whether a line is on the cover: one taken off (null) isn't.
export const hasCoverLine = (cover, line) => cover?.[line] !== null

// What a line says on the cover: as typed, or else its default (`defaults`: { preparedFor, preparedBy }); '' when it's
// been taken off, or has nothing to say.
export const coverLineText = (cover, line, defaults = {}) => {
  const value = cover?.[line]
  if (value === null) {
    return ''
  }
  if (hasWords(value)) {
    return value.trim()
  }
  return typeof defaults[line] === 'string' ? defaults[line].trim() : ''
}

// Whether a line says what was typed for it, not its default.
export const isCoverLineTyped = (cover, line) => hasWords(cover?.[line])

// What the lines say until they're typed over: the report's filter lock (its household, say), and the signed-in user.
export const coverDefaults = (report, userName) => ({
  preparedFor: summarizeFilterLocks(report?.sessionFilterLocks),
  preparedBy: typeof userName === 'string' ? userName.trim() : '',
})
