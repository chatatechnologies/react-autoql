import dayjs from '../../js/dayjsWithPlugins'
import { formatShareTime, getSharerName, isOwnShare } from './shareFormat'

describe('share helpers', () => {
  it('format the time relative to now', () => {
    const now = dayjs('2026-11-27T15:00:00')
    expect(formatShareTime('2026-11-27T10:42:00', now)).toMatch(/^Today, /)
    expect(formatShareTime('2026-11-26T10:42:00', now)).toMatch(/^Yesterday, /)
    expect(formatShareTime('2026-11-09T10:42:00', now)).toBe('Nov 9')
    expect(formatShareTime('2025-11-09T10:42:00', now)).toBe('Nov 9, 2025')
    expect(formatShareTime(undefined, now)).toBe('')
  })

  it('name who shared it: their name, else their email, else their id', () => {
    expect(getSharerName({ shared_by: { name: 'Sam Rivera', email: 'sam@x.com' } })).toBe('Sam Rivera')
    expect(getSharerName({ shared_by: { email: 'sam@x.com', id: 'u1' } })).toBe('sam@x.com')
    expect(getSharerName({ shared_by: { id: 'u1' } })).toBe('u1')
    expect(getSharerName({})).toBe('')
  })

  it('know a share is the viewer’s own from the server', () => {
    expect(isOwnShare({ isOwn: true })).toBe(true)
    expect(isOwnShare({})).toBe(false)
  })
})
