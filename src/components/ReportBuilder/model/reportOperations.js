import { v4 as uuid } from 'uuid'
import { normalizeStyle, snapTableRows } from './reportSchema'
import { normalizeFilterLocks } from './filterLocks'

// Pure, immutable edits to a normalized report. Each returns a new report; inputs are never mutated.

const indexOf = (report, id) => report.blocks.findIndex((block) => block.id === id)

const withBlocks = (report, blocks) => ({ ...report, blocks })

// After the given block, or at the end when there's no (known) anchor.
export const insertBlock = (report, block, afterId) => {
  const blocks = report.blocks.slice()
  const at = afterId ? indexOf(report, afterId) : -1
  blocks.splice(at > -1 ? at + 1 : blocks.length, 0, block)
  return withBlocks(report, blocks)
}

// Puts a block back at `index` (where it was), or at the end if the report has fewer blocks now.
export const insertBlockAt = (report, block, index) => {
  const blocks = report.blocks.slice()
  blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block)
  return withBlocks(report, blocks)
}

export const updateBlock = (report, id, patch) =>
  withBlocks(
    report,
    report.blocks.map((block) => {
      if (block.id !== id) {
        return block
      }
      const next = { ...block, ...patch }
      if (next.type === 'data' && 'rows' in patch) {
        next.rows = snapTableRows(patch.rows)
      }
      return next
    }),
  )

// Merges a style change; a value of '' or undefined removes that key ("follow the theme").
export const updateBlockStyle = (report, id, stylePatch) =>
  withBlocks(
    report,
    report.blocks.map((block) => {
      if (block.id !== id) {
        return block
      }
      const style = normalizeStyle({ ...(block.style || {}), ...stylePatch })
      const { style: previous, ...rest } = block
      return style ? { ...rest, style } : rest
    }),
  )

export const resetBlockStyle = (report, id) =>
  withBlocks(
    report,
    report.blocks.map((block) => {
      if (block.id !== id) {
        return block
      }
      const { style, ...rest } = block
      return rest
    }),
  )

// The block gives way to the given blocks, in order, where it stood.
export const replaceBlock = (report, id, blocks) => {
  const at = indexOf(report, id)
  if (at < 0) {
    return report
  }
  const next = report.blocks.slice()
  next.splice(at, 1, ...blocks)
  return withBlocks(report, next)
}

export const removeBlock = (report, id) =>
  withBlocks(
    report,
    report.blocks.filter((block) => block.id !== id),
  )

export const moveBlock = (report, id, delta) => {
  const from = indexOf(report, id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= report.blocks.length) {
    return report
  }
  const blocks = report.blocks.slice()
  const [block] = blocks.splice(from, 1)
  blocks.splice(to, 0, block)
  return withBlocks(report, blocks)
}

export const duplicateBlock = (report, id) => {
  const block = report.blocks.find((b) => b.id === id)
  if (!block) {
    return { report, id: null }
  }
  const copy = { ...JSON.parse(JSON.stringify(block)), id: uuid() }
  return { report: insertBlock(report, copy, id), id: copy.id }
}

export const updatePageSetup = (report, patch) => ({ ...report, page: { ...report.page, ...patch } })

export const setTitle = (report, title) => ({ ...report, title })

// The report's filter lock, which every question in it is asked with (model/filterLocks.js). None takes it away.
export const setSessionFilterLocks = (report, locks) => {
  const { sessionFilterLocks, ...rest } = report
  const kept = normalizeFilterLocks(locks)
  return kept.length ? { ...report, sessionFilterLocks: kept } : rest
}

// Pointing a data block at a new source clears nothing else: rows stay what the author chose.
export const setDataSource = (report, id, source) => updateBlock(report, id, { source })

// A data block given a new answer: its source and capture change together (a capture without its source
// doesn't print), and how it's shown starts again from that answer — its rows as given, no chosen display.
// `askedHere` marks a question asked in the builder. (Rerun asks any question in the report again: blockView's
// asksQuestion.)
export const replaceDataSource = (report, id, { source, capture, rows, askedHere = false }) =>
  withBlocks(
    report,
    report.blocks.map((block) => {
      if (block.id !== id) {
        return block
      }
      const { displayType, askedHere: previous, ...rest } = block
      return { ...rest, source, capture, rows: snapTableRows(rows), ...(askedHere ? { askedHere: true } : {}) }
    }),
  )
