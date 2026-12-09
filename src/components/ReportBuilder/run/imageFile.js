import {
  IMAGE_INPUT_MAX_BYTES,
  IMAGE_INPUT_MAX_PIXELS,
  IMAGE_INPUT_TYPES,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_SIDE,
} from '../model/images'

// A file chosen, dropped or pasted, read as an image a report keeps (model/images.js): { url, width, height }. Every
// picture is drawn again, so nothing but its pixels is kept: no EXIF, and no place a photo was taken. One whose longer
// side is over IMAGE_MAX_SIDE is drawn that size. A JPEG is kept as a JPEG; anything else as a PNG, or as a JPEG where
// the PNG comes to more than IMAGE_MAX_BYTES and nothing in it is see-through. One that still comes to too much is kept
// at a lower JPEG quality, then drawn smaller, until it fits. An SVG is kept as it is. Rejects with an ImageFileError
// whose `reason` says why: 'type', 'too-large' or 'unreadable'.

export class ImageFileError extends Error {
  constructor(reason) {
    super(`The image couldn't be kept: ${reason}`)
    this.name = 'ImageFileError'
    this.reason = reason
  }
}

// The JPEG qualities tried, best first, before a picture is drawn smaller.
const JPEG_QUALITIES = [0.88, 0.8, 0.72]
// How much smaller a picture is drawn each time it still comes to too much, and how many times.
const SHRINK = 0.8
const MAX_SHRINKS = 8

// Why a file can't be read as an image at all, before it's opened: its type or its size; null when it can be tried.
export const imageFileProblem = (file) => {
  const type = String(file?.type || '').toLowerCase()
  if (!IMAGE_INPUT_TYPES.includes(type)) {
    return 'type'
  }
  if (!(file.size > 0)) {
    return 'unreadable'
  }
  return file.size > IMAGE_INPUT_MAX_BYTES ? 'too-large' : null
}
// An SVG with no size of its own is laid out at this shape.
const SVG_FALLBACK = { width: 800, height: 600 }

const readAs = (file, how) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader[how](file)
  })

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new ImageFileError('unreadable'))
    img.src = src
  })

// The bytes a base64 data: URL holds.
export const dataUrlBytes = (url) => {
  const text = String(url || '')
  const comma = text.indexOf(',')
  const payload = comma < 0 ? '' : text.slice(comma + 1)
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding)
}

const positive = (value) => {
  const n = parseFloat(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// An SVG's shape, from its own markup: its viewBox, else its width and height in plain numbers (or px). In whole
// pixels, and never under 1 on a side: AutoQL's report service keeps no image with a side of 0 (RW-400).
export const svgSize = (markup) => {
  const tag = (String(markup || '').match(/<svg\b[^>]*>/i) || [])[0] || ''
  const attribute = (name) => (tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i')) || [])[1]
  const whole = (width, height) => ({ width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) })
  const box = (attribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    return whole(box[2], box[3])
  }
  const width = /^[\d.]+(px)?$/i.test(attribute('width') || '') ? positive(attribute('width')) : 0
  const height = /^[\d.]+(px)?$/i.test(attribute('height') || '') ? positive(attribute('height')) : 0
  return width && height ? whole(width, height) : null
}

const readSvg = async (file, original, maxBytes) => {
  if (file.size > maxBytes) {
    throw new ImageFileError('too-large')
  }
  const markup = await readAs(file, 'readAsText').catch(() => '')
  if (!/<svg\b/i.test(markup)) {
    throw new ImageFileError('unreadable')
  }
  let size = svgSize(markup)
  if (!size) {
    const img = await loadImage(original).catch(() => null)
    size =
      img?.naturalWidth > 0 && img?.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null
  }
  return { url: original, ...(size || SVG_FALLBACK) }
}

const draw = (img, width, height) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    throw new ImageFileError('unreadable')
  }
  context.drawImage(img, 0, 0, width, height)
  return { canvas, context }
}

// A canvas no longer needed gives its memory back at once, rather than when it's collected: a few full-size ones in a
// row can be more than a phone allows a page.
const release = (canvas) => {
  canvas.width = 0
  canvas.height = 0
}

// What a picture is tried as, best first, at each size: a JPEG stays one; anything else is tried as a PNG, which keeps
// a chart's lines sharp, then, where nothing in it is see-through, as a JPEG.
const formatsFor = (type, transparent) => {
  const jpegs = JPEG_QUALITIES.map((quality) => ['image/jpeg', quality])
  if (type === 'image/jpeg') {
    return jpegs
  }
  return transparent ? [['image/png']] : [['image/png'], ...jpegs]
}

// Whether anything in the drawn picture can be seen through, which a JPEG would fill in.
const seeThrough = (context, width, height) => {
  try {
    const { data } = context.getImageData(0, 0, width, height)
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) {
        return true
      }
    }
    return false
  } catch (error) {
    return true
  }
}

export const readImageFile = async (file, { maxSide = IMAGE_MAX_SIDE, maxBytes = IMAGE_MAX_BYTES } = {}) => {
  const problem = imageFileProblem(file)
  if (problem) {
    throw new ImageFileError(problem)
  }
  const type = String(file.type).toLowerCase()
  const original = await readAs(file, 'readAsDataURL').catch(() => '')
  if (!original.startsWith(`data:${type};base64,`)) {
    throw new ImageFileError('unreadable')
  }
  if (type === 'image/svg+xml') {
    return readSvg(file, original, maxBytes)
  }

  const img = await loadImage(original)
  const naturalWidth = img.naturalWidth
  const naturalHeight = img.naturalHeight
  if (!(naturalWidth > 0 && naturalHeight > 0)) {
    throw new ImageFileError('unreadable')
  }
  // Its size is known before it's drawn, which is when it's unpacked: a small file can unpack to more than a page has.
  if (naturalWidth * naturalHeight > IMAGE_INPUT_MAX_PIXELS) {
    throw new ImageFileError('too-large')
  }

  const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight))
  let width = Math.max(1, Math.round(naturalWidth * scale))
  let height = Math.max(1, Math.round(naturalHeight * scale))
  const first = draw(img, width, height)
  let canvas = first.canvas
  const formats = formatsFor(type, type !== 'image/jpeg' && seeThrough(first.context, width, height))
  for (let shrinks = 0; shrinks <= MAX_SHRINKS; shrinks += 1) {
    for (const [format, quality] of formats) {
      const url = canvas.toDataURL(format, quality)
      // A browser that can't write the format answers with another, or with nothing.
      if (!url.startsWith(`data:${format};base64,`)) {
        release(canvas)
        throw new ImageFileError('unreadable')
      }
      if (dataUrlBytes(url) <= maxBytes) {
        release(canvas)
        return { url, width, height }
      }
    }
    release(canvas)
    width = Math.max(1, Math.round(width * SHRINK))
    height = Math.max(1, Math.round(height * SHRINK))
    canvas = draw(img, width, height).canvas
  }
  release(canvas)
  throw new ImageFileError('too-large')
}

// The first image file a drop or a paste carries, or null.
export const imageFileOf = (dataTransfer) => {
  const files = Array.from(dataTransfer?.files || [])
  const fromFiles = files.find((file) => String(file.type).startsWith('image/'))
  if (fromFiles) {
    return fromFiles
  }
  const item = Array.from(dataTransfer?.items || []).find(
    (entry) => entry.kind === 'file' && String(entry.type).startsWith('image/'),
  )
  return item?.getAsFile?.() || null
}

// Whether a drag carries files (an image, maybe): dropped, they'd otherwise open in the browser in place of the page.
export const carriesFiles = (dataTransfer) => Array.from(dataTransfer?.types || []).includes('Files')
