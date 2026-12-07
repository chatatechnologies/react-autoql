import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import axios from 'axios'
import { v4 as uuid } from 'uuid'
import { getAuthentication } from 'autoql-fe-utils'

import { createSession, resumeSession, fetchModels, isCancelError, FALLBACK_MODELS } from './sessionService'
import { getMockSessionResponse, getMockStatusLines } from './mockSessionResponses'
import { Actions, createInitialState, threadsReducer } from './threadsReducer'

// Long enough for the thinking indicator to be visible, short enough not to annoy.
const MOCK_LATENCY_MS = 900

/**
 * Stands in for a real request so mock mode goes through exactly the same cancel
 * path: the stop button and closing a thread both just call cancel() on whatever the
 * thread has in flight. The status lines are spread over the delay the way a
 * streamed request sends them.
 */
const createMockRequest = (value, delay, onStatus) => {
  let timers = []
  let rejectRequest = null

  return {
    // Clearing the timers alone would leave the promise pending forever, so the
    // thread would never leave "sending" - cancel has to settle it itself.
    cancel: () => {
      timers.forEach(clearTimeout)
      rejectRequest?.({ isCancelled: true })
    },
    promise: new Promise((resolve, reject) => {
      rejectRequest = reject
      const statusLines = getMockStatusLines(value?.phase)
      timers = statusLines.map((status, index) =>
        setTimeout(() => onStatus?.(status), (delay / statusLines.length) * index),
      )
      timers.push(setTimeout(() => resolve(value), delay))
    }),
  }
}

/**
 * Owns the thread store, the create/resume request cycle and the one-time model
 * fetch. Kept out of the components so the state machine can be tested on its own.
 */
export const useAgentSession = ({
  authentication,
  models: modelsProp,
  modelsEndpoint,
  defaultModelId,
  maxThreads,
  maxMessagesPerThread,
  enableMockResponses,
  onSessionCreated,
  onSessionStatusChange,
  onErrorCallback,
  debug,
}) => {
  const [state, dispatch] = useReducer(threadsReducer, { defaultModelId }, createInitialState)

  const mountedRef = useRef(true)
  // One cancel source per thread: stopping, sending again, or closing the thread
  // aborts the request that thread already has in flight.
  const cancelSourcesRef = useRef({})

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
      Object.values(cancelSourcesRef.current).forEach((source) => source?.cancel?.())
      cancelSourcesRef.current = {}
    }
  }, [])

  const cancelThreadRequest = useCallback((threadId) => {
    cancelSourcesRef.current[threadId]?.cancel?.()
    delete cancelSourcesRef.current[threadId]
  }, [])

  const submit = useCallback(
    (threadId, userInquiry) => {
      const text = `${userInquiry ?? ''}`.trim()
      const thread = state.threads[threadId]

      // A completed session rejects everything sent to it, so the request is never
      // made. The composer is locked in that state too - this is the backstop for a
      // suggestion click or a retry that raced the lock.
      if (!text || !thread || thread.status === 'sending' || thread.isSessionComplete) {
        return
      }

      cancelThreadRequest(threadId)

      dispatch({
        type: Actions.MESSAGE_SENDING,
        threadId,
        userInquiry: text,
        messageId: uuid(),
        maxMessages: maxMessagesPerThread,
      })

      let source
      let request

      // Status lines from a request the thread has since let go of are dropped.
      const onStatus = (status) => {
        if (mountedRef.current && cancelSourcesRef.current[threadId] === source) {
          dispatch({ type: Actions.PROGRESS_RECEIVED, threadId, text: status?.text, phase: status?.phase })
        }
      }

      if (enableMockResponses) {
        // No network at all: the /sessions endpoints aren't live yet, so the captured
        // payloads stand in - create for the thread's first message, resume after.
        const agentTurns = thread.messages.filter((message) => message.role === 'agent').length
        const mock = createMockRequest(getMockSessionResponse(!thread.sessionId, agentTurns), MOCK_LATENCY_MS, onStatus)
        source = mock
        request = mock.promise
      } else {
        // Aborting the fetch is what stops the run: the backend cancels it when the
        // connection drops, so no more tokens are spent on an answer nobody will see.
        const controller = new AbortController()
        source = { cancel: () => controller.abort() }

        const params = {
          userInquiry: text,
          authentication,
          signal: controller.signal,
          onStatus,
          debug,
        }

        request = thread.sessionId ? resumeSession({ ...params, sessionId: thread.sessionId }) : createSession(params)
      }

      cancelSourcesRef.current[threadId] = source

      request
        .then(({ sessionId, responseItems, phase, sessionStatus }) => {
          if (!mountedRef.current || cancelSourcesRef.current[threadId] !== source) {
            return
          }

          delete cancelSourcesRef.current[threadId]

          if (sessionId) {
            dispatch({ type: Actions.SESSION_ESTABLISHED, threadId, sessionId })
            onSessionCreated?.(sessionId)
          }

          dispatch({
            type: Actions.RESPONSE_RECEIVED,
            threadId,
            responseItems,
            phase,
            sessionStatus,
            maxMessages: maxMessagesPerThread,
          })

          if (sessionStatus) {
            onSessionStatusChange?.({ sessionId: sessionId ?? thread.sessionId, phase, sessionStatus })
          }
        })
        .catch((error) => {
          if (!mountedRef.current) {
            return
          }

          // A cancel is the user stopping, sending again or closing the thread - none
          // is an error worth showing, and stopThread has already settled the thread.
          // Dispatching here too could land after a new message was sent and mark
          // that one idle while it's still running.
          if (error?.isCancelled || isCancelError(error)) {
            return
          }

          if (cancelSourcesRef.current[threadId] !== source) {
            return
          }

          delete cancelSourcesRef.current[threadId]

          // A conversational reply - the ended session included - is shown in the
          // transcript as the agent speaking, so firing onErrorCallback too would put
          // the same sentence in the integrator's error toast right beside it.
          if (!error?.isConversational && !error?.isSessionExpired) {
            onErrorCallback?.(error)
          }

          dispatch({
            type: Actions.REQUEST_FAILED,
            threadId,
            error: error?.message,
            isConversational: error?.isConversational,
            isSessionExpired: error?.isSessionExpired,
            maxMessages: maxMessagesPerThread,
          })
        })
    },
    [
      state.threads,
      authentication,
      maxMessagesPerThread,
      enableMockResponses,
      cancelThreadRequest,
      onSessionCreated,
      onSessionStatusChange,
      onErrorCallback,
      debug,
    ],
  )

  const stopThread = useCallback(
    (threadId) => {
      cancelThreadRequest(threadId)
      dispatch({ type: Actions.REQUEST_CANCELLED, threadId })
    },
    [cancelThreadRequest],
  )

  const openThread = useCallback(() => dispatch({ type: Actions.THREAD_OPEN, maxThreads }), [maxThreads])

  const closeThread = useCallback(
    (threadId) => {
      cancelThreadRequest(threadId)
      dispatch({ type: Actions.THREAD_CLOSE, threadId })
    },
    [cancelThreadRequest],
  )

  const activateThread = useCallback((threadId) => dispatch({ type: Actions.THREAD_ACTIVATE, threadId }), [])

  const setThreadModel = useCallback(
    (threadId, llmModel) => dispatch({ type: Actions.THREAD_MODEL_SET, threadId, llmModel }),
    [],
  )

  const markItemRevealed = useCallback(
    (threadId, itemId) => dispatch({ type: Actions.ITEM_REVEALED, threadId, itemId }),
    [],
  )

  // The models prop bypasses the fetch entirely; otherwise, given a modelsEndpoint,
  // fetch once, and again if the integrator swaps credentials on us. Depending on the flattened credentials
  // rather than the object keeps a new-but-equal prop from refetching every render.
  const authKey = useMemo(() => {
    const { domain, apiKey, token } = getAuthentication(authentication)
    return `${domain}|${apiKey}|${token}`
  }, [authentication])

  const authRef = useRef(authentication)
  authRef.current = authentication

  // Same reasoning for the models list: MODELS_LOADED always produces a new state
  // object, so depending on the array identity would re-run this effect on every
  // render for an integrator passing an inline literal.
  const modelsKey = useMemo(() => (modelsProp?.length ? JSON.stringify(modelsProp) : ''), [modelsProp])

  const modelsRef = useRef(modelsProp)
  modelsRef.current = modelsProp

  useEffect(() => {
    if (modelsRef.current?.length) {
      dispatch({ type: Actions.MODELS_LOADED, models: modelsRef.current, defaultModelId })
      return
    }

    // The models endpoint doesn't exist yet, so the fetch only runs when an
    // endpoint is passed in explicitly. Mock mode makes no requests at all.
    if (!modelsEndpoint || enableMockResponses) {
      dispatch({ type: Actions.MODELS_LOADED, models: FALLBACK_MODELS, defaultModelId })
      return
    }

    const source = axios.CancelToken?.source()
    dispatch({ type: Actions.MODELS_LOADING })

    fetchModels({ authentication: authRef.current, endpoint: modelsEndpoint, cancelToken: source?.token })
      .then((models) => {
        if (!mountedRef.current) {
          return
        }

        // An empty list is treated the same as no endpoint: fall back rather than
        // leaving the picker with nothing to show.
        dispatch({ type: Actions.MODELS_LOADED, models: models?.length ? models : FALLBACK_MODELS, defaultModelId })
      })
      .catch((error) => {
        if (!mountedRef.current || error?.isCancelled) {
          return
        }

        // A missing models endpoint must not block the chat, and must not make the
        // picker vanish either - fall back to the built-in list.
        dispatch({ type: Actions.MODELS_LOADED, models: FALLBACK_MODELS, defaultModelId })
      })

    return () => source?.cancel?.()
  }, [modelsKey, modelsEndpoint, defaultModelId, authKey, enableMockResponses])

  const activeThread = state.threads[state.activeThreadId]

  return {
    state,
    activeThread,
    lastOpenedThreadId: state.lastOpenedThreadId,
    threads: state.order.map((id) => state.threads[id]),
    models: state.models,
    fallbackModelId: FALLBACK_MODELS[0].id,
    submit,
    stopThread,
    openThread,
    closeThread,
    activateThread,
    setThreadModel,
    markItemRevealed,
  }
}
