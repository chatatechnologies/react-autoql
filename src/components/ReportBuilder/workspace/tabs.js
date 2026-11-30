import {
  BATCH_LEASE_MS,
  BATCH_LEASE_STORAGE_KEY,
  PENDING_LOCKS_STORAGE_KEY,
  PENDING_TITLES_STORAGE_KEY,
  STOPPED_BATCHES_STORAGE_KEY,
  TAB_WIDTHS_STORAGE_KEY,
  TABS_STORAGE_KEY,
} from './reportsConstants'

// The reports open as tabs in the workspace: which ones, in order, per data source, kept in this browser so
// they're there next time, and the widths their edges were dragged to. Both are kept under the host's storage
// prefix, so a host that clears its own keys on sign-out forgets them too (the prefix 'chata.' gives the wealth
// app's chata.reportTabs and chata.reportTabWidths, in the same format). With no prefix nothing is remembered.
// What's stored is read defensively: it may be old or hand-edited. Ids no longer in the list are the
// workspace's to drop once the list is in.

// More than anyone keeps open: a bound on what's kept.
const MAX_TABS = 30

// No tab is narrower (ReportTabs); a stored width outside these is ignored.
export const MIN_TAB_WIDTH = 96
const MAX_STORED_TAB_WIDTH = 4000

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// Where a prefix keeps a value; null without a prefix, when there's nowhere to keep it.
const keyFor = (prefix, name) => (typeof prefix === 'string' ? `${prefix}${name}` : null)

// A data source's entry in what's stored. A host with no data source keeps its tabs under ''.
const entryOf = (sourceId) => (sourceId === undefined || sourceId === null ? '' : String(sourceId))

// Everything kept under a key, by data source: {} when there's nothing there that can be used.
const readAll = (key) => {
  if (!key) {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : null
    return isObject(parsed) ? parsed : {}
  } catch (error) {
    return {}
  }
}

// Writes back what's kept under a key, or removes the key once no data source has anything there. Called
// inside the saves' own try, which takes what storage throws.
const writeAll = (key, all) => {
  if (Object.keys(all).length > 0) {
    window.localStorage.setItem(key, JSON.stringify(all))
  } else {
    window.localStorage.removeItem(key)
  }
}

// ---------------------------------------------------------------- open tabs

// The tabs left open on this data source, oldest first.
export const loadOpenTabs = (prefix, sourceId) => {
  const ids = readAll(keyFor(prefix, TABS_STORAGE_KEY))[entryOf(sourceId)]
  if (!Array.isArray(ids)) {
    return []
  }
  const valid = ids.filter((id) => typeof id === 'string' && id.length > 0)
  return Array.from(new Set(valid)).slice(-MAX_TABS)
}

export const saveOpenTabs = (prefix, sourceId, ids) => {
  const key = keyFor(prefix, TABS_STORAGE_KEY)
  if (!key) {
    return
  }
  try {
    const all = readAll(key)
    if (ids.length > 0) {
      all[entryOf(sourceId)] = ids.slice(-MAX_TABS)
    } else {
      delete all[entryOf(sourceId)]
    }
    writeAll(key, all)
  } catch (error) {
    // Storage full or blocked: the tabs just aren't remembered.
  }
}

// ---------------------------------------------------------------- tab widths

// The widths (px) tabs' edges were dragged to on this data source, for the tabs open there; a tab without one
// fits its title. A width is forgotten with its tab.
export const loadTabWidths = (prefix, sourceId) => {
  const stored = readAll(keyFor(prefix, TAB_WIDTHS_STORAGE_KEY))[entryOf(sourceId)]
  if (!isObject(stored)) {
    return {}
  }
  const widths = {}
  Object.entries(stored).forEach(([id, width]) => {
    if (typeof width === 'number' && width >= MIN_TAB_WIDTH && width <= MAX_STORED_TAB_WIDTH) {
      widths[id] = Math.round(width)
    }
  })
  return widths
}

export const saveTabWidths = (prefix, sourceId, widths) => {
  const key = keyFor(prefix, TAB_WIDTHS_STORAGE_KEY)
  if (!key) {
    return
  }
  try {
    const all = readAll(key)
    if (Object.keys(widths).length > 0) {
      all[entryOf(sourceId)] = widths
    } else {
      delete all[entryOf(sourceId)]
    }
    writeAll(key, all)
  } catch (error) {
    // Storage full or blocked: the widths just aren't remembered.
  }
}

// The widths for these tabs only (a closed or deleted report's is dropped); the same object when none is.
export const widthsFor = (widths, tabs) => {
  const kept = {}
  tabs.forEach((id) => {
    if (widths[id] !== undefined) {
      kept[id] = widths[id]
    }
  })
  return Object.keys(kept).length === Object.keys(widths).length ? widths : kept
}

// ---------------------------------------------------------------- filter locks still to put on

// More reports than ever wait for their lock at once: a bound on what's kept.
const MAX_PENDING_LOCKS = 50

// The filter lock a report was started for, where the service made it with another (a service before RW-352): kept
// in this browser until the workspace puts it on, so a reload or a closed tab doesn't lose it. By report id, as a
// report's id is its own on any data source. A lock's own shape is the workspace's to check.
export const loadPendingLocks = (prefix) =>
  new Map(
    Object.entries(readAll(keyFor(prefix, PENDING_LOCKS_STORAGE_KEY))).filter(
      ([id, locks]) => id.length > 0 && Array.isArray(locks),
    ),
  )

// `pending` is a Map of report id → lock, oldest first; the newest are kept.
export const savePendingLocks = (prefix, pending) => {
  const key = keyFor(prefix, PENDING_LOCKS_STORAGE_KEY)
  if (!key) {
    return
  }
  try {
    writeAll(key, Object.fromEntries(Array.from(pending).slice(-MAX_PENDING_LOCKS)))
  } catch (error) {
    // Storage full or blocked: a lock waits only while the page is open.
  }
}

// The name of the template a report was started from, which the report is titled with once AutoQL has filled it in:
// the service makes it with its template's document, titled as the report the template was saved from. Kept the same
// way as a pending lock, and for as many reports.
export const loadPendingTitles = (prefix) =>
  new Map(
    Object.entries(readAll(keyFor(prefix, PENDING_TITLES_STORAGE_KEY))).filter(
      ([id, title]) => id.length > 0 && typeof title === 'string' && !!title.trim(),
    ),
  )

// `pending` is a Map of report id → title, oldest first; the newest are kept.
export const savePendingTitles = (prefix, pending) => {
  const key = keyFor(prefix, PENDING_TITLES_STORAGE_KEY)
  if (!key) {
    return
  }
  try {
    writeAll(key, Object.fromEntries(Array.from(pending).slice(-MAX_PENDING_LOCKS)))
  } catch (error) {
    // Storage full or blocked: a title waits only while the page is open.
  }
}

// ---------------------------------------------------------------- one batch at a time (RW-371)

// The lease on making a batch of reports in this browser: { owner, heartbeatAt }, `owner` the tab holding it. Without a
// prefix, nothing is kept, and every tab may make one. Storage that can't be read or written doesn't stop a batch.
const readLease = (key) => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || 'null')
    return isObject(parsed) && typeof parsed.owner === 'string' && typeof parsed.heartbeatAt === 'number'
      ? parsed
      : null
  } catch (error) {
    return null
  }
}

// Who else is making a batch: the tab holding a lease renewed in the last BATCH_LEASE_MS, unless it's `owner`.
export const batchLeaseHolder = (prefix, owner, now = Date.now()) => {
  const key = keyFor(prefix, BATCH_LEASE_STORAGE_KEY)
  const lease = key ? readLease(key) : null
  return lease && lease.owner !== owner && now - lease.heartbeatAt < BATCH_LEASE_MS ? lease.owner : null
}

// Takes (or renews) the lease for `owner`: false while another tab holds it.
export const takeBatchLease = (prefix, owner, now = Date.now()) => {
  const key = keyFor(prefix, BATCH_LEASE_STORAGE_KEY)
  if (!key) {
    return true
  }
  if (batchLeaseHolder(prefix, owner, now)) {
    return false
  }
  try {
    window.localStorage.setItem(key, JSON.stringify({ owner, heartbeatAt: now }))
  } catch (error) {
    // Kept nowhere: this tab goes on.
  }
  return true
}

// Lets another tab make one: only `owner`'s own lease goes.
export const releaseBatchLease = (prefix, owner) => {
  const key = keyFor(prefix, BATCH_LEASE_STORAGE_KEY)
  if (!key || readLease(key)?.owner !== owner) {
    return
  }
  try {
    window.localStorage.removeItem(key)
  } catch (error) {
    // It runs out by itself.
  }
}

// ---------------------------------------------------------------- batches to pick up (RW-387)

// A batch from a template that hasn't run to its end yet (it's under way, was stopped, or its page closed on it):
// { folderName, startedAt }, its folder and when it was first started, so starting the template's batch again picks
// it up there. By data source and template; a bound on how many are kept, the newest kept.
const MAX_STOPPED_BATCHES = 20
const stoppedKey = (sourceId, templateId) => `${entryOf(sourceId)}\n${templateId}`

export const loadStoppedBatch = (prefix, sourceId, templateId) => {
  const entry = readAll(keyFor(prefix, STOPPED_BATCHES_STORAGE_KEY))[stoppedKey(sourceId, templateId)]
  return isObject(entry) && typeof entry.folderName === 'string' && typeof entry.startedAt === 'string' ? entry : null
}

// Keeps `batch` for the template ({ folderName, startedAt }), or, with null, forgets it once it's run to its end.
export const saveStoppedBatch = (prefix, sourceId, templateId, batch) => {
  const key = keyFor(prefix, STOPPED_BATCHES_STORAGE_KEY)
  if (!key) {
    return
  }
  try {
    const all = readAll(key)
    delete all[stoppedKey(sourceId, templateId)]
    if (batch) {
      all[stoppedKey(sourceId, templateId)] = { folderName: batch.folderName, startedAt: batch.startedAt }
    }
    writeAll(key, Object.fromEntries(Object.entries(all).slice(-MAX_STOPPED_BATCHES)))
  } catch (error) {
    // Storage full or blocked: a batch started again counts what was made in its folder that day.
  }
}

// ---------------------------------------------------------------- opening and closing

// `id` open as a tab: where it already is, or at the end.
export const withTabOpen = (tabs, id) => (tabs.includes(id) ? tabs : [...tabs, id])

// `id`'s tab closed. When it was the one shown, the tab to its right shows next (the one to its left for the
// last tab), or the home page (null) when no tab is left.
export const withTabClosed = (tabs, id, shown) => {
  const index = tabs.indexOf(id)
  if (index === -1) {
    return { tabs, shown }
  }
  const rest = tabs.filter((tab) => tab !== id)
  if (shown !== id) {
    return { tabs: rest, shown }
  }
  return { tabs: rest, shown: rest[index] ?? rest[index - 1] ?? null }
}
