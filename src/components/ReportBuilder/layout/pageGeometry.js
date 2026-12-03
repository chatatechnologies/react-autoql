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

// What an Image block takes on a page besides its picture and caption (RW-391): its box's padding and the gap under
// it, and the room pages are laid out with to spare (layout/paginate).
export const IMAGE_BLOCK_ROOM_IN = 0.25

// The tallest an Image block's picture and caption are drawn together on paper of this geometry, as a CSS variable the
// paper sets (ReportPaper.scss): the sheet, the measurer and the printed pages alike. However long the caption, the
// picture gives up its height for it, so the block always prints on one page.
export const imageMaxStyle = (geometry) => ({
  '--react-autoql-report-builder-image-max': `${Math.max(
    1,
    Math.round((geometry.contentHeightIn - IMAGE_BLOCK_ROOM_IN) * 1000) / 1000,
  )}in`,
})

// How tall the cover's content is: a page without a running header or footer, though with `approval` (RW-372) the
// footer's room stays, where an approved report says who prepared it.
export const coverContentHeightIn = (geometry, { approval = false } = {}) =>
  geometry.contentHeightIn + geometry.headerIn + (approval ? 0 : geometry.footerIn)
