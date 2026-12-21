import dayjs from '../../js/dayjsWithPlugins'

// Whether the viewer made it. The server knows who's asking, so it says (see normalizeSavedQuery).
export const isOwnShare = (share) => !!share?.isOwn

export const getSharerName = (share) => share?.shared_by?.name || share?.shared_by?.email || share?.shared_by?.id || ''

export const formatShareTime = (timestamp, now = dayjs()) => {
  // dayjs(undefined) is now
  const time = timestamp ? dayjs(timestamp) : undefined
  if (!time?.isValid()) {
    return ''
  }
  if (time.isSame(now, 'day')) {
    return `Today, ${time.format('LT')}`
  }
  if (time.isSame(now.subtract(1, 'day'), 'day')) {
    return `Yesterday, ${time.format('LT')}`
  }
  return time.format(time.isSame(now, 'year') ? 'MMM D' : 'MMM D, YYYY')
}
