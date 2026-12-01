import { MARGINS_IN } from '../constants'

// Reports are always US Letter. Everything is in inches so the paper is the same size whatever the
// host's root font size; 96 CSS px per inch is what browsers print at.
export const PX_PER_IN = 96
export const LETTER_IN = { width: 8.5, height: 11 }
export const HEADER_IN = 0.55
export const FOOTER_IN = 0.35

// With `approval` (the builder's enableApproval, RW-372), the footer's room is kept on every page whatever the page
// setup says: an approved report prints "Prepared by …" there, and approving doesn't move what's on the pages.
export const getPageGeometry = (page = {}, { approval = false } = {}) => {
  const landscape = page.orientation === 'landscape'
  const widthIn = landscape ? LETTER_IN.height : LETTER_IN.width
  const heightIn = landscape ? LETTER_IN.width : LETTER_IN.height
  const marginIn = MARGINS_IN[page.margins] ?? MARGINS_IN.normal
  const headerIn = page.header ? HEADER_IN : 0
  const footerIn = page.footer || page.pageNumbers || approval ? FOOTER_IN : 0
  const contentWidthIn = widthIn - 2 * marginIn
  const contentHeightIn = heightIn - 2 * marginIn - headerIn - footerIn

  return {
    orientation: landscape ? 'landscape' : 'portrait',
    widthIn,
    heightIn,
    marginIn,
    headerIn,
    footerIn,
    contentWidthIn,
    contentHeightIn,
    contentWidthPx: Math.round(contentWidthIn * PX_PER_IN),
    contentHeightPx: Math.round(contentHeightIn * PX_PER_IN),
  }
}

// The room an Image block leaves under its picture for a caption (RW-391): a picture is never taller than the page's
// content less this, so it prints on one page with its caption.
export const IMAGE_CAPTION_ROOM_IN = 0.6

// The tallest an Image block's picture is drawn on paper of this geometry, as a CSS variable the paper sets
// (ReportPaper.scss): the sheet, the measurer and the printed pages alike.
export const imageMaxStyle = (geometry) => ({
  '--react-autoql-report-builder-image-max': `${Math.max(
    1,
    Math.round((geometry.contentHeightIn - IMAGE_CAPTION_ROOM_IN) * 1000) / 1000,
  )}in`,
})

// How tall the cover's content is: a page without a running header or footer, though with `approval` (RW-372) the
// footer's room stays, where an approved report says who prepared it.
export const coverContentHeightIn = (geometry, { approval = false } = {}) =>
  geometry.contentHeightIn + geometry.headerIn + (approval && geometry.footerIn > 0 ? 0 : geometry.footerIn)
