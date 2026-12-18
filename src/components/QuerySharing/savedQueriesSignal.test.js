import { QUERY_SAVED_EVENT, signalQuerySaved } from './savedQueriesSignal'

// A conversation: an answer's save button, and the input's saved queries bookmark
const setupChat = ({ isBookmarkShown = true } = {}) => {
  const chat = document.createElement('div')
  chat.className = 'chat-content-wrapper'
  chat.innerHTML = `
    <button class="react-autoql-save-query-btn"></button>
    <button class="react-autoql-saved-queries-menu-btn"></button>
  `
  document.body.appendChild(chat)
  const bookmark = chat.querySelector('.react-autoql-saved-queries-menu-btn')
  // jsdom lays nothing out
  bookmark.getClientRects = () => (isBookmarkShown ? [{}] : [])
  return { saveButton: chat.querySelector('.react-autoql-save-query-btn'), bookmark }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('signalQuerySaved', () => {
  it('tells the saved queries bookmark in the same conversation', () => {
    const { saveButton, bookmark } = setupChat()
    const onSaved = jest.fn()
    bookmark.addEventListener(QUERY_SAVED_EVENT, onSaved)
    expect(signalQuerySaved(saveButton)).toBe(true)
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('doesn’t when the bookmark isn’t shown, or there isn’t one', () => {
    const { saveButton, bookmark } = setupChat({ isBookmarkShown: false })
    const onSaved = jest.fn()
    bookmark.addEventListener(QUERY_SAVED_EVENT, onSaved)
    expect(signalQuerySaved(saveButton)).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()

    expect(signalQuerySaved(document.createElement('button'))).toBe(false)
    expect(signalQuerySaved(undefined)).toBe(false)
  })
})
