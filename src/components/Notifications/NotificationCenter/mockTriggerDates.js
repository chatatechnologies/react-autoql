// TEMPORARY, for previewing grouped stats only. Remove with the mockSpreadTriggerDates prop.
// Rewrites created_at so each Alert looks like it fires on its own uneven rhythm: busy spells,
// quiet stretches, skipped days. Each notification keeps its fake time for the session, so
// refreshes and Load older stay consistent.

const MINUTE = 60
const HOUR = 3600
const DAY = 24 * HOUR

const hash = (text) => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  }
  return h >>> 0
}

// 0..1, stable for a given seed
const random = (seed) => (hash(String(seed)) % 100000) / 100000
const between = (seed, min, max) => min + random(seed) * (max - min)

// Each profile moves an Alert's cursor (seconds back from now) to its next-older trigger
const PROFILES = [
  // Bursty: often several a day, then quiet for days
  (s, seed) => {
    if (random(`${seed}-q`) < 0.18) {
      return s.offset + between(`${seed}-g`, 2 * DAY, 5 * DAY)
    }
    return s.offset + Math.max(20 * MINUTE, -Math.log(1 - random(`${seed}-g`) * 0.98) * 7 * HOUR)
  },
  // Daily-ish around 7am: skips days, sometimes fires twice
  (s, seed, now) => {
    const r = random(`${seed}-d`)
    const days = r < 0.12 ? 0 : r < 0.6 ? 1 : r < 0.82 ? 2 : r < 0.94 ? 3 : 6
    s.day += s.k === 0 ? 0 : days
    const d = new Date(now * 1000)
    d.setDate(d.getDate() - s.day)
    if (days === 0 && s.k > 0) {
      d.setHours(15, Math.floor(between(`${seed}-m`, 0, 50)), 0, 0)
    } else {
      d.setHours(7, Math.floor(between(`${seed}-m`, 0, 15)), 0, 0)
    }
    return Math.max(s.offset + 10 * MINUTE, now - d.getTime() / 1000)
  },
  // Clusters: a handful within a day or two, then a gap of 4 to 12 days
  (s, seed) => {
    if (s.k > 0 && random(`${seed}-c`) < 0.22) {
      return s.offset + between(`${seed}-g`, 4 * DAY, 12 * DAY)
    }
    return s.offset + between(`${seed}-g`, 1 * HOUR, 12 * HOUR)
  },
  // Weekly-ish with the odd double
  (s, seed) => {
    if (random(`${seed}-b`) < 0.2) {
      return s.offset + between(`${seed}-g`, 1 * HOUR, 8 * HOUR)
    }
    return s.offset + between(`${seed}-g`, 3 * DAY, 11 * DAY)
  },
  // Monthly on the 1st at 8am, skipping some months
  (s, seed, now) => {
    s.month += s.k === 0 ? 0 : random(`${seed}-s`) < 0.3 ? 2 : 1
    const d = new Date(now * 1000)
    d.setMonth(d.getMonth() - s.month, 1)
    d.setHours(8, 0, 0, 0)
    return Math.max(s.offset + HOUR, now - d.getTime() / 1000)
  },
]

const assigned = new Map()
const alertState = new Map()

export const mockSpreadTriggerDates = (items = []) => {
  const now = Math.floor(Date.now() / 1000)
  return items.map((notification) => {
    if (!assigned.has(notification.id)) {
      const alertKey = String(notification.payload?.data_alert_id ?? notification.title)
      if (!alertState.has(alertKey)) {
        alertState.set(alertKey, { k: 0, offset: between(`${alertKey}-start`, 0, 6 * HOUR), day: 0, month: 0 })
      }
      const state = alertState.get(alertKey)
      const profile = PROFILES[hash(`${alertKey}-profile`) % PROFILES.length]
      state.offset =
        state.k === 0 && profile !== PROFILES[1] && profile !== PROFILES[4]
          ? state.offset
          : profile(state, `${alertKey}-${state.k}`, now)
      state.k++
      assigned.set(notification.id, Math.round(now - state.offset))
    }
    return { ...notification, created_at: assigned.get(notification.id) }
  })
}
