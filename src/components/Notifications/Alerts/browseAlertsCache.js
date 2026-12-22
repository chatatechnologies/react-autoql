// Browse's loaded data, kept for the page session so opening Browse again doesn't refetch every
// project. One entry per project: { alerts, labels, labelAlerts: { [labelId]: alerts } }.
// `labels` stays undefined until that project is opened on its own (All projects doesn't need them).
// Keys include the domain and API key so two accounts in one page never share entries.
const cache = new Map()

export const getBrowseCacheKey = (authentication, projectId) =>
  [
    authentication?.domain ?? '',
    authentication?.apiKey ?? '',
    projectId ?? `token:${authentication?.token ?? ''}`,
  ].join('|')

export const getBrowseCacheEntry = (key) => cache.get(key)

export const setBrowseCacheEntry = (key, changes) => {
  const entry = { labelAlerts: {}, ...cache.get(key), ...changes }
  cache.set(key, entry)
  return entry
}

export const deleteBrowseCacheEntry = (key) => cache.delete(key)

// Keeps every cached copy of an Alert in step after it changes (e.g. subscribing)
export const updateBrowseCacheAlert = (dataAlert) => {
  const update = (list) => list?.map((a) => (a.id === dataAlert.id ? { ...a, ...dataAlert } : a))
  cache.forEach((entry, key) => {
    cache.set(key, {
      ...entry,
      alerts: update(entry.alerts),
      labelAlerts: Object.fromEntries(Object.entries(entry.labelAlerts ?? {}).map(([id, list]) => [id, update(list)])),
    })
  })
}

// For hosts to call on sign-out
export const clearBrowseAlertsCache = () => cache.clear()
