import {
  coverDefaults,
  coverLineText,
  hasCoverLine,
  isCoverLineTyped,
  normalizeCover,
  setCoverPart,
} from '../model/cover'
import { fitsInReport, normalizeImage } from '../model/images'
import { REPORT_ADD_MAX_BYTES } from '../model/size'
import { describeReportError } from '../workspace/documents'
import { ReportsApiError } from '../run/reportsApi'
import { createBlock, createEmptyReport, normalizeBlock, normalizeReport } from '../model/reportSchema'
import { estimateMeasurements, isPrintable } from '../layout/paginate'
import { coverContentHeightIn, getPageGeometry, imageMaxStyle } from '../layout/pageGeometry'
import { carriesFiles, dataUrlBytes, imageFileOf, imageFileProblem, readImageFile, svgSize } from '../run/imageFile'
import { templateDocumentOf } from '../workspace/TemplateEditor'

// A report's cover and its images (RW-391): what's kept of them, how they're laid out, and how a file becomes an image
// a report keeps.

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const IMAGE = { url: PNG, width: 1600, height: 900 }
const BROWN = { key: 'household', value: 'Brown Family', filter_type: 'include', format_txt: 'Brown Family' }

describe('an image a report keeps (model/images)', () => {
  it('is a data: URL of a kept type with its size in pixels', () => {
    expect(normalizeImage(IMAGE)).toBe(IMAGE)
    expect(normalizeImage({ ...IMAGE, url: 'data:image/svg+xml;base64,PHN2Zy8+' })).toBeTruthy()
    expect(normalizeImage({ ...IMAGE, url: 'https://example.test/a.png' })).toBeNull()
    expect(normalizeImage({ ...IMAGE, url: 'data:image/gif;base64,R0lG' })).toBeNull()
    expect(normalizeImage({ ...IMAGE, url: 'data:text/html;base64,PGI+' })).toBeNull()
    expect(normalizeImage({ url: PNG })).toBeNull()
    expect(normalizeImage({ ...IMAGE, width: 0 })).toBeNull()
    expect(normalizeImage({ ...IMAGE, height: '900' })).toBeNull()
    expect(normalizeImage(null)).toBeNull()
  })

  it('fits in a report only while the report can still be saved with room to spare', () => {
    expect(fitsInReport({ ...createEmptyReport(), cover: { image: IMAGE } })).toBe(true)
    const big = { ...IMAGE, url: `data:image/png;base64,${'A'.repeat(REPORT_ADD_MAX_BYTES)}` }
    expect(fitsInReport({ ...createEmptyReport(), cover: { image: big } })).toBe(false)
  })
})

describe('a report’s cover (model/cover)', () => {
  it('keeps only what’s been set, and goes when nothing is', () => {
    expect(normalizeCover(undefined)).toBeUndefined()
    expect(normalizeCover({})).toBeUndefined()
    expect(normalizeCover({ text: '  ', preparedFor: '', disclosure: '\n', image: { url: 'x' } })).toBeUndefined()
    const cover = { preparedFor: null, preparedBy: 'Dana Okafor', text: 'Hi', image: IMAGE, subtitle: 'kept' }
    expect(normalizeCover(cover)).toStrictEqual(cover)
  })

  it('sets a part, puts one back to its default, and never changes the report it was given', () => {
    const report = createEmptyReport()
    const typed = setCoverPart(report, 'preparedBy', 'Dana Okafor, CFP')
    expect(typed.cover).toStrictEqual({ preparedBy: 'Dana Okafor, CFP' })
    const off = setCoverPart(typed, 'preparedFor', null)
    expect(off.cover).toStrictEqual({ preparedBy: 'Dana Okafor, CFP', preparedFor: null })
    expect(setCoverPart(off, 'preparedFor', undefined).cover).toStrictEqual({ preparedBy: 'Dana Okafor, CFP' })
    expect('cover' in setCoverPart(typed, 'preparedBy', '   ')).toBe(false)
    expect(report).toStrictEqual(createEmptyReport())
  })

  it('says what a line prints: as typed, else its default, and nothing once it’s taken off', () => {
    const defaults = { preparedFor: 'Brown Family', preparedBy: 'Dana Okafor' }
    expect(coverLineText(undefined, 'preparedFor', defaults)).toBe('Brown Family')
    expect(coverLineText({ preparedFor: ' The Browns ' }, 'preparedFor', defaults)).toBe('The Browns')
    expect(coverLineText({ preparedFor: null }, 'preparedFor', defaults)).toBe('')
    expect(coverLineText(undefined, 'preparedBy', {})).toBe('')
    expect(hasCoverLine({ preparedBy: null }, 'preparedBy')).toBe(false)
    expect(hasCoverLine(undefined, 'preparedBy')).toBe(true)
    expect(isCoverLineTyped({ preparedFor: 'X' }, 'preparedFor')).toBe(true)
    expect(isCoverLineTyped({}, 'preparedFor')).toBe(false)
  })

  it('defaults its lines to what the report is for and who’s signed in', () => {
    expect(coverDefaults({ ...createEmptyReport(), sessionFilterLocks: [BROWN] }, ' Dana Okafor ')).toStrictEqual({
      preparedFor: 'Brown Family',
      preparedBy: 'Dana Okafor',
    })
    expect(coverDefaults(createEmptyReport(), undefined)).toStrictEqual({ preparedFor: '', preparedBy: '' })
  })

  it('is kept by normalizeReport while something’s set on it, and by a template', () => {
    const report = normalizeReport({ ...createEmptyReport(), cover: { text: 'Hi', image: IMAGE } })
    expect(report.cover).toStrictEqual({ text: 'Hi', image: IMAGE })
    expect('cover' in normalizeReport({ ...createEmptyReport(), cover: { text: ' ' } })).toBe(false)
    const block = { id: 'i', type: 'image', width: 'full', image: IMAGE, caption: 'Allocation' }
    const template = templateDocumentOf({ ...report, blocks: [block] })
    expect(template.cover).toStrictEqual(report.cover)
    expect(template.blocks).toStrictEqual([block])
  })
})

describe('an Image block', () => {
  it('says why a template can’t be saved with one until the report service keeps them (RW-392)', () => {
    const refused = (reason) =>
      new ReportsApiError({ status: 422, code: 'REPORT_TEMPLATE_CONTAINS_DATA', details: { reason } })
    expect(describeReportError(refused('unknown_block_type'), 'saveTemplate').reason).toBe(
      'one of its blocks is a kind a template can’t keep yet, such as an image — take it out, then try again',
    )
    expect(describeReportError(refused('capture_data'), 'saveTemplate').reason).toBe(
      'some of the report’s data couldn’t be taken out of it',
    )
  })

  it('says why an image wasn’t kept: in a template, in a report, or in a template a report is started from (RW-400)', () => {
    const refused = new ReportsApiError({ status: 422, code: 'INVALID_REPORT', details: { reason: 'image_invalid' } })
    expect(describeReportError(refused, 'saveTemplate').reason).toBe(
      'one of its images can’t be kept in a template — replace it, then try again',
    )
    expect(describeReportError(refused, 'editTemplate').reason).toBe(
      'one of its images can’t be kept in a template — replace it, then try again',
    )
    expect(describeReportError(refused, 'save').reason).toBe(
      'one of its images can’t be saved — replace it, then try again',
    )
    // Whoever starts a report from it can't replace the image.
    expect(describeReportError(refused, 'startFromTemplate').reason).toBe(
      'one of the template’s images can’t be used — ask an admin to replace it',
    )
  })

  it('starts empty, and keeps its image, caption and width', () => {
    expect(createBlock('image')).toMatchObject({ type: 'image', width: 'full', image: null, caption: '' })
    const block = { id: 'i', type: 'image', image: IMAGE, caption: 'Allocation', width: 'half' }
    expect(normalizeBlock(block)).toStrictEqual(block)
    expect(normalizeBlock({ id: 'i', type: 'image', image: { url: 'x' }, width: 'wide' })).toStrictEqual({
      id: 'i',
      type: 'image',
      image: null,
      caption: '',
      width: 'full',
    })
  })

  it('prints only with an image, picture and caption no taller together than the page leaves them', () => {
    const longCaption = Array.from({ length: 6 }, (_, i) => `Line ${i + 1} of a long caption`).join('\n')
    const blocks = [
      { id: 'a', type: 'image', width: 'full', image: IMAGE, caption: '' },
      { id: 'b', type: 'image', width: 'half', image: IMAGE, caption: 'Allocation' },
      { id: 'c', type: 'image', width: 'full', image: { ...IMAGE, width: 900, height: 3000 }, caption: '' },
      { id: 'd', type: 'image', width: 'full', image: null, caption: 'Nothing yet' },
      { id: 'e', type: 'image', width: 'full', image: { ...IMAGE, width: 900, height: 3000 }, caption: longCaption },
    ]
    expect(blocks.map(isPrintable)).toStrictEqual([true, true, true, false, true])
    const { blocks: heights } = estimateMeasurements({ blocks, views: {}, contentWidthPx: 600, contentHeightPx: 800 })
    expect(heights.a).toBe(338 + 12)
    // Half as wide; a one-line caption.
    expect(heights.b).toBe(Math.ceil(168.75 + 15 + 6) + 12)
    // A tall picture, with or without a long caption, takes what the page leaves an Image block, and no more.
    expect(heights.c).toBe(800 - 24 + 12)
    expect(heights.e).toBe(800 - 24 + 12)
  })

  it('is no taller on paper than the page leaves an Image block, and the cover takes the page’s room', () => {
    const geometry = getPageGeometry({ orientation: 'portrait', margins: 'normal', header: true, footer: true })
    expect(imageMaxStyle(geometry)).toStrictEqual({ '--react-autoql-report-builder-image-max': '8.35in' })
    // The cover has no running header or footer, though approval (RW-372) keeps the footer's room.
    expect(coverContentHeightIn(geometry)).toBeCloseTo(9.5)
    const approval = getPageGeometry({ header: true, footer: true }, { approval: true })
    expect(coverContentHeightIn(approval, { approval: true })).toBeCloseTo(9.15)
  })
})

describe('reading an image file (run/imageFile)', () => {
  it('counts the bytes a data: URL holds', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3)
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2)
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1)
    expect(dataUrlBytes('')).toBe(0)
  })

  it('reads an SVG’s shape from its viewBox, else its width and height', () => {
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">')).toStrictEqual({
      width: 640,
      height: 360,
    })
    expect(svgSize("<svg width='300px' height='150'>")).toStrictEqual({ width: 300, height: 150 })
    expect(svgSize('<svg width="100%" height="50%">')).toBeNull()
    expect(svgSize('<div>')).toBeNull()
  })

  it('never makes an SVG’s side less than 1, which the report service wouldn’t keep (RW-400)', () => {
    expect(svgSize('<svg viewBox="0 0 0.4 0.3">')).toStrictEqual({ width: 1, height: 1 })
    expect(svgSize('<svg width="0.4" height="2.6">')).toStrictEqual({ width: 1, height: 3 })
  })

  it('turns away a file that isn’t an image it can keep', async () => {
    await expect(readImageFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).rejects.toMatchObject({
      reason: 'type',
    })
    await expect(readImageFile(new File([], 'a.png', { type: 'image/png' }))).rejects.toMatchObject({
      reason: 'unreadable',
    })
    const huge = new File(['x'], 'huge.png', { type: 'image/png' })
    Object.defineProperty(huge, 'size', { value: 26 * 1024 * 1024 })
    await expect(readImageFile(huge)).rejects.toMatchObject({ reason: 'too-large' })
    await expect(readImageFile(new File(['not svg'], 'a.svg', { type: 'image/svg+xml' }))).rejects.toMatchObject({
      reason: 'unreadable',
    })
  })

  it('says why a file can’t be an image before it’s opened', () => {
    const fileOf = (type, size) => {
      const file = new File(['x'], 'picture', { type })
      Object.defineProperty(file, 'size', { value: size })
      return file
    }
    expect(imageFileProblem(fileOf('image/tiff', 10))).toBe('type')
    expect(imageFileProblem(fileOf('image/heic', 10))).toBe('type')
    expect(imageFileProblem(fileOf('image/png', 0))).toBe('unreadable')
    expect(imageFileProblem(fileOf('image/png', 26 * 1024 * 1024))).toBe('too-large')
    expect(imageFileProblem(fileOf('image/gif', 10))).toBeNull()
  })

  it('keeps an SVG as it is, at its own shape', async () => {
    const markup =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360"/></svg>'
    const image = await readImageFile(new File([markup], 'chart.svg', { type: 'image/svg+xml' }))
    expect(image).toMatchObject({ width: 640, height: 360 })
    expect(image.url).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(atob(image.url.split(',')[1])).toBe(markup)
  })

  it('finds the image a paste or a drop carries', () => {
    const png = new File(['x'], 'a.png', { type: 'image/png' })
    expect(imageFileOf({ files: [new File(['t'], 'a.txt', { type: 'text/plain' }), png] })).toBe(png)
    expect(imageFileOf({ files: [], items: [{ kind: 'file', type: 'image/png', getAsFile: () => png }] })).toBe(png)
    expect(imageFileOf({ files: [], items: [{ kind: 'string', type: 'text/plain' }] })).toBeNull()
    expect(carriesFiles({ types: ['Files'] })).toBe(true)
    expect(carriesFiles({ types: ['text/plain'] })).toBe(false)
  })

  describe('a picture, drawn smaller where it has to be', () => {
    // jsdom draws no pictures: an image that "loads" at a given size, and a canvas whose PNGs and JPEGs come to a size
    // worked out from what's drawn, stand in.
    const realImage = global.Image
    let natural
    let seeThrough
    let bytesOf
    let drawn

    beforeEach(() => {
      drawn = []
      global.Image = class {
        set src(value) {
          this.source = value
          setTimeout(() => this.onload?.(), 0)
        }

        get naturalWidth() {
          return natural.width
        }

        get naturalHeight() {
          return natural.height
        }
      }
      const createElement = document.createElement.bind(document)
      jest.spyOn(document, 'createElement').mockImplementation((tag, options) => {
        if (tag !== 'canvas') {
          return createElement(tag, options)
        }
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: () => drawn.push([canvas.width, canvas.height]),
            getImageData: (x, y, width, height) => {
              const data = new Uint8ClampedArray(width * height * 4).fill(255)
              if (seeThrough) {
                data[3] = 0
              }
              return { data }
            },
          }),
          toDataURL: (type, quality) => {
            const bytes = Math.ceil(bytesOf(canvas.width, canvas.height, type, quality))
            return `data:${type};base64,${'A'.repeat(Math.ceil(bytes / 3) * 4)}`
          },
        }
        return canvas
      })
    })

    afterEach(() => {
      global.Image = realImage
      jest.restoreAllMocks()
    })

    const fileOf = (type, size) => {
      const file = new File(['x'], 'picture', { type })
      Object.defineProperty(file, 'size', { value: size })
      return file
    }

    it('draws even a small picture again, so nothing but its pixels is kept, and keeps a chart’s PNG a PNG', async () => {
      natural = { width: 800, height: 600 }
      seeThrough = false
      bytesOf = () => 100 * 1024
      const image = await readImageFile(fileOf('image/png', 10 * 1024))
      expect(image).toMatchObject({ width: 800, height: 600 })
      expect(image.url).toMatch(/^data:image\/png;base64,/)
      expect(drawn).toStrictEqual([[800, 600]])
    })

    it('turns away a picture that would unpack to too many pixels, before drawing it', async () => {
      natural = { width: 10000, height: 6000 }
      await expect(readImageFile(fileOf('image/png', 2 * 1024 * 1024))).rejects.toMatchObject({ reason: 'too-large' })
      expect(drawn).toStrictEqual([])
    })

    it('draws a large photo 2,000 pixels on its longer side, as a JPEG', async () => {
      natural = { width: 4000, height: 3000 }
      seeThrough = false
      bytesOf = (width, height) => width * height * 0.2
      const image = await readImageFile(fileOf('image/jpeg', 3 * 1024 * 1024))
      expect(image).toMatchObject({ width: 2000, height: 1500 })
      expect(image.url).toMatch(/^data:image\/jpeg;base64,/)
    })

    it('keeps a see-through picture as a PNG, drawn smaller until it fits', async () => {
      natural = { width: 3000, height: 3000 }
      seeThrough = true
      bytesOf = (width, height) => width * height * 0.6
      const image = await readImageFile(fileOf('image/png', 4 * 1024 * 1024))
      expect(image).toMatchObject({ width: 1600, height: 1600 })
      expect(image.url).toMatch(/^data:image\/png;base64,/)
      expect(drawn).toStrictEqual([
        [2000, 2000],
        [1600, 1600],
      ])
    })

    it('keeps a GIF with nothing see-through, too big as a PNG, as a JPEG at a lower quality before drawing it smaller', async () => {
      natural = { width: 1000, height: 1000 }
      seeThrough = false
      bytesOf = (width, height, type, quality) => (type === 'image/png' ? 3 : quality > 0.8 ? 2 : 1) * 1024 * 1024
      const image = await readImageFile(fileOf('image/gif', 500 * 1024))
      expect(image).toMatchObject({ width: 1000, height: 1000 })
      expect(image.url).toMatch(/^data:image\/jpeg;base64,/)
      expect(drawn).toStrictEqual([[1000, 1000]])
    })
  })
})
