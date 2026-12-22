import dayjs from '../../../js/dayjsWithPlugins'

export const COMPOSITE_PROJECT_ID = 'composite'

// The API marks a notification read by moving it to DISMISSED; both other states are unread
export const isNotificationUnread = (notification) =>
  notification?.state === 'UNACKNOWLEDGED' || notification?.state === 'ACKNOWLEDGED'

export const isNotificationError = (notification) => notification?.payload?.outcome === 'ERROR'

export const isCompositeNotification = (notification) => notification?.project?.id === COMPOSITE_PROJECT_ID

export const isDataAlertInErrorState = (dataAlert) =>
  dataAlert?.status === 'GENERAL_ERROR' ||
  dataAlert?.status === 'EVALUATION_ERROR' ||
  dataAlert?.status === 'UNRECOVERABLE'

export const isDataAlertActive = (status) => status === 'ACTIVE' || status === 'WAITING'

export const findDataAlert = (dataAlerts, notification) =>
  dataAlerts?.find((dataAlert) => dataAlert.id === notification?.payload?.data_alert_id)

const toDayJS = (timestamp) => (typeof timestamp === 'number' ? dayjs.unix(timestamp) : dayjs(timestamp))

// Same wording as NotificationItem: "June 4th at 9:00am", with the year when it isn't this one
export const formatNotificationTime = (timestamp) => {
  if (timestamp === undefined || timestamp === null || timestamp === '') {
    return ''
  }

  const date = toDayJS(timestamp)
  if (!date.isValid()) {
    return ''
  }

  const time = date.format('h:mma')
  if (dayjs().isSame(date, 'year')) {
    return `${date.format('MMMM Do')} at ${time}`
  }
  return `${date.format('MMMM Do, YYYY')} at ${time}`
}

// Compact form for the list: time today, "Jun 4" this year, otherwise "Jun 4, 2025"
export const formatNotificationListTime = (timestamp, now = dayjs()) => {
  if (timestamp === undefined || timestamp === null || timestamp === '') {
    return ''
  }

  const date = toDayJS(timestamp)
  if (!date.isValid()) {
    return ''
  }

  if (now.isSame(date, 'day')) {
    return date.format('h:mma')
  }
  if (now.isSame(date, 'year')) {
    return date.format('MMM D')
  }
  return date.format('MMM D, YYYY')
}

export const getNotificationTitle = (notification) =>
  isNotificationError(notification) ? 'Data Alert Error' : notification?.title || 'Untitled notification'

export const getNotificationMessage = (notification) => {
  if (isNotificationError(notification)) {
    return `Your Data Alert "${notification?.title ?? ''}" encountered a problem.`
  }
  return notification?.message ?? ''
}

// Merge a fetched page into the list, dropping ids already present
export const appendUnique = (list, items) => {
  const seen = new Set(list.map((notification) => notification.id))
  const added = []
  items.forEach((notification) => {
    if (!seen.has(notification.id)) {
      seen.add(notification.id)
      added.push(notification)
    }
  })
  return { list: [...list, ...added], duplicates: items.length - added.length }
}
