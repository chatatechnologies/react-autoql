import {
  IMAGE_INPUT_MAX_BYTES,
  IMAGE_INPUT_TYPES,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_SIDE,
  KEPT_IMAGE_TYPES,
} from '../model/images'

// A file chosen, dropped or pasted, read as an image a report keeps (model/images.js): { url, width, height }. A picture
// whose longer side is over IMAGE_MAX_SIDE is drawn that size; one that still comes to more than IMAGE_MAX_BYTES is kept
// at a lower JPEG quality, then smaller again, until it fits. A PNG, JPEG or WebP already within both is kept as it
// was chosen, and an SVG is kept as it is. GIFs and BMPs are kept as PNG, or JPEG where nothing in them is see-through.
// Rejects with an ImageFileError whose `reason` says why: 'type', 'too-large' or 'unreadable'.

export class ImageFileError extends Error {
  constructor(reason) {
    super(`The image couldn't be kept: ${reason}`)
    this.name = 'ImageFileError'
    this.reason = reason
  }
}

// The JPEG qualities tried, best first, before a picture is drawn smaller.
const JPEG_QUALITIES = [0.88, 0.8, 0.72]
// How much smaller a picture is drawn each time it still comes to too much.
const SHRINK = 0.8
const MAX_TRIES = 12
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

// An SVG's shape, from its own markup: its viewBox, else its width and height in plain numbers (or px).
export const svgSize = (markup) => {
  const tag = (String(markup || '').match(/<svg\b[^>]*>/i) || [])[0] || ''
  const attribute = (name) => (tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i')) || [])[1]
  const box = (attribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    return { width: Math.round(box[2]), height: Math.round(box[3]) }
  }
  const width = /^[\d.]+(px)?$/i.test(attribute('width') || '') ? positive(attribute('width')) : 0
  const height = /^[\d.]+(px)?$/i.test(attribute('height') || '') ? positive(attribute('height')) : 0
  return width && height ? { width: Math.round(width), height: Math.round(height) } : null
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
  const type = String(file?.type || '').toLowerCase()
  if (!IMAGE_INPUT_TYPES.includes(type)) {
    throw new ImageFileError('type')
  }
  if (!(file.size > 0)) {
    throw new ImageFileError('unreadable')
  }
  if (file.size > IMAGE_INPUT_MAX_BYTES) {
    throw new ImageFileError('too-large')
  }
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
  const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight))
  if (scale === 1 && KEPT_IMAGE_TYPES.includes(type) && file.size <= maxBytes) {
    return { url: original, width: naturalWidth, height: naturalHeight }
  }

  let width = Math.max(1, Math.round(naturalWidth * scale))
  let height = Math.max(1, Math.round(naturalHeight * scale))
  let { canvas, context } = draw(img, width, height)
  const png = type !== 'image/jpeg' && seeThrough(context, width, height)
  let quality = 0
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const url = png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', JPEG_QUALITIES[quality])
    if (!/^data:image\/(png|jpeg);base64,/.test(url)) {
      throw new ImageFileError('unreadable')
    }
    if (dataUrlBytes(url) <= maxBytes) {
      return { url, width, height }
    }
    if (!png && quality < JPEG_QUALITIES.length - 1) {
      quality += 1
    } else {
      width = Math.max(1, Math.round(width * SHRINK))
      height = Math.max(1, Math.round(height * SHRINK))
      ;({ canvas, context } = draw(img, width, height))
    }
  }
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
