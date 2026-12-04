import React from 'react'
import { deepEqual } from 'autoql-fe-utils'
import { RB } from '../../constants'
import { STRINGS } from '../../strings'
import { paperFontFamilies, paperFontStyle, sameBrandFonts } from '../../model/branding'
import { getPageGeometry, imageMaxStyle } from '../../layout/pageGeometry'
import {
  buildLayoutItems,
  estimateMeasurements,
  getHeadingPages,
  groupIntoRows,
  isPrintable,
  paginate,
} from '../../layout/paginate'
import { readMeasurements } from '../../layout/measure'
import { loadFontStack, waitForFonts } from '../../print/fonts'
import { PAGE_CLASS } from '../../print/printFrame'
import { formatPrintedDate } from '../../run/reportRun'
import { boxStyleOf, Continued, PaperBlock } from '../PaperBlock'
import { footerText, hasDataBlocks, RunningFooter, RunningHeader } from '../PageFurniture'
import { summarizeFilterLocks } from '../../model/filterLocks'
import { coverDefaults } from '../../model/cover'
import { CoverPage, TableOfContents } from './FrontMatter'
import { FIT, ZoomFrame } from '../ZoomFrame'

// True Letter pages. Every printable block is first laid out offscreen at the page's content width
// (after fonts load) and measured; paginate() turns the heights into pages, which are then drawn at full
// size. Where there's no layout to measure (jsdom, a hidden container), estimated heights are used.

// What may go on over the next page, between its paragraphs and list items, where it's taller than a page.
const FLOWING_TYPES = ['text', 'analysis']

const nextFrame = () =>
  new Promise((resolve) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0),
  )

const Cell = ({ block, children, measureId, split, flow }) => (
  <div
    className={`${RB}-cell`}
    data-width={block.type === 'pagebreak' ? 'full' : block.width}
    data-measure-id={measureId}
    data-measure-split={split ? '' : undefined}
    data-measure-flow={flow ? '' : undefined}
  >
    <div className={`${RB}-block-box`} data-type={block.type} style={boxStyleOf(block.style)}>
      {children}
    </div>
  </div>
)

// Every printable block, laid out as a page lays it out, for measuring. Charts are empty boxes of their
// fixed height, so measuring never draws a chart. The editor measures with it too (EditorPagination).
// It sits in a box of no size that clips it: a whole report's height would otherwise add to what the builder
// can scroll, and scrolling a block into view would scroll the builder, toolbar and all, out of sight.
export const LayoutMeasurer = React.forwardRef(function LayoutMeasurer(
  { blocks, views, geometry, fontStyle, paperProps },
  ref,
) {
  const rows = groupIntoRows(blocks.filter(isPrintable))
  return (
    <div className={`${RB}-measurer-clip`} aria-hidden='true'>
      <div
        ref={ref}
        className={`${RB}-paper ${RB}-measurer`}
        style={{ width: geometry.contentWidthPx, ...imageMaxStyle(geometry), ...fontStyle }}
      >
        {rows.map((row) => (
          <div key={row[0].id} className={`${RB}-row`} data-count={row.length}>
            {row.map((block) => (
              <Cell
                key={block.id}
                block={block}
                measureId={block.id}
                split={row.length === 1 && !!views[block.id]?.split}
                flow={row.length === 1 && FLOWING_TYPES.includes(block.type)}
              >
                <PaperBlock block={block} view={views[block.id]} mode='measure' {...paperProps} />
              </Cell>
            ))}
          </div>
        ))}
        <div className={`${RB}-flow`} data-measure-continued=''>
          <Continued />
        </div>
      </div>
    </div>
  )
})

// Lays the report's printable blocks onto content pages from the measurer's heights, once the fonts it
// uses (the organisation's among them, from `branding`) have loaded. `measurer` reads the measurer's element;
// `isCurrent` is asked after the wait, and a null result means a newer layout took over. With `estimate` false,
// there's no result where nothing can be measured (jsdom, a hidden builder) rather than one from estimated heights.
// With `enableApproval`, every page keeps its footer's room (getPageGeometry).
export const measureContentPages = async ({
  report,
  views,
  branding,
  measurer,
  isCurrent = () => true,
  estimate = true,
  enableApproval = false,
}) => {
  const geometry = getPageGeometry(report.page, { approval: enableApproval })
  await Promise.all(paperFontFamilies(report.page, branding).map((stack) => loadFontStack(stack)))
  await waitForFonts()
  await nextFrame()
  if (!isCurrent()) {
    return null
  }

  const measured = readMeasurements(measurer())
  if (!measured && !estimate) {
    return null
  }
  const measurements =
    measured ||
    estimateMeasurements({
      blocks: report.blocks,
      views,
      contentWidthPx: geometry.contentWidthPx,
      contentHeightPx: geometry.contentHeightPx,
    })
  const items = buildLayoutItems({ blocks: report.blocks, views, measurements })
  return paginate(items, {
    contentHeight: geometry.contentHeightPx,
    repeatTableHeaders: report.page.repeatTableHeaders,
  })
}

// With `enableApproval` (RW-372), a report prints as a draft, with DRAFT across every page, until it's approved:
// `approval` is the approval that holds for it (model/approval.js), and then every page's footer says who prepared it,
// cover and all, before its page number. The footer's room is kept on every page either way, so approving doesn't move
// what's on the pages.
//
// With `coverDetails` (the builder's enableCoverAndImages, RW-391), the cover is the one with a hero image and lines
// (components/Cover.js), as it is for any report that has a cover of its own; `userName` is who it says prepared the
// report until that's typed over. A template's (`isTemplate`, RW-400) says what goes in those lines instead.
export class PrintPreview extends React.Component {
  static defaultProps = {
    onLayout: () => {},
    zoom: FIT,
    onFit: undefined,
    enableApproval: false,
    approval: null,
    coverDetails: false,
    userName: undefined,
    isTemplate: false,
  }

  measurerRef = React.createRef()
  pagesRef = React.createRef()
  layoutToken = 0
  state = { measuring: true, contentPages: null }

  componentDidMount() {
    this.mounted = true
    this.readyPromise = new Promise((resolve) => (this.resolveReady = resolve))
    this.layout()
  }

  componentDidUpdate(prevProps) {
    if (
      prevProps.report !== this.props.report ||
      prevProps.views !== this.props.views ||
      prevProps.enableApproval !== this.props.enableApproval ||
      !sameBrandFonts(prevProps.branding, this.props.branding) ||
      !deepEqual(prevProps.dataFormatting, this.props.dataFormatting)
    ) {
      this.layout()
    }
  }

  componentWillUnmount() {
    this.mounted = false
    this.layoutToken += 1
  }

  getGeometry = () => getPageGeometry(this.props.report.page, { approval: this.props.enableApproval })

  getFontStyle = () => paperFontStyle(this.props.report.page, this.props.branding)

  // Resolves once the latest layout has been drawn as pages.
  whenReady = () => this.readyPromise

  getPagesElement = () => this.pagesRef.current

  getPageElements = () => Array.from(this.pagesRef.current?.querySelectorAll(`.${PAGE_CLASS}`) || [])

  layout = () => {
    const token = ++this.layoutToken
    if (!this.state.measuring) {
      this.readyPromise = new Promise((resolve) => (this.resolveReady = resolve))
    }
    this.setState({ measuring: true }, async () => {
      const contentPages = await measureContentPages({
        report: this.props.report,
        views: this.props.views,
        branding: this.props.branding,
        measurer: () => this.measurerRef.current,
        isCurrent: () => this.mounted && token === this.layoutToken,
        enableApproval: this.props.enableApproval,
      })
      if (!contentPages) {
        return
      }

      this.setState({ measuring: false, contentPages }, () => {
        if (!this.mounted || token !== this.layoutToken) {
          return
        }
        this.props.onLayout(this.getLayoutInfo())
        this.resolveReady()
      })
    })
  }

  getFrontMatter = () => {
    const { report } = this.props
    const headings = report.blocks.filter((block) => block.type === 'heading' && isPrintable(block))
    return {
      cover: !!report.page.coverPage,
      toc: !!report.page.tableOfContents && headings.length > 0,
      headings,
    }
  }

  getLayoutInfo = () => {
    const { cover, toc } = this.getFrontMatter()
    const contentPages = this.state.contentPages || []
    return {
      pageCount: contentPages.length + (cover ? 1 : 0) + (toc ? 1 : 0),
      overflowCount: contentPages.filter((page) => page.overflow).length,
    }
  }

  renderPage = ({ key, number, total, header = true, footer = true, overflow = false, children }) => {
    const { report, branding, runAt, generatedAt, enableApproval, approval } = this.props
    const geometry = this.getGeometry()
    const inches = (n) => `${n}in`
    const showHeader = header && geometry.headerIn > 0
    // A page without its footer (the cover) still says who prepared the report.
    const showFooter = (footer || enableApproval) && geometry.footerIn > 0
    const footerOn = footer && report.page.footer
    const left = footerOn
      ? footerText({
          generated: formatPrintedDate(generatedAt),
          dataAsOf: runAt ? formatPrintedDate(runAt, { time: true }) : null,
          hasData: this.props.canRun && hasDataBlocks(report),
        })
      : ''
    const prepared =
      enableApproval && approval ? STRINGS.approval.preparedBy(approval.name, formatPrintedDate(approval.at)) : ''
    const right = [prepared, footer && report.page.pageNumbers ? STRINGS.preview.page(number, total) : '']
      .filter(Boolean)
      .join(' · ')

    return (
      <div key={key} className={`${RB}-page-frame`}>
        <span className={`${RB}-page-label`} aria-hidden='true'>
          {number}
        </span>
        <div
          className={`${PAGE_CLASS} ${RB}-paper`}
          data-orientation={geometry.orientation}
          style={{
            width: inches(geometry.widthIn),
            height: inches(geometry.heightIn),
            padding: inches(geometry.marginIn),
            ...imageMaxStyle(geometry),
            ...this.getFontStyle(),
          }}
        >
          {showHeader ? (
            <div className={`${RB}-page-header`} style={{ height: inches(geometry.headerIn) }}>
              <RunningHeader
                branding={branding}
                title={report.title}
                lock={summarizeFilterLocks(report.sessionFilterLocks)}
              />
            </div>
          ) : null}
          <div
            className={`${RB}-page-content`}
            style={{
              height: inches(
                geometry.contentHeightIn + (header ? 0 : geometry.headerIn) + (showFooter ? 0 : geometry.footerIn),
              ),
            }}
          >
            {children}
          </div>
          {showFooter ? (
            <div className={`${RB}-page-footer`} style={{ height: inches(geometry.footerIn) }}>
              {left || right ? <RunningFooter left={left} right={right} /> : null}
            </div>
          ) : null}
          {enableApproval && !approval ? (
            <div className={`${RB}-page-watermark`} aria-hidden='true' data-test='report-page-watermark'>
              <span>{STRINGS.approval.watermark}</span>
            </div>
          ) : null}
        </div>
        {overflow ? (
          <span className={`${RB}-page-overflow`} role='note'>
            {STRINGS.preview.overflow}
          </span>
        ) : null}
      </div>
    )
  }

  renderCells = (page) => {
    const { report, views, dataFormatting, authentication, autoQLConfig } = this.props
    const byId = {}
    report.blocks.forEach((block) => {
      byId[block.id] = block
    })
    const paperProps = {
      showInterpretation: report.page.showInterpretation,
      dataFormatting,
      authentication,
      autoQLConfig,
      canRun: this.props.canRun,
    }

    return page.cells.map((cell) => {
      if (cell.kind === 'table' || cell.kind === 'flow') {
        const block = byId[cell.id]
        if (!block) {
          return null
        }
        return (
          <div key={`${cell.id}:${cell.from}`} className={`${RB}-row`} data-count={1}>
            <Cell block={block}>
              <PaperBlock block={block} view={views[block.id]} mode='page' piece={cell} {...paperProps} />
            </Cell>
          </div>
        )
      }
      const blocks = cell.ids.map((id) => byId[id]).filter(Boolean)
      return (
        <div key={cell.ids.join('+')} className={`${RB}-row`} data-count={blocks.length}>
          {blocks.map((block) => (
            <Cell key={block.id} block={block}>
              <PaperBlock block={block} view={views[block.id]} mode='page' {...paperProps} />
            </Cell>
          ))}
        </div>
      )
    })
  }

  renderPages = () => {
    const { report, branding, runAt, generatedAt } = this.props
    const contentPages = this.state.contentPages || []
    const { cover, toc, headings } = this.getFrontMatter()
    const front = (cover ? 1 : 0) + (toc ? 1 : 0)
    const total = front + contentPages.length
    const pages = []

    if (cover) {
      pages.push(
        this.renderPage({
          key: 'cover',
          number: 1,
          total,
          header: false,
          footer: false,
          children: (
            <CoverPage
              title={report.title}
              lock={summarizeFilterLocks(report.sessionFilterLocks)}
              branding={branding}
              generated={formatPrintedDate(generatedAt)}
              dataAsOf={runAt ? formatPrintedDate(runAt, { time: true }) : ''}
              hasData={this.props.canRun && hasDataBlocks(report)}
              details={this.props.coverDetails || !!report.cover}
              cover={report.cover}
              defaults={coverDefaults(report, this.props.userName)}
              template={!!this.props.isTemplate}
            />
          ),
        }),
      )
    }
    if (toc) {
      const headingPages = getHeadingPages(contentPages, headings)
      const entries = headings.map((block) => ({
        id: block.id,
        text: block.text,
        level: block.level,
        page: headingPages[block.id] != null ? headingPages[block.id] + front : '',
      }))
      pages.push(
        this.renderPage({ key: 'toc', number: cover ? 2 : 1, total, children: <TableOfContents entries={entries} /> }),
      )
    }
    contentPages.forEach((page, index) => {
      pages.push(
        this.renderPage({
          key: `page-${index}`,
          number: front + index + 1,
          total,
          overflow: page.overflow,
          children: this.renderCells(page),
        }),
      )
    })
    return pages
  }

  render() {
    const { report, views, dataFormatting, authentication, autoQLConfig } = this.props
    const geometry = this.getGeometry()
    const { measuring, contentPages } = this.state

    return (
      <div className={`${RB}-preview`} data-test='report-builder-preview'>
        {measuring ? (
          <LayoutMeasurer
            ref={this.measurerRef}
            blocks={report.blocks}
            views={views}
            geometry={geometry}
            fontStyle={this.getFontStyle()}
            paperProps={{
              showInterpretation: report.page.showInterpretation,
              dataFormatting,
              authentication,
              autoQLConfig,
              canRun: this.props.canRun,
            }}
          />
        ) : null}
        {/* At the builder's zoom; the measurer above stays at true size, so the pages break where they print. */}
        <ZoomFrame zoom={this.props.zoom} onFit={this.props.onFit}>
          <div className={`${RB}-preview-pages`} ref={this.pagesRef} data-measuring={measuring || undefined}>
            {contentPages ? (
              this.renderPages()
            ) : (
              <div className={`${RB}-preview-status`}>{STRINGS.preview.measuring}</div>
            )}
          </div>
        </ZoomFrame>
      </div>
    )
  }
}
