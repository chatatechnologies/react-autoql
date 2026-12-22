import axios from 'axios'
import { GENERAL_QUERY_ERROR, UNAUTHENTICATED_ERROR } from 'autoql-fe-utils'

import {
  MOCK_CREATE_SESSION_RESPONSE as createSessionResponse,
  MOCK_RESUME_SESSION_RESPONSE as resumeSessionResponse,
} from './mockSessionResponses'
import {
  analyzeDataset,
  createSession,
  resumeSession,
  fetchModels,
  normalizeModels,
  SESSION_BUSY_RETRY_DELAY_MS,
  SESSION_BUSY_RETRY_MS,
} from './sessionService'
import { installFetchFromPost, installTextCoding, ndjson, streamResponse } from './streamTestUtils'

jest.mock('axios')
installTextCoding()

// Stands in for the old axios.post mock: resolve { data } for a result line, reject
// { response } for an HTTP error before the stream starts.
const post = jest.fn()

const waitForCall = async (fn) => {
  for (let i = 0; i < 50 && !fn.mock.calls.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

const authentication = { domain: 'https://example.com', apiKey: 'test-key', token: 'test-token' }

// The exact payloads the API returns, loaded from the captured fixtures so these
// assertions track the real contract rather than a paraphrase of it.
const CREATE_RESPONSE = { data: createSessionResponse }
const RESUME_RESPONSE = { data: resumeSessionResponse }

describe('sessionService', () => {
  beforeEach(() => installFetchFromPost(post))
  afterEach(() => jest.clearAllMocks())

  describe('createSession', () => {
    it('posts { user_inquiry } to the sessions endpoint with auth', async () => {
      post.mockResolvedValueOnce(CREATE_RESPONSE)

      await createSession({ userInquiry: 'How did the Eagles do?', llmModel: 'gpt-4.1', authentication })

      const [url, body, init] = post.mock.calls[0]
      expect(url).toBe('https://example.com/autoql/api/v1/sessions?key=test-key&stream=true')
      expect(body).toEqual({ user_inquiry: 'How did the Eagles do?' })
      expect(init.method).toBe('POST')
      expect(init.headers.Authorization).toBe('Bearer test-token')
    })

    it('returns the session id and response items', async () => {
      post.mockResolvedValueOnce(CREATE_RESPONSE)

      const result = await createSession({ userInquiry: 'hi', llmModel: 'gpt-4.1', authentication })

      expect(result.sessionId).toBe('efe31e82-4e81-4b07-8d58-06fbc6557296')
      expect(result.responseItems).toHaveLength(1)
      expect(result.responseItems[0].type).toBe('text')
    })

    it('surfaces the server message and status on a 500', async () => {
      const serverError = new Error('Request failed with status code 500')
      serverError.response = { status: 500, data: { message: 'Internal Service Error' } }
      post.mockRejectedValueOnce(serverError)

      await expect(createSession({ userInquiry: 'hi', llmModel: 'gpt-4.1', authentication })).rejects.toMatchObject({
        message: 'Internal Service Error',
        status: 500,
      })
    })

    it('reads the phase and session status out of meta_data', async () => {
      post.mockResolvedValueOnce({
        data: {
          session_id: 'abc-123',
          meta_data: { phase: 'Summary', session_status: ' COMPLETED ' },
          response_items: [],
        },
      })

      const result = await createSession({ userInquiry: 'hi', authentication })

      // Lower-cased and trimmed: a stray 'COMPLETED' must still close the session.
      expect(result.phase).toBe('summary')
      expect(result.sessionStatus).toBe('completed')
    })

    it('reports no phase or status when meta_data is absent or empty', async () => {
      post.mockResolvedValueOnce({ data: { session_id: 'abc-123', response_items: [] } })
      await expect(createSession({ userInquiry: 'hi', authentication })).resolves.toMatchObject({
        phase: null,
        sessionStatus: null,
      })

      post.mockResolvedValueOnce({
        data: { session_id: 'abc-123', meta_data: { phase: '', session_status: '' }, response_items: [] },
      })
      await expect(createSession({ userInquiry: 'hi', authentication })).resolves.toMatchObject({
        phase: null,
        sessionStatus: null,
      })
    })

    it('maps a 401 to the unauthenticated error', async () => {
      post.mockRejectedValueOnce({ response: { status: 401 } })

      await expect(createSession({ userInquiry: 'hi', llmModel: 'gpt-4.1', authentication })).rejects.toMatchObject({
        message: UNAUTHENTICATED_ERROR,
        status: 401,
      })
    })

    it('flags a 409 `detail` message as conversational, so the agent can speak it', async () => {
      const detail = 'Session has already completed and cannot accept further messages. Please start a new session.'
      post.mockRejectedValueOnce({ response: { status: 409, data: { detail } } })

      await expect(createSession({ userInquiry: 'hi', authentication })).rejects.toMatchObject({
        message: detail,
        isConversational: true,
      })
    })

    // A real failure has to look like one - the backend is FastAPI-shaped, so an
    // HTTPException lands on `detail` as well. The text is still the best thing we
    // have to show, it just isn't spoken as the agent.
    it('keeps a `detail` on any other status as the error text, without speaking it', async () => {
      const detail = 'Session not found'
      post.mockRejectedValueOnce({ response: { status: 404, data: { detail } } })

      const error = await createSession({ userInquiry: 'hi', authentication }).catch((e) => e)
      expect(error.message).toBe(detail)
      expect(error.isConversational).toBeFalsy()
    })

    it('does not speak a `detail` that is a validation array', async () => {
      post.mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ loc: ['body', 'user_inquiry'], msg: 'field required' }] } },
      })

      const error = await createSession({ userInquiry: 'hi', authentication }).catch((e) => e)
      expect(error.message).toBe(GENERAL_QUERY_ERROR)
      expect(error.isConversational).toBeFalsy()
    })

    it('does not speak a `detail` on an auth failure', async () => {
      post.mockRejectedValueOnce({ response: { status: 401, data: { detail: 'Not authenticated' } } })

      const error = await createSession({ userInquiry: 'hi', authentication }).catch((e) => e)
      expect(error.message).toBe(UNAUTHENTICATED_ERROR)
      expect(error.isConversational).toBeFalsy()
    })
  })

  describe('analyzeDataset', () => {
    const datasets = [
      {
        columns: [{ display_name: 'Day of Week', type: 'DATE_STRING', precision: 'DOW', dow_style: 'NUM_1_MON' }],
        rows: [[1], [2]],
        additional_context: { text: 'sales by weekday', query_id: 'q_1' },
      },
    ]

    it('posts { question, datasets } to the analyze-dataset endpoint, streamed, with auth', async () => {
      post.mockResolvedValueOnce(CREATE_RESPONSE)

      await analyzeDataset({ question: 'Which weekday was best?', datasets, authentication })

      const [url, body, init] = post.mock.calls[0]
      expect(url).toBe('https://example.com/autoql/api/v1/sessions/analyze-dataset?key=test-key&stream=true')
      expect(body).toEqual({ question: 'Which weekday was best?', datasets })
      expect(init.method).toBe('POST')
      expect(init.headers.Authorization).toBe('Bearer test-token')
    })

    it('returns the session id and response items, like a created session', async () => {
      post.mockResolvedValueOnce(CREATE_RESPONSE)

      const result = await analyzeDataset({ question: 'q', datasets, authentication })

      expect(result.sessionId).toBe('efe31e82-4e81-4b07-8d58-06fbc6557296')
      expect(result.responseItems).toEqual(createSessionResponse.response_items)
    })

    it('rejects with the error body on responseData', async () => {
      const body = { message: 'quota', data: { code: 'BILLING_USAGE_CEILING_REACHED' } }
      post.mockRejectedValueOnce({ response: { status: 402, data: body } })

      await expect(analyzeDataset({ question: 'q', datasets, authentication })).rejects.toMatchObject({
        status: 402,
        message: 'quota',
        responseData: body,
      })
    })
  })

  describe('resumeSession', () => {
    it('posts to the resume path for the given session, without a model', async () => {
      post.mockResolvedValueOnce(RESUME_RESPONSE)

      await resumeSession({ sessionId: 'abc-123', userInquiry: 'go on', llmModel: 'gpt-4.1', authentication })

      const [url, body] = post.mock.calls[0]
      expect(url).toBe('https://example.com/autoql/api/v1/sessions/abc-123/resume?key=test-key&stream=true')
      expect(body).toEqual({ user_inquiry: 'go on' })
    })

    it('returns a null session id, since resume responses carry none', async () => {
      post.mockResolvedValueOnce(RESUME_RESPONSE)

      const result = await resumeSession({ sessionId: 'abc-123', userInquiry: 'go on', authentication })

      expect(result.sessionId).toBeNull()
      // Order is authoritative: this response is table-then-text.
      expect(result.responseItems.map((item) => item.type)).toEqual(['table', 'text'])
      // The shape TableItem passes straight through to SimpleTable.
      const table = result.responseItems[0].data
      expect(table.columns).toHaveLength(22)
      expect(table.rows).toHaveLength(17)
      expect(table.rows.every((row) => row.length === table.columns.length)).toBe(true)
    })
  })

  describe('streaming', () => {
    const RESULT = { session_id: 'abc-123', response_items: [{ type: 'text', data: { text: 'Done.' } }] }
    const respondWith = (chunks) => {
      global.fetch = jest.fn((url, init) => Promise.resolve(streamResponse(chunks, { signal: init.signal })))
    }

    it('passes each status line to onStatus, then resolves with the result line', async () => {
      respondWith([
        ndjson([
          { type: 'status', data: { phase: 'data', text: 'Fetching data…' } },
          { type: 'status', data: { phase: 'Analysis', text: 'Analyzing the fetched data…' } },
          { type: 'result', data: RESULT },
        ]),
      ])
      const onStatus = jest.fn()

      const result = await createSession({ userInquiry: 'hi', authentication, onStatus })

      // No fixed sequence: this run starts mid-way at "Fetching data…".
      expect(onStatus.mock.calls.map(([status]) => status)).toEqual([
        { phase: 'data', text: 'Fetching data…' },
        { phase: 'analysis', text: 'Analyzing the fetched data…' },
      ])
      expect(result.sessionId).toBe('abc-123')
      expect(result.responseItems).toEqual(RESULT.response_items)
    })

    it('reassembles lines split across chunks and skips keep-alive blank lines', async () => {
      const line = JSON.stringify({ type: 'result', data: RESULT })
      respondWith([
        '\n',
        '{"type":"status","data":{"phase":"planning","te',
        'xt":"Thinking…"}}\n\n\n',
        line.slice(0, 10),
        line.slice(10),
      ])
      const onStatus = jest.fn()

      const result = await createSession({ userInquiry: 'hi', authentication, onStatus })

      expect(onStatus).toHaveBeenCalledTimes(1)
      expect(onStatus).toHaveBeenCalledWith({ phase: 'planning', text: 'Thinking…' })
      expect(result.responseItems).toEqual(RESULT.response_items)
    })

    it('maps an error line to the same error as an HTTP error with that status and detail', async () => {
      respondWith([
        ndjson([
          { type: 'status', data: { phase: 'data', text: 'Fetching data…' } },
          { type: 'error', data: { status_code: 500, detail: 'The data fetch failed.' } },
        ]),
      ])

      await expect(createSession({ userInquiry: 'hi', authentication })).rejects.toMatchObject({
        message: 'The data fetch failed.',
        status: 500,
      })
    })

    it('shows the generic error when the stream ends with no result and no error', async () => {
      respondWith([ndjson([{ type: 'status', data: { phase: 'planning', text: 'Thinking…' } }])])

      await expect(createSession({ userInquiry: 'hi', authentication })).rejects.toMatchObject({
        message: GENERAL_QUERY_ERROR,
      })
    })

    describe('423 (session busy)', () => {
      const BUSY = { response: { status: 423, data: { detail: 'Session is busy' } } }

      beforeEach(() => jest.useFakeTimers())
      afterEach(() => jest.useRealTimers())

      it('retries a resume quietly until the session frees up', async () => {
        post.mockRejectedValueOnce(BUSY).mockRejectedValueOnce(BUSY).mockResolvedValueOnce(RESUME_RESPONSE)

        const request = resumeSession({ sessionId: 'abc-123', userInquiry: 'hi', authentication })
        await jest.advanceTimersByTimeAsync(SESSION_BUSY_RETRY_DELAY_MS * 2)

        await expect(request).resolves.toMatchObject({ sessionId: null })
        expect(post).toHaveBeenCalledTimes(3)
      })

      it('shows the 423 once the session has stayed busy past the retry window', async () => {
        post.mockRejectedValue(BUSY)

        const request = resumeSession({ sessionId: 'abc-123', userInquiry: 'hi', authentication })
        const settled = expect(request).rejects.toMatchObject({ message: 'Session is busy', status: 423 })
        await jest.advanceTimersByTimeAsync(SESSION_BUSY_RETRY_MS + SESSION_BUSY_RETRY_DELAY_MS)

        await settled
        expect(post.mock.calls.length).toBeGreaterThan(1)
      })

      it('does not retry a create, which has no earlier run to wait for', async () => {
        post.mockRejectedValueOnce(BUSY)

        await expect(createSession({ userInquiry: 'hi', authentication })).rejects.toMatchObject({ status: 423 })
        expect(post).toHaveBeenCalledTimes(1)
      })

      it('stops waiting as soon as the request is aborted', async () => {
        post.mockRejectedValue(BUSY)
        const controller = new AbortController()

        const request = resumeSession({
          sessionId: 'abc-123',
          userInquiry: 'hi',
          authentication,
          signal: controller.signal,
        })
        const settled = expect(request).rejects.toMatchObject({ isCancelled: true })
        await jest.advanceTimersByTimeAsync(SESSION_BUSY_RETRY_DELAY_MS / 2)
        controller.abort()

        await settled
        expect(post).toHaveBeenCalledTimes(1)
      })
    })

    it('logs the stream only with debug on', async () => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => {})
      const lines = [
        ndjson([
          { type: 'status', data: { phase: 'planning', text: 'Thinking…' } },
          { type: 'result', data: RESULT },
        ]),
      ]

      respondWith(lines)
      await createSession({ userInquiry: 'hi', authentication })
      expect(log).not.toHaveBeenCalled()

      respondWith(lines)
      await createSession({ userInquiry: 'hi', authentication, debug: true })
      expect(log.mock.calls.some(([prefix]) => prefix.startsWith('[AgentMessenger stream] createSession'))).toBe(true)

      log.mockRestore()
    })

    it('aborts the fetch through the signal and rejects as cancelled', async () => {
      let release
      respondWith([
        ndjson([{ type: 'status', data: { phase: 'planning', text: 'Thinking…' } }]) + '\n',
        () => new Promise((r) => (release = r)),
      ])
      const controller = new AbortController()
      const onStatus = jest.fn()

      const request = createSession({ userInquiry: 'hi', authentication, signal: controller.signal, onStatus })
      await waitForCall(onStatus)

      controller.abort()

      await expect(request).rejects.toMatchObject({ isCancelled: true })
      expect(global.fetch.mock.calls[0][1].signal).toBe(controller.signal)
      release?.('')
    })
  })

  describe('fetchModels', () => {
    it('normalizes a list of strings', async () => {
      axios.get.mockResolvedValueOnce({ data: ['gpt-4.1', 'gpt-5'] })

      const models = await fetchModels({ authentication })

      expect(models).toEqual([
        { id: 'gpt-4.1', label: 'gpt-4.1' },
        { id: 'gpt-5', label: 'gpt-5' },
      ])
    })

    it('normalizes a list of objects under a models key', async () => {
      axios.get.mockResolvedValueOnce({
        data: { models: [{ llm_model: 'gpt-4.1', display_name: 'GPT-4.1', description: 'Fast' }] },
      })

      const models = await fetchModels({ authentication })

      expect(models).toEqual([{ id: 'gpt-4.1', label: 'GPT-4.1', description: 'Fast' }])
    })

    it('rejects when the endpoint is missing, so the caller can fall back', async () => {
      axios.get.mockRejectedValueOnce({ response: { status: 404 } })

      await expect(fetchModels({ authentication })).rejects.toHaveProperty('message')
    })
  })

  describe('normalizeModels', () => {
    it('drops entries with no usable id', () => {
      expect(normalizeModels([{ description: 'no id here' }, 'gpt-5'])).toEqual([{ id: 'gpt-5', label: 'gpt-5' }])
    })
  })
})
