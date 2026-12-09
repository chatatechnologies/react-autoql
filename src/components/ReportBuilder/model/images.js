import { REPORT_ADD_MAX_BYTES, reportBytes } from './size'

// An image a report keeps (RW-391): its cover's hero image, or an Image block's. It's kept in the report itself, as a
// data: URL with its size in pixels, so a page can be laid out before the image has loaded: { url, width, height }.
// The browser makes an image smaller before it's kept (run/imageFile.js), and AutoQL's report service checks what a
// template keeps of one (RW-392) the way it checks a branding logo.

// What a kept image can be: what the report service takes.
export const KEPT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
// What can be chosen, dropped or pasted: those, and GIFs and BMPs, which are kept as PNG or JPEG.
export const IMAGE_INPUT_TYPES = [...KEPT_IMAGE_TYPES, 'image/gif', 'image/bmp']
// The most a kept image comes to, in bytes, once it's been made smaller: 1.5 MB.
export const IMAGE_MAX_BYTES = 1.5 * 1024 * 1024
// The longest side a kept image has, in pixels: sharp across a printed page.
export const IMAGE_MAX_SIDE = 2000
// The largest file read at all, before it's made smaller, and the most pixels a picture may unpack to.
export const IMAGE_INPUT_MAX_BYTES = 25 * 1024 * 1024
export const IMAGE_INPUT_MAX_PIXELS = 50 * 1000 * 1000

const DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,/

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

const isSize = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0

// The image as a report keeps it, or null where it isn't one: a data: URL of a kept type and a size to lay it out at.
// Anything else it carries (from a newer version) is kept as it is.
export const normalizeImage = (image) => {
  if (!isObject(image) || typeof image.url !== 'string' || !DATA_URL.test(image.url)) {
    return null
  }
  if (!isSize(image.width) || !isSize(image.height)) {
    return null
  }
  return image
}

// Whether a report with an image just added is still one that can be saved, with room to go on editing it.
export const fitsInReport = (report) => reportBytes(report) <= REPORT_ADD_MAX_BYTES
