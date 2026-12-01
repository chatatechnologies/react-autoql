import React from 'react'
import { deepEqual } from 'autoql-fe-utils'
import { paperFontStyle, sameBrandFonts } from '../model/branding'
import { getPageGeometry } from '../layout/pageGeometry'
import { LayoutMeasurer, measureContentPages } from './preview/PrintPreview'

// How long the editor waits after an edit before laying the pages out again.
const DEBOUNCE_MS = 250

// Where the editor's pages break: the report's printable blocks laid out offscreen exactly as the preview
// lays them out, and put onto pages by the same rules, so the editor's pages break where the PDF does.
// Calls onPages with the content pages (paginate's), after each change has settled. Renders only the
// measurer, which must sit outside the zoom (ZoomFrame) so it measures true sizes. It starts once the space
// it's in has a size, so where nothing can be laid out (jsdom, a builder still hidden) there's no measurer
// and nothing is reported; the editor then shows one sheet. With `enableApproval`, every page keeps its footer's
// room, as the preview's do.
export class EditorPagination extends React.Component {
  static defaultProps = {
    onPages: () => {},
    debounceMs: DEBOUNCE_MS,
    enableApproval: false,
  }

  anchorRef = React.createRef()
  measurerRef = React.createRef()
  token = 0
  state = { active: false }

  componentDidMount() {
    this.mounted = true
    if (!this.activateIfLaidOut() && typeof ResizeObserver !== 'undefined') {
      const space = this.anchorRef.current?.parentElement
      if (space) {
        this.spaceObserver = new ResizeObserver(() => this.activateIfLaidOut())
        this.spaceObserver.observe(space)
      }
    }
  }

  activateIfLaidOut = () => {
    const space = this.anchorRef.current?.parentElement
    if (this.state.active || !space || !(space.getBoundingClientRect().width > 0)) {
      return this.state.active
    }
    this.spaceObserver?.disconnect()
    this.setState({ active: true }, () => this.schedule(0))
    return true
  }

  // The measurer only changes with the report, and with the organisation's fonts.
  shouldComponentUpdate(nextProps, nextState) {
    return (
      nextState.active !== this.state.active ||
      nextProps.report !== this.props.report ||
      nextProps.views !== this.props.views ||
      nextProps.canRun !== this.props.canRun ||
      nextProps.canCapture !== this.props.canCapture ||
      nextProps.enableApproval !== this.props.enableApproval ||
      !sameBrandFonts(nextProps.branding, this.props.branding) ||
      !deepEqual(nextProps.dataFormatting, this.props.dataFormatting)
    )
  }

  componentDidUpdate(prevProps) {
    if (!this.state.active) {
      return
    }
    if (
      prevProps.report !== this.props.report ||
      prevProps.views !== this.props.views ||
      prevProps.enableApproval !== this.props.enableApproval ||
      !sameBrandFonts(prevProps.branding, this.props.branding) ||
      !deepEqual(prevProps.dataFormatting, this.props.dataFormatting)
    ) {
      this.schedule(this.props.debounceMs)
    }
  }

  componentWillUnmount() {
    this.mounted = false
    this.token += 1
    clearTimeout(this.timer)
    this.spaceObserver?.disconnect()
  }

  schedule = (ms) => {
    clearTimeout(this.timer)
    this.timer = setTimeout(this.layout, ms)
  }

  layout = async () => {
    const token = ++this.token
    const pages = await measureContentPages({
      report: this.props.report,
      views: this.props.views,
      branding: this.props.branding,
      measurer: () => this.measurerRef.current,
      isCurrent: () => this.mounted && token === this.token,
      estimate: false,
      enableApproval: this.props.enableApproval,
    })
    if (pages && this.mounted && token === this.token) {
      this.props.onPages(pages)
    }
  }

  render() {
    const { report, views, branding, dataFormatting, authentication, autoQLConfig, canRun, canCapture } = this.props
    if (!this.state.active) {
      return <span ref={this.anchorRef} hidden />
    }
    return (
      <LayoutMeasurer
        ref={this.measurerRef}
        blocks={report.blocks}
        views={views}
        // As the pages are laid out: an Image block's picture is as tall as the page leaves it room for.
        geometry={getPageGeometry(report.page, { approval: this.props.enableApproval })}
        fontStyle={paperFontStyle(report.page, branding)}
        paperProps={{
          showInterpretation: report.page.showInterpretation,
          dataFormatting,
          authentication,
          autoQLConfig,
          canRun,
          canCapture,
        }}
      />
    )
  }
}
