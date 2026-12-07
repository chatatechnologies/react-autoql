// Test helpers for the NDJSON session stream. jsdom has neither fetch nor
// TextDecoder, so these stand in for both.
import { TextDecoder, TextEncoder } from 'util'

export const installTextCoding = () => {
  global.TextDecoder = global.TextDecoder ?? TextDecoder
  global.TextEncoder = global.TextEncoder ?? TextEncoder
}

export const ndjson = (lines) =>
  lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')

const abortError = () => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })

/**
 * A 200 response whose body hands out `chunks` one read at a time. A chunk that is a
 * function is awaited first, so a test can hold the stream open mid-way. Reads
 * reject with an AbortError once `signal` aborts, as a real fetch body does.
 */
export const streamResponse = (chunks, { signal } = {}) => {
  const encoder = new TextEncoder()
  let index = 0

  const reader = {
    read: async () => {
      if (signal?.aborted) {
        throw abortError()
      }

      if (index >= chunks.length) {
        return { value: undefined, done: true }
      }

      let chunk = chunks[index++]

      if (typeof chunk === 'function') {
        chunk = await new Promise((resolve, reject) => {
          signal?.addEventListener('abort', () => reject(abortError()))
          Promise.resolve(chunk()).then(resolve)
        })
      }

      return { value: encoder.encode(chunk), done: false }
    },
    cancel: jest.fn(() => Promise.resolve()),
  }

  return { ok: true, status: 200, body: { getReader: () => reader } }
}

export const resultLines = (data, statuses = []) =>
  ndjson([...statuses.map((status) => ({ type: 'status', data: status })), { type: 'result', data }]) + '\n'

export const httpErrorResponse = (status, data) => ({
  ok: false,
  status,
  text: async () => (data === undefined ? '' : JSON.stringify(data)),
})

/**
 * Routes fetch through `post(url, body, init)`, a jest.fn with the same contract the
 * axios mocks had: resolve { data } for a result line, reject { response } for an
 * HTTP error before the stream starts.
 */
export const installFetchFromPost = (post) => {
  global.fetch = jest.fn((url, init) =>
    Promise.resolve(post(url, JSON.parse(init.body), init)).then(
      (response) => streamResponse([resultLines(response?.data)], { signal: init.signal }),
      (error) => httpErrorResponse(error?.response?.status ?? 500, error?.response?.data),
    ),
  )
  return global.fetch
}
