import { saveQuery, fetchSavedQueries, leaveSavedQuery, toSavedQueryUsers, getAuthentication } from 'autoql-fe-utils'

// The components' view of the saved / shared queries API (autoql-fe-utils savedQueryService). Saving takes the
// executed query's id, the recipients and a message; the components work with a "share":
//
//   { id, projectId, query: { query, ...settings }, note, created_at (ISO), shared_by: { id, email }, recipients, isOwn }
//
// Shares are live: the question runs again with the viewer's own access when it's opened. Its settings are stored
// with it, as dashboard tile fields: how it runs in `request`, how it's shown in `display_config`.

// The query's settings that change the request (see getTileRequestParams). Everything else but the question and
// its id goes in display_config.
const REQUEST_FIELDS = ['filters', 'columnSelects', 'displayOverrides', 'orders', 'tableFilters']
const NOT_STORED_FIELDS = ['query', 'queryId']

// The fields of an object that are set, or undefined when there are none.
const pickSet = (object = {}, isPicked) => {
  const entries = Object.entries(object).filter(([field, value]) => value !== undefined && isPicked(field))
  return entries.length ? Object.fromEntries(entries) : undefined
}

const toRequest = (query) => pickSet(query, (field) => REQUEST_FIELDS.includes(field))
const toDisplayConfig = (query) =>
  pickSet(query, (field) => !REQUEST_FIELDS.includes(field) && !NOT_STORED_FIELDS.includes(field))

const toISODate = (value) => {
  if (!value) {
    return undefined
  }
  const date = new Date(value)
  return isNaN(date.getTime()) ? undefined : date.toISOString()
}

const toPerson = (user) =>
  user && {
    id: user.user_id,
    email: user.user_email ?? (String(user.user_id).includes('@') ? user.user_id : undefined),
    sharedAt: toISODate(user.shared_at),
  }

const blankToUndefined = (value) => (value === null || value === '' ? undefined : value)

// A saved query from the API as the components' share:
//   { id, text, message, request, display_config, created_by_id, created_by_email, created_at (ISO), is_owner,
//     users: [{ user_id, user_email, shared_at }], project_id, organization_id }
// `users` are the recipients; the creator isn't among them. The executed query's id isn't returned.
export const normalizeSavedQuery = (savedQuery = {}) => ({
  id: savedQuery.id,
  projectId: savedQuery.project_id,
  query: { ...savedQuery.display_config, ...savedQuery.request, query: savedQuery.text },
  note: blankToUndefined(savedQuery.message),
  created_at: toISODate(savedQuery.created_at),
  shared_by: {
    id: blankToUndefined(savedQuery.created_by_id),
    email: blankToUndefined(savedQuery.created_by_email),
  },
  recipients: (savedQuery.users || []).map(toPerson).filter(Boolean),
  isOwn: !!savedQuery.is_owner,
})

// The server's error body ({ message, reference_id }) as an Error for onErrorCallback.
const MESSAGES_BY_REFERENCE = {
  '1.1.530': 'This query belongs to another project, so it can’t be shared from here.',
  '1.1.531': 'That query couldn’t be found.',
  '1.1.401': 'You’re not signed in.',
  '1.1.400': 'The share couldn’t be sent. Check the email addresses and try again.',
}
export const toShareError = (error, fallback) => {
  if (error instanceof Error) {
    return error
  }
  const message = MESSAGES_BY_REFERENCE[error?.reference_id] || error?.message || fallback
  return Object.assign(new Error(message), { referenceId: error?.reference_id })
}

export const createShare = ({ recipients = [], note, query, authentication } = {}) =>
  saveQuery({
    ...getAuthentication(authentication),
    queryId: query?.queryId,
    users: toSavedQueryUsers(recipients),
    message: note,
    request: toRequest(query),
    displayConfig: toDisplayConfig(query),
  })
    .then((savedQuery) => {
      const share = normalizeSavedQuery(savedQuery)
      // Fill in what the response may not echo back.
      return {
        ...share,
        isOwn: true,
        query: { ...query, ...share.query, query: share.query.query || query?.query },
        recipients: share.recipients.length ? share.recipients : recipients.map((email) => ({ email, id: email })),
      }
    })
    .catch((error) => Promise.reject(toShareError(error, 'The query couldn’t be shared.')))

// Save a query for yourself: a share with no recipients.
export const saveQueryForMe = ({ query, authentication } = {}) =>
  createShare({ recipients: [], query, authentication }).catch((error) =>
    Promise.reject(toShareError(error, 'The query couldn’t be saved.')),
  )

export const listShares = (authentication) =>
  fetchSavedQueries(getAuthentication(authentication))
    .then((items) => (items || []).map(normalizeSavedQuery))
    .catch((error) => Promise.reject(toShareError(error, 'Shared queries couldn’t be loaded.')))

// Leaves the saved query: it's gone from this viewer's list only.
export const deleteShare = (id, authentication) =>
  leaveSavedQuery({ ...getAuthentication(authentication), savedQueryId: id }).catch((error) =>
    Promise.reject(toShareError(error, 'The share couldn’t be removed.')),
  )
