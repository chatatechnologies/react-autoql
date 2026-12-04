import { v4 as uuid } from 'uuid'
import { clipped } from '../model/text'
import { ReportsApiError } from '../run/reportsApi'
import { REPORTS_STRINGS } from './reportsStrings'

// Reports as the workspace keeps them in AutoQL's report service: new ids, clean documents, comparing a report
// with its stored copy, and the one line to show when something fails.
//
// A report is the builder's JSON. Its Data blocks carry what was captured when they were added (plain rows and
// settings), but never a live query response, which holds functions: `queryResponse` is stripped at any depth
// before anything is sent.

const S = REPORTS_STRINGS

// The service's limit on a title, in characters (code points).
export const REPORT_TITLE_MAX = 200

// The service's limit on a folder's or a tag's name, in characters (code points), once trimmed.
export const ORGANIZER_NAME_MAX = 80

// A report for each household (RW-353): the folder suggested for them, named for the template and the day, within a
// folder name's length.
export const batchFolderName = (title, date) => {
  const day = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
  const room = ORGANIZER_NAME_MAX - Array.from(S.batch.folder('', day)).length
  return S.batch.folder(clipped((title || '').trim() || S.untitled, room), day)
}

// The folder a batch goes into (RW-387): the name given for it, trimmed, or, with none given, the one suggested. A
// name given is never cut: two long names cut alike would be one folder. One too long is turned down where the folder
// is made, and Start from a template says so before it gets there.
export const batchFolderOf = (name, title, date) => {
  const given = typeof name === 'string' ? name.trim() : ''
  return given || batchFolderName(title, date)
}

// Whether two folder names are one folder's: the service takes a name once, whatever its case.
export const sameFolderName = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()

// A batch of a template's reports that stopped before its end (Stop, or the page closed on it) is picked up by the
// template's next batch into the same folder, while it's been less than PICK_UP_DAYS since it was first started:
// that batch counts what the stopped one made there since then (RW-387).
export const PICK_UP_DAYS = 7
export const picksUp = (stopped, folderName, now = new Date()) =>
  !!stopped &&
  sameFolderName(stopped.folderName, folderName) &&
  now - new Date(stopped.startedAt) < PICK_UP_DAYS * 24 * 60 * 60 * 1000

// What a batch counts as made already in its folder, and doesn't make again (RW-371, RW-387): picked up, those made
// since the stopped batch was first started (`since`, give or take the service's clock); new, those made the same day
// (this browser's) as it starts. One that doesn't say when it was made isn't counted, so it's made again rather than
// skipped for good.
const CLOCK_SLACK_MS = 10 * 60 * 1000
export const madeForBatch = (createdAt, { startedAt, since = null }) => {
  if (!createdAt) {
    return false
  }
  const made = new Date(createdAt)
  return since ? made - new Date(since) >= -CLOCK_SLACK_MS : made.toDateString() === new Date(startedAt).toDateString()
}

// How big a report is as the service counts it, and how big adding to one may make it (model/size.js).
export { REPORT_ADD_MAX_BYTES, reportBytes, utf8Length } from '../model/size'

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// A deep copy without any `queryResponse`, wherever it sits.
export const stripQueryResponses = (value) => {
  if (Array.isArray(value)) {
    return value.map(stripQueryResponses)
  }
  if (!isObject(value)) {
    return value
  }
  const out = {}
  Object.entries(value).forEach(([key, child]) => {
    if (key !== 'queryResponse') {
      out[key] = stripQueryResponses(child)
    }
  })
  return out
}

// A new report or block id. A UUID: the service takes nothing else for a report.
export const newReportId = () => uuid()

// A report's name in lists and tabs: its title, or "Untitled report".
export const titleOf = (report) => (typeof report?.title === 'string' ? report.title.trim() : '') || S.untitled

// Counted the way the service counts it: in code points, so an emoji is one.
export const isTitleTooLong = (report) =>
  typeof report?.title === 'string' && Array.from(report.title).length > REPORT_TITLE_MAX

// ---------------------------------------------------------------- comparing with the stored copy

const toJson = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

const equalJson = (a, b) => {
  if (a === b) {
    return true
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((item, i) => equalJson(item, b[i]))
  }
  if (!isObject(a) || !isObject(b)) {
    return false
  }
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) {
    return false
  }
  return keys.every((key) => key in b && equalJson(a[key], b[key]))
}

// The same document, as JSON: key order doesn't count, and what JSON drops (undefined, functions) isn't there.
export const sameJson = (a, b) => equalJson(toJson(a), toJson(b))

const blocksOf = (report) => (Array.isArray(report?.blocks) ? report.blocks : [])

const withoutBlocks = (report) => {
  const rest = { ...report }
  delete rest.blocks
  return rest
}

// The blocks `server` has and `base` doesn't, when that is all that differs — what "Add to Report…" does to a
// report open in another tab. Null when the stored copy changed in any other way: it was edited somewhere else.
export const blocksAddedOnServer = (base, server) => {
  if (!base) {
    return null
  }
  const baseBlocks = blocksOf(base)
  const serverBlocks = blocksOf(server)
  const known = new Set(baseBlocks.map((block) => block?.id))
  if (!sameJson(withoutBlocks(base), withoutBlocks(server))) {
    return null
  }
  if (
    !sameJson(
      serverBlocks.filter((block) => known.has(block?.id)),
      baseBlocks,
    )
  ) {
    return null
  }
  return serverBlocks.filter((block) => !known.has(block?.id))
}

// The report with `added` at the end, leaving out any block it already has.
export const withBlocksAdded = (report, added) => {
  const blocks = blocksOf(report)
  const have = new Set(blocks.map((block) => block?.id))
  const missing = added.filter((block) => !have.has(block?.id))
  return missing.length ? { ...report, blocks: [...blocks, ...missing] } : report
}

// What a block is called when it's on its way into a report: the tile's title, or the question in quotes.
export const describeBlock = (block) => {
  const source = block?.source
  if (source?.type === 'tile') {
    return source.snapshot?.tileTitle || S.capture.thisTile
  }
  return source?.query ? S.capture.quoted(source.query) : S.capture.thisAnswer
}

// ---------------------------------------------------------------- what went wrong

// What's done to folders and tags, rather than to reports.
const ORGANIZER_ACTIONS = ['organizers', 'folder', 'deleteFolder', 'tag', 'deleteTag']

// What's done to templates and their categories (Save as template, Manage templates, a template being edited).
const TEMPLATE_ACTIONS = [
  'saveTemplate',
  'templateDetails',
  'publish',
  'unpublish',
  'deleteTemplate',
  'openTemplate',
  'editTemplate',
  'discardChanges',
]
const CATEGORY_ACTIONS = ['categories', 'category', 'deleteCategory']

// The one line to show for a failed call ('load', 'open', 'save', 'add' or 'delete'; for folders and tags
// 'organizers', 'folder', 'deleteFolder', 'tag', 'deleteTag' and 'organize'; for templates 'templates', 'template',
// 'startFromTemplate', 'fill', 'manageTemplates', 'saveTemplate', 'templateDetails', 'publish', 'unpublish',
// 'deleteTemplate', and for one being edited 'openTemplate', 'editTemplate' and 'discardChanges'; for their categories
// 'categories', 'category' and 'deleteCategory'), and whether trying again
// later can help: it can when the service couldn't be reached or failed, not when it turned the request down. `reason`
// is the line without its lead, for saying it of several at once.
export const describeReportError = (error, action) => {
  const known = error instanceof ReportsApiError
  const status = known ? error.status : 0
  const code = known ? error.code : undefined
  const details = known && isObject(error.details) ? error.details : {}
  const E = S.errors
  let reason
  let retry = false
  if (status === 401) {
    reason = E.signedOut
  } else if (code === 'REPORT_NOT_FOUND') {
    reason = E.notFound
  } else if (code === 'INVALID_PROJECT_ID' || code === 'REPORT_PROJECT_REQUIRED') {
    reason = E.noDataSource
  } else if (status === 413 || code === 'REPORT_TOO_LARGE') {
    reason = E.tooLarge
  } else if (code === 'INVALID_REPORT' && details.reason === 'title_too_long') {
    reason = E.titleTooLong(REPORT_TITLE_MAX)
  } else if (code === 'INVALID_REPORT' && details.reason === 'image_invalid') {
    // An image AutoQL's report service won't keep (RW-392): not a picture's data: URL, too large, or with no size.
    // Images made here pass; one can come in from elsewhere. Someone starting a report from a template can't replace
    // one of its images, so they're told to ask an admin.
    if (action === 'startFromTemplate') {
      reason = E.templateImageUnusable
    } else {
      reason = TEMPLATE_ACTIONS.includes(action) ? E.templateImageInvalid : E.imageInvalid
    }
  } else if (code === 'REPORT_ID_CONFLICT') {
    reason = E.otherDataSource
  } else if (code === 'REPORT_FOLDER_NOT_FOUND') {
    reason = E.folderGone
  } else if (code === 'REPORT_TAG_NOT_FOUND') {
    reason = E.tagGone
  } else if (code === 'REPORT_FOLDER_NAME_TAKEN') {
    reason = E.folderNameTaken
  } else if (code === 'REPORT_TAG_NAME_TAKEN') {
    reason = E.tagNameTaken
  } else if (code === 'REPORT_NAME_INVALID') {
    reason = TEMPLATE_ACTIONS.includes(action)
      ? E.templateNameInvalid
      : CATEGORY_ACTIONS.includes(action)
      ? E.categoryNameInvalid
      : E.nameInvalid
  } else if (code === 'REPORT_TAGS_INVALID') {
    reason = TEMPLATE_ACTIONS.includes(action) ? E.tooManyTemplateTags : E.tooManyTags
  } else if (code === 'REPORT_LIMIT_EXCEEDED') {
    if (action === 'publish' || action === 'templateDetails' || action === 'editTemplate') {
      reason = E.publishLimit
    } else if (TEMPLATE_ACTIONS.includes(action)) {
      reason = E.templateLimit
    } else if (CATEGORY_ACTIONS.includes(action)) {
      reason = E.categoryLimit
    } else {
      reason = ORGANIZER_ACTIONS.includes(action) ? E.organizerLimit : E.reportLimit
    }
  } else if (code === 'REPORT_CATEGORY_NOT_FOUND') {
    reason = E.categoryGone
  } else if (code === 'REPORT_CATEGORY_NAME_EXISTS') {
    reason = E.categoryNameTaken
  } else if (code === 'REPORT_TEMPLATE_CONTAINS_DATA' && details.reason === 'unknown_block_type') {
    reason = E.templateBlockUnknown
  } else if (code === 'REPORT_TEMPLATE_CONTAINS_DATA') {
    reason = E.templateHasData
  } else if (code === 'REPORT_TEMPLATE_BLOCK_NOT_PORTABLE') {
    reason = E.blockNotPortable
  } else if (code === 'REPORT_TEMPLATE_SCOPE_INVALID' || code === 'REPORT_ORGANIZATION_UNKNOWN') {
    reason = E.notYourOrganization
  } else if (code === 'REPORT_ORGANIZATION_UNAVAILABLE') {
    reason = E.organizationUnavailable
    retry = true
  } else if (code === 'REPORT_BULK_REQUEST_INVALID') {
    reason = E.tooManyReports
  } else if (code === 'REPORT_TEMPLATE_NOT_FOUND') {
    // Gone from those who manage it; no longer published, for everyone else.
    reason = TEMPLATE_ACTIONS.includes(action) ? E.templateDeleted : E.templateGone
  } else if (code === 'REPORT_DATA_FILL_IN_PROGRESS') {
    // Saved while AutoQL fills in its data: it goes through once the fill is done.
    reason = E.filling
    retry = true
  } else if (code === 'REPORT_BATCH_UNDER_WAY') {
    // Not the service's: a report for each household is still being made from a template here (RW-353).
    reason = E.batchUnderWay
  } else if (code === 'REPORT_BATCH_ELSEWHERE') {
    // Not the service's either: another tab in this browser is making a batch (RW-371).
    reason = E.batchElsewhere
  } else if (code === 'REPORT_FILL_REJECTED') {
    reason = E.busy
    retry = true
  } else if (code === 'REPORT_VERSION_CONFLICT') {
    // Blocks kept being added elsewhere while it saved (a conflict of any other kind isn't an error).
    reason = E.keptChanging
    retry = true
  } else if (status === 0) {
    reason = E.unreachable
    retry = true
  } else if (status >= 500) {
    reason = E.serverFailed
    retry = true
  } else if (status === 403 && [...TEMPLATE_ACTIONS, ...CATEGORY_ACTIONS, 'manageTemplates'].includes(action)) {
    reason = E.forbidden
  } else {
    reason = E.refused
  }
  return { message: `${E.lead[action] || E.lead.save}: ${reason}.`, reason, retry }
}

// Whether a failed call was the service turning the token away.
export const isUnauthorized = (error) => error instanceof ReportsApiError && error.status === 401

// Whether a failed call was about a report that isn't there (deleted elsewhere, or someone else's).
export const isReportGone = (error) => error instanceof ReportsApiError && error.code === 'REPORT_NOT_FOUND'
