// After a save, the answer's toolbar tells the saved queries bookmark in the same conversation's input (QueryInput's
// SavedQueriesMenu), which shows where the query went. An event on the bookmark keeps the two apart: the toolbar
// doesn't need to know who owns the input.
export const QUERY_SAVED_EVENT = 'react-autoql-query-saved'

// Whether there was a shown bookmark to tell. Without one (e.g. on a dashboard), the toolbar says it saved itself.
export const signalQuerySaved = (saveButton) => {
  const bookmark = saveButton
    ?.closest?.('.chat-content-wrapper')
    ?.querySelector?.('.react-autoql-saved-queries-menu-btn')
  if (!bookmark || !bookmark.getClientRects?.().length) {
    return false
  }

  bookmark.dispatchEvent(new CustomEvent(QUERY_SAVED_EVENT))
  return true
}
