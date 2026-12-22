import axios from 'axios'
import { getAuthentication, GENERAL_QUERY_ERROR, UNAUTHENTICATED_ERROR, REQUEST_CANCELLED_ERROR } from 'autoql-fe-utils'

export const SESSIONS_ENDPOINT = '/autoql/api/v1/sessions'
// Not live yet. useAgentSession only fetches models when given an endpoint explicitly.
export const MODELS_ENDPOINT = '/autoql/api/v1/models'

// Used when the models endpoint isn't available yet. The selector still renders from
// this list, so the control never silently disappears; the first entry is the default
// a new thread starts on, and is the model name the API is known to accept.
export const FALLBACK_MODELS = [
  { id: 'gpt-4.1', label: 'GPT-4.1', description: 'Faster, good for direct lookups' },
  { id: 'gpt-5', label: 'GPT-5', description: 'Best for multi-step analysis' },
]

export const isCancelError = (error) => {
  return axios.isCancel?.(error) || error?.name === 'AbortError' || error?.message === REQUEST_CANCELLED_ERROR
}

const getRequestConfig = ({ authentication, cancelToken }) => {
  const { token } = getAuthentication(authentication)

  const config = { headers: {} }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }

  if (cancelToken) {
    config.cancelToken = cancelToken
  }

  return config
}

const getUrl = ({ authentication, path }) => {
  const { domain, apiKey } = getAuthentication(authentication)
  const url = `${domain}${path}`
  return apiKey ? `${url}?key=${apiKey}` : url
}

// Every error the UI sees goes through here, so a failure always has a message we
// can put in an error item rather than an empty bubble. The status and the request
// that caused it are logged and carried on the rejection, because the server's own
// text ("Internal Service Error…") says nothing about which call failed or why.
const normalizeError = (error, context = {}) => {
  if (isCancelError(error)) {
    return { message: REQUEST_CANCELLED_ERROR, isCancelled: true }
  }

  const status = error?.response?.status
  const responseData = error?.response?.data

  console.error(
    `[AgentMessenger] ${context.method ?? 'request'} failed` +
      `${status ? ` with HTTP ${status}` : ''} — ${context.path ?? ''}`,
    { requestBody: context.body, responseData, error },
  )

  if (status === 401 || status === 403) {
    return { message: UNAUTHENTICATED_ERROR, status }
  }

  // `detail` is always the best text we have for the failure, so it is always what
  // the message says. `detail` can also be a validation array, which is not text -
  // hence the string check.
  const detail = typeof responseData?.detail === 'string' ? responseData.detail.trim() : ''

  // 409 means the session the thread was resuming has closed. The caller recovers by
  // starting a new one, so this is flagged separately from the message itself.
  const isSessionExpired = status === 409

  // ...but only on 409 is that text a sentence the API wrote for the reader
  // ("Session has already completed…"), and so only there is it spoken as an agent
  // message instead of boxed up as a failure. Every other status keeps the error
  // item: the backend is FastAPI-shaped, so an HTTPException puts its message on
  // `detail` too, and a 404 from a resume or a 500 would otherwise be typed out as a
  // normal reply - no error styling, no retry, and a thread left open to fail the
  // same way on every follow-up.
  if (detail && isSessionExpired) {
    return { message: detail, status, responseData, isConversational: true, isSessionExpired }
  }

  const responseMessage = detail || responseData?.message || responseData?.error

  return { message: responseMessage || GENERAL_QUERY_ERROR, status, responseData, isSessionExpired }
}

/**
 * The create response carries a top level session_id; the resume response carries
 * response_items only. Returning null (not undefined) for a missing session_id lets
 * the reducer tell "no id in this response" apart from "the id is gone", so a resume
 * never clears the session the thread already established.
 *
 * meta_data says where the agent got to (`phase`) and whether the session is still
 * open (`session_status`). Both are lower-cased and trimmed here so a stray "Completed"
 * doesn't leave the thread accepting messages the server will reject.
 */
const normalizeSessionResponse = (response) => {
  const data = response?.data ?? {}
  const metaData = data.meta_data ?? {}

  const readToken = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

  return {
    sessionId: data.session_id ?? null,
    responseItems: Array.isArray(data.response_items) ? data.response_items : [],
    phase: readToken(metaData.phase) || null,
    sessionStatus: readToken(metaData.session_status) || null,
  }
}

const getStreamUrl = ({ authentication, path }) => {
  const url = getUrl({ authentication, path })
  return `${url}${url.includes('?') ? '&' : '?'}stream=true`
}

const getStreamHeaders = (authentication) => {
  const { token } = getAuthentication(authentication)
  const headers = { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  return headers
}

// Errors raised before the first line (auth, 404, 409, 423 session busy) are plain
// HTTP errors with a JSON body, same as before streaming. Shaped like an axios error
// so normalizeError treats both paths the same.
const readHttpError = async (response) => {
  let data
  try {
    const text = await response.text()
    try {
      data = JSON.parse(text)
    } catch (error) {
      data = text
    }
  } catch (error) {
    data = undefined
  }

  return { response: { status: response.status, data } }
}

// With the debug prop on, logs the stream as it arrives, with the time since the
// request was sent - lines spread over the run mean it is streaming, lines all at the
// end mean something between the backend and the browser is buffering it.
const createStreamLog = (method, debug) => {
  if (!debug) {
    return () => {}
  }

  const startedAt = Date.now()
  return (...args) => console.log(`[AgentMessenger stream] ${method} +${Date.now() - startedAt}ms`, ...args)
}

// Calls onLine for every line of the body as it arrives. Without a readable body
// (an older browser) the lines all come at once when the response finishes, so the
// result is the same, just without the progress in between.
const readLines = async (response, onLine, log = () => {}) => {
  const reader = response.body?.getReader?.()

  if (!reader) {
    log('no readable body - reading the whole response at once (no progress possible)')
    const text = await response.text()
    for (const line of text.split('\n')) {
      if (onLine(line)) {
        return
      }
    }
    return
  }

  const decoder = new TextDecoder()
  let buffer = ''

  for (;;) {
    const { value, done } = await reader.read()

    if (done) {
      log('stream closed')
      break
    }

    log(`chunk received: ${value?.length ?? 0} bytes`)
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    // An unfinished last line waits for the next chunk.
    buffer = lines.pop()

    for (const line of lines) {
      if (onLine(line)) {
        reader.cancel?.().catch?.(() => {})
        return
      }
    }
  }

  buffer += decoder.decode()
  onLine(buffer)
}

/**
 * POSTs with ?stream=true and reads the NDJSON body: a `status` line per stage of the
 * run (passed to onStatus as { text, phase }), then either a `result` line whose data
 * is the same body the plain JSON request returns, or an `error` line carrying
 * { status_code, detail } like an HTTP error would.
 *
 * Status lines are not a fixed sequence: a run stops when a phase needs the user's
 * input, so there may be one line, or the first may already be "Fetching data…".
 * Blank lines are keep-alives the backend sends about every 15s during a long phase.
 *
 * Aborting the signal cancels the fetch, and the backend cancels the run with it.
 */
const streamSession = async ({ method, path, body, authentication, signal, onStatus, debug }) => {
  const log = createStreamLog(method, debug)
  const url = getStreamUrl({ authentication, path })
  log('request sent', url.replace(/key=[^&]*/, 'key=…'))
  signal?.addEventListener?.('abort', () => log('aborted by the client (Stop / closed thread)'))

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: getStreamHeaders(authentication),
      body: JSON.stringify(body),
      signal,
    })

    log(`response headers: HTTP ${response.status}, content-type ${response.headers?.get?.('content-type')}`)

    if (!response.ok) {
      throw await readHttpError(response)
    }

    let result
    let streamError

    await readLines(
      response,
      (line) => {
        const text = line.trim()

        if (!text) {
          log('keep-alive (blank line)')
          return false
        }

        let parsed
        try {
          parsed = JSON.parse(text)
        } catch (error) {
          console.warn('[AgentMessenger] skipped an unreadable stream line', text)
          return false
        }

        const { type, data } = parsed ?? {}
        log(`line: ${type}`, type === 'result' ? '(final response body)' : data)

        if (type === 'result') {
          result = data ?? {}
          return true
        }

        if (type === 'error') {
          streamError = { response: { status: data?.status_code, data: { detail: data?.detail } } }
          return true
        }

        if (type === 'status' && typeof data?.text === 'string' && data.text.trim()) {
          onStatus?.({
            text: data.text.trim(),
            phase: typeof data.phase === 'string' ? data.phase.trim().toLowerCase() || null : null,
          })
        }

        return false
      },
      log,
    )

    if (streamError) {
      throw streamError
    }

    // A stream that closes with neither a result nor an error gets the same generic
    // message as any other failure.
    if (!result) {
      throw new Error('Stream ended without a result')
    }

    return normalizeSessionResponse({ data: result })
  } catch (error) {
    throw normalizeError(error, { method, path, body })
  }
}

// llm_model is left out for now - the backend picks the model.
export const createSession = ({ userInquiry, authentication, signal, onStatus, debug }) =>
  streamSession({
    method: 'createSession',
    path: SESSIONS_ENDPOINT,
    body: { user_inquiry: userInquiry },
    authentication,
    signal,
    onStatus,
    debug,
  })

export const ANALYZE_DATASET_ENDPOINT = `${SESSIONS_ENDPOINT}/analyze-dataset`

// Starts a session whose first message is `question`, asked about the given datasets
// (each { columns, rows, additional_context? }) instead of data the agent fetches
// itself. Same response as createSession, so its session_id can be resumed.
export const analyzeDataset = ({ question, datasets, authentication, signal, onStatus, debug }) =>
  streamSession({
    method: 'analyzeDataset',
    path: ANALYZE_DATASET_ENDPOINT,
    body: { question, datasets },
    authentication,
    signal,
    onStatus,
    debug,
  })

// A resume sent while the previous run is still being cancelled (eg. right after Stop)
// gets 423 (session busy) until the backend lets go of the session, usually within a
// second or two. It's retried quietly for up to this long before the 423 is shown.
export const SESSION_BUSY_RETRY_MS = 3000
export const SESSION_BUSY_RETRY_DELAY_MS = 500

// Settles as cancelled if the signal aborts first, so Stop still works mid-wait.
const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const cancelled = { message: REQUEST_CANCELLED_ERROR, isCancelled: true }

    if (signal?.aborted) {
      reject(cancelled)
      return
    }

    const timer = setTimeout(resolve, ms)
    signal?.addEventListener?.(
      'abort',
      () => {
        clearTimeout(timer)
        reject(cancelled)
      },
      { once: true },
    )
  })

export const resumeSession = async ({ sessionId, userInquiry, authentication, signal, onStatus, debug }) => {
  const startedAt = Date.now()

  for (;;) {
    try {
      return await streamSession({
        method: 'resumeSession',
        path: `${SESSIONS_ENDPOINT}/${sessionId}/resume`,
        body: { user_inquiry: userInquiry },
        authentication,
        signal,
        onStatus,
        debug,
      })
    } catch (error) {
      if (error?.status !== 423 || Date.now() - startedAt + SESSION_BUSY_RETRY_DELAY_MS > SESSION_BUSY_RETRY_MS) {
        throw error
      }

      await wait(SESSION_BUSY_RETRY_DELAY_MS, signal)
    }
  }
}

/**
 * The models endpoint isn't finalized yet, so accept either a list of plain strings
 * or a list of objects, and read the id from whichever key it turns up under.
 */
export const normalizeModels = (data) => {
  const list = Array.isArray(data) ? data : data?.models ?? data?.data?.models ?? []

  if (!Array.isArray(list)) {
    return []
  }

  return list
    .map((model) => {
      if (typeof model === 'string') {
        return { id: model, label: model }
      }

      const id = model?.id ?? model?.llm_model ?? model?.name
      if (!id) {
        return null
      }

      return {
        id,
        label: model.display_name ?? model.label ?? id,
        description: model.description,
      }
    })
    .filter(Boolean)
}

export const fetchModels = ({ authentication, endpoint, cancelToken }) => {
  const url = getUrl({ authentication, path: endpoint || MODELS_ENDPOINT })

  return axios
    .get(url, getRequestConfig({ authentication, cancelToken }))
    .then((response) => normalizeModels(response?.data))
    .catch((error) =>
      Promise.reject(normalizeError(error, { method: 'fetchModels', path: endpoint || MODELS_ENDPOINT })),
    )
}
