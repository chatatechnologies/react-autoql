import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'

import SavedQueriesMenu, { SavedQueriesMenuContent, COACH_MARK_SEEN_KEY } from './SavedQueriesMenu'
import { QUERY_SAVED_EVENT } from './savedQueriesSignal'
import { Popover } from '../Popover'

const SHARES = [
  {
    id: 'older',
    isOwn: true,
    created_at: '2026-11-20T10:00:00Z',
    query: { query: 'average sweep size by week' },
  },
  {
    id: 'from-jordan',
    isOwn: false,
    created_at: '2026-11-28T10:00:00Z',
    shared_by: { email: 'jordan@x.com' },
    note: 'Can you check this?',
    query: { query: 'top wallets this week' },
  },
  // The same question from the same person, shared again before: shown once, as the newest
  {
    id: 'from-jordan-before',
    isOwn: false,
    created_at: '2026-11-21T10:00:00Z',
    shared_by: { email: 'jordan@x.com' },
    query: { query: 'Top wallets this week' },
  },
  {
    id: 'from-sam',
    isOwn: false,
    created_at: '2026-11-25T10:00:00Z',
    shared_by: { name: 'Sam Rivera', email: 'sam@x.com' },
    query: { query: 'fees by provider' },
  },
  {
    id: 'newer',
    isOwn: true,
    created_at: '2026-11-26T10:00:00Z',
    query: {
      query: 'total sales by customer',
      columnSelects: [{ columns: ['provider_wallet'] }],
      orders: [{ name: 'sales', sort: 'DESC' }],
    },
  },
]

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

const setup = async (props = {}) => {
  const listShares = props.listShares ?? jest.fn(async () => SHARES)
  // The popover's content: it mounts each time the menu opens
  const wrapper = mount(
    <SavedQueriesMenuContent
      onClose={jest.fn()}
      onSelect={jest.fn()}
      listShares={listShares}
      deleteShare={jest.fn(async () => {})}
      {...props}
    />,
  )
  await flush()
  await flush()
  wrapper.update()
  const rows = () => wrapper.find('[data-test="react-autoql-saved-queries-menu-item"]').hostNodes()
  const rowTexts = () => rows().map((row) => row.find('.react-autoql-saved-queries-menu-question').text())
  return { wrapper, rows, rowTexts, listShares }
}

describe('SavedQueriesMenu', () => {
  it('is a bookmark button that opens the menu', () => {
    const onOpen = jest.fn()
    const wrapper = mount(<SavedQueriesMenu isOpen={false} onOpen={onOpen} onClose={jest.fn()} onSelect={jest.fn()} />)
    wrapper.find('button[data-test="react-autoql-saved-queries-menu-btn"]').simulate('click')
    expect(onOpen).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('lists the viewer’s own saved queries, newest first, each with a summary of its settings', async () => {
    const { rows, rowTexts } = await setup()
    expect(rowTexts()).toEqual(['total sales by customer', 'average sweep size by week'])
    expect(rows().first().find('.react-autoql-saved-queries-menu-settings').text()).toBe('+ Provider wallet · Sales ↓')
    expect(rows().last().find('.react-autoql-saved-queries-menu-settings').exists()).toBe(false)
  })

  it('asks the one clicked, and closes', async () => {
    const onSelect = jest.fn()
    const onClose = jest.fn()
    const { rows } = await setup({ onSelect, onClose })
    rows().first().find('button.react-autoql-saved-queries-menu-run').simulate('click')
    expect(onSelect).toHaveBeenCalledWith(SHARES.find((share) => share.id === 'newer'))
    expect(onClose).toHaveBeenCalled()
  })

  it('removes one after a second click to confirm', async () => {
    const deleteShare = jest.fn(async () => {})
    const authentication = { token: 't' }
    const { wrapper, rows, rowTexts } = await setup({ deleteShare, authentication })

    const removeButton = () => rows().first().find('button.react-autoql-saved-queries-menu-remove')
    removeButton().simulate('click')
    expect(deleteShare).not.toHaveBeenCalled()
    expect(removeButton().text()).toBe('Remove')

    removeButton().simulate('click')
    await flush()
    wrapper.update()
    expect(deleteShare).toHaveBeenCalledWith('newer', authentication)
    expect(rowTexts()).toEqual(['average sweep size by week'])
  })

  it('keeps one whose removal fails, and reports the error', async () => {
    const error = new Error('offline')
    const onErrorCallback = jest.fn()
    const { wrapper, rows, rowTexts } = await setup({
      deleteShare: jest.fn(async () => Promise.reject(error)),
      onErrorCallback,
    })
    const removeButton = () => rows().first().find('button.react-autoql-saved-queries-menu-remove')
    removeButton().simulate('click')
    removeButton().simulate('click')
    await flush()
    wrapper.update()
    expect(onErrorCallback).toHaveBeenCalledWith(error)
    expect(rowTexts()).toEqual(['total sales by customer', 'average sweep size by week'])
  })

  it('says how to save one when there are none', async () => {
    const { wrapper } = await setup({ listShares: jest.fn(async () => []) })
    expect(wrapper.find('[data-test="react-autoql-saved-queries-menu-message"]').text()).toMatch(/bookmark/)
  })

  it('says when the list can’t load, and offers to try again', async () => {
    const listShares = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(SHARES)
    const { wrapper, rowTexts } = await setup({ listShares })
    expect(wrapper.find('[data-test="react-autoql-saved-queries-menu-message"]').text()).toMatch(/Couldn’t load/)
    wrapper.find('button.react-autoql-saved-queries-menu-retry').simulate('click')
    await flush()
    wrapper.update()
    expect(rowTexts()).toEqual(['total sales by customer', 'average sweep size by week'])
  })

  it('can’t ask one while a query is running, but can still look and remove', async () => {
    const onSelect = jest.fn()
    const deleteShare = jest.fn(async () => {})
    const { wrapper, rows } = await setup({ onSelect, deleteShare, isRunDisabled: true })
    const run = rows().first().find('button.react-autoql-saved-queries-menu-run')
    // aria-disabled rather than disabled, so its tooltip still shows
    expect(run.prop('aria-disabled')).toBe(true)
    expect(run.prop('data-tooltip-content')).toMatch(/finish/)
    run.simulate('click')
    expect(onSelect).not.toHaveBeenCalled()

    const removeButton = () => rows().first().find('button.react-autoql-saved-queries-menu-remove')
    removeButton().simulate('click')
    removeButton().simulate('click')
    await flush()
    expect(deleteShare).toHaveBeenCalled()
    wrapper.unmount()
  })

  describe('shared with me', () => {
    const openShared = (wrapper) => {
      wrapper.find('button[data-test="react-autoql-saved-queries-menu-tab-shared"]').simulate('click')
      wrapper.update()
    }

    it('has tabs for the viewer’s own and ones shared with them, with how many are in each', async () => {
      const { wrapper } = await setup()
      const tab = (key) => wrapper.find(`button[data-test="react-autoql-saved-queries-menu-tab-${key}"]`)
      expect(tab('mine').text()).toBe('Mine2')
      expect(tab('shared').text()).toBe('Shared with me2')
      expect(tab('mine').prop('aria-selected')).toBe(true)
    })

    it('lists who shared each and their note, newest first, and the same question from the same person once', async () => {
      const { wrapper, rows, rowTexts } = await setup()
      openShared(wrapper)
      expect(rowTexts()).toEqual(['top wallets this week', 'fees by provider'])
      expect(rows().first().find('.react-autoql-saved-queries-menu-from').text()).toMatch(/^from jordan@x\.com · /)
      expect(rows().last().find('.react-autoql-saved-queries-menu-from').text()).toMatch(/^from Sam Rivera · /)
      expect(rows().first().find('.react-autoql-saved-queries-menu-note').text()).toBe('Can you check this?')
    })

    it('asks the one clicked', async () => {
      const onSelect = jest.fn()
      const { wrapper, rows } = await setup({ onSelect })
      openShared(wrapper)
      rows().first().find('button.react-autoql-saved-queries-menu-run').simulate('click')
      expect(onSelect).toHaveBeenCalledWith(SHARES[1])
    })

    it('removing one leaves every share it stands for', async () => {
      const deleteShare = jest.fn(async () => {})
      const { wrapper, rows, rowTexts } = await setup({ deleteShare })
      openShared(wrapper)
      const removeButton = () => rows().first().find('button.react-autoql-saved-queries-menu-remove')
      removeButton().simulate('click')
      removeButton().simulate('click')
      await flush()
      wrapper.update()
      expect(deleteShare.mock.calls.map((call) => call[0])).toEqual(['from-jordan', 'from-jordan-before'])
      expect(rowTexts()).toEqual(['fees by provider'])
    })

    it('says when nothing has been shared', async () => {
      const { wrapper } = await setup({ listShares: jest.fn(async () => SHARES.filter((s) => s.isOwn)) })
      openShared(wrapper)
      expect(wrapper.find('[data-test="react-autoql-saved-queries-menu-message"]').text()).toMatch(
        /Nothing has been shared/,
      )
    })
  })

  // After a save, the bookmark shows where the query went: a short pulse every time, and the first time, a note
  // pointing it out
  describe('after a save', () => {
    let store
    beforeEach(() => {
      store = {}
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => store[key] ?? null)
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => (store[key] = String(value)))
      jest.useFakeTimers()
    })
    afterEach(() => {
      jest.useRealTimers()
      jest.restoreAllMocks()
    })

    const setupButton = (props = {}) => {
      const wrapper = mount(
        <SavedQueriesMenu isOpen={false} onOpen={jest.fn()} onClose={jest.fn()} onSelect={jest.fn()} {...props} />,
      )
      const button = () => wrapper.find('button[data-test="react-autoql-saved-queries-menu-btn"]')
      const signal = () =>
        act(() => {
          button().getDOMNode().dispatchEvent(new CustomEvent(QUERY_SAVED_EVENT))
        })
      const popover = () => wrapper.find(Popover).first()
      const coachMark = () => mount(<div>{popover().prop('content')()}</div>)
      return { wrapper, button, signal, popover, coachMark }
    }

    it('pulses the bookmark, briefly', () => {
      const { wrapper, button, signal } = setupButton()
      signal()
      wrapper.update()
      expect(button().hasClass('just-saved')).toBe(true)
      // Still there a second later, when the eye has moved down to it
      act(() => {
        jest.advanceTimersByTime(1000)
      })
      wrapper.update()
      expect(button().hasClass('just-saved')).toBe(true)
      act(() => {
        jest.advanceTimersByTime(1500)
      })
      wrapper.update()
      expect(button().hasClass('just-saved')).toBe(false)
      wrapper.unmount()
    })

    it('the first time, points out where saved queries are, until Got it', () => {
      const { wrapper, signal, popover, coachMark } = setupButton()
      signal()
      wrapper.update()
      expect(popover().prop('isOpen')).toBe(true)
      const note = coachMark()
      expect(note.find('[data-test="react-autoql-saved-queries-coach-mark"]').text()).toMatch(/saved queries/i)

      act(() => {
        note.find('button[data-test="react-autoql-saved-queries-coach-mark-dismiss"]').simulate('click')
      })
      note.unmount()
      wrapper.update()
      expect(popover().prop('isOpen')).toBe(false)
      expect(store[COACH_MARK_SEEN_KEY]).toBe('true')
      wrapper.unmount()
    })

    it('never again once it’s been seen', () => {
      store[COACH_MARK_SEEN_KEY] = 'true'
      const { wrapper, button, signal, popover } = setupButton()
      signal()
      wrapper.update()
      expect(button().hasClass('just-saved')).toBe(true)
      expect(popover().prop('isOpen')).toBe(false)
      wrapper.unmount()
    })

    it('opening the menu counts as having seen it', () => {
      const onOpen = jest.fn()
      const { wrapper, button, signal, popover } = setupButton({ onOpen })
      signal()
      wrapper.update()
      button().simulate('click')
      expect(onOpen).toHaveBeenCalled()
      wrapper.update()
      expect(store[COACH_MARK_SEEN_KEY]).toBe('true')
      expect(popover().prop('isOpen')).toBe(false)
      wrapper.unmount()
    })
  })

  it('has a close button on phones, where it is a sheet across the screen', async () => {
    const onClose = jest.fn()
    const { wrapper } = await setup({ onClose, showCloseButton: true })
    wrapper.find('button[data-test="react-autoql-saved-queries-menu-close"]').simulate('click')
    expect(onClose).toHaveBeenCalledTimes(1)

    const { wrapper: desktop } = await setup({ showCloseButton: false })
    expect(desktop.find('button[data-test="react-autoql-saved-queries-menu-close"]').exists()).toBe(false)
  })

  it('has no search yet, and closes on Escape', async () => {
    const onClose = jest.fn()
    const { wrapper } = await setup({ onClose })
    expect(wrapper.find('input').exists()).toBe(false)
    wrapper.find('[data-test="react-autoql-saved-queries-menu"]').hostNodes().simulate('keydown', { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
