import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'
import { REQUEST_CANCELLED_ERROR } from 'autoql-fe-utils'

import TileSourcesModal from '../TileSourcesModal'

const LEDGER = { projectId: 'p-ledger', label: 'Ledger' }
const VAULT = { projectId: 'p-vault', label: 'Vault' }
const DESK = { projectId: 3, label: 'Desk' }

const PROJECTS = [LEDGER, VAULT, DESK].map(({ projectId, label }) => ({ projectId, displayName: label }))

const answer = (columns, rows) => ({
  data: { reference_id: '1.1.210', data: { query_id: 'q_1', columns, rows, count_rows: rows.length } },
})

const byClass = (label = 'Market Value', type = 'DOLLAR_AMT') =>
  answer(
    [
      { name: 'class', display_name: 'Asset Class', type: 'STRING', groupable: true, is_visible: true },
      { name: 'value', display_name: label, type, groupable: false, is_visible: true },
    ],
    [
      ['Equity', 4],
      ['Cash', 1],
    ],
  )

const single = (type = 'DOLLAR_AMT') =>
  answer([{ name: 'value', display_name: 'Market Value', type, groupable: false, is_visible: true }], [[7]])

const failure = { data: { reference_id: '1.1.550', message: 'Internal Service Error: something went wrong' } }

const plainTile = {
  query: 'value by class',
  sources: [LEDGER],
  ownProjectId: 'p-ledger',
  combine: undefined,
  answers: {},
}

const combinedTile = {
  ...plainTile,
  sources: [LEDGER, VAULT],
  combine: { version: 1, sources: [LEDGER, VAULT], view: 'source' },
  answers: { 'p-ledger': byClass(), 'p-vault': byClass('Amount') },
}

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

let wrapper

const setup = ({ tile = plainTile, ...props } = {}) => {
  // Each request, in the order made: { projectId, axiosSource, answer: (response), fail: (error) }
  const requests = []
  const askSource = jest.fn(
    ({ projectId }, { axiosSource }) =>
      new Promise((resolve, reject) => {
        const settle = (done) => async (value) => {
          done(value)
          await flush()
          wrapper.update()
        }
        requests.push({ projectId, axiosSource, answer: settle(resolve), fail: settle(reject) })
      }),
  )
  const onApply = jest.fn()
  const onClose = jest.fn()
  wrapper = mount(
    <TileSourcesModal
      isVisible
      projectSelectList={PROJECTS}
      getTileSources={() => tile}
      askSource={askSource}
      onApply={onApply}
      onClose={onClose}
      {...props}
    />,
  )
  wrapper.update()

  const rows = () => wrapper.find('label.react-autoql-tile-source')
  const row = (label) =>
    rows().filterWhere((node) => node.find('.react-autoql-tile-source-name').hostNodes().text() === label)
  const button = (text) =>
    wrapper
      .find('button')
      .filterWhere((node) => node.text() === text)
      .first()

  return {
    askSource,
    onApply,
    onClose,
    requests,
    request: (projectId) => requests.filter((request) => request.projectId === projectId).pop(),
    labels: () => rows().map((node) => node.find('.react-autoql-tile-source-name').hostNodes().text()),
    ticked: () =>
      rows()
        .filterWhere((node) => node.find('input').prop('checked'))
        .map((node) => node.find('.react-autoql-tile-source-name').hostNodes().text()),
    toggle: (label) => row(label).find('input').simulate('change'),
    status: (label) => row(label).find('.react-autoql-tile-source-status').hostNodes().text(),
    lineUp: () =>
      wrapper
        .find('table.react-autoql-tile-line-up tr')
        .map((tr) => tr.children().map((cell) => cell.hostNodes().text())),
    addUp: (as) => wrapper.find(`input[aria-label="Add up ${as}"]`),
    notes: () => wrapper.find('p.react-autoql-tile-sources-note').map((note) => note.text()),
    hint: () => wrapper.find('.react-autoql-tile-sources-hint').hostNodes().text(),
    canApply: () => !button('Apply').hasClass('disabled'),
    apply: () => button('Apply').simulate('click'),
    cancel: () => button('Cancel').simulate('click'),
  }
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('TileSourcesModal', () => {
  it("ticks the tile's own source, and asks nothing until a second one is ticked", () => {
    const modal = setup()

    expect(modal.labels()).toEqual(['Ledger', 'Vault', 'Desk'])
    expect(modal.ticked()).toEqual(['Ledger'])
    expect(modal.askSource).not.toHaveBeenCalled()
    expect(modal.hint()).toBe('One source: the tile works as it does today')
    expect(modal.canApply()).toBe(false)
  })

  it('asks each ticked source once, then shows how the answers line up and what the tile opens on', async () => {
    const modal = setup()
    modal.toggle('Vault')

    expect(modal.askSource.mock.calls.map(([source, { query }]) => [source, query])).toEqual([
      [LEDGER, 'value by class'],
      [VAULT, 'value by class'],
    ])
    expect([modal.status('Ledger'), modal.status('Vault'), modal.status('Desk')]).toEqual(['Asking…', 'Asking…', ''])
    expect(modal.hint()).toBe('Ledger and Vault are still answering')
    expect(modal.lineUp()).toEqual([])

    // The tile's own source names the columns, so an answer that comes before it waits for it
    await modal.request('p-vault').answer(byClass('Amount'))
    expect(modal.status('Vault')).toBe('2 rows')
    expect(modal.hint()).toBe('Ledger is still answering')
    expect(modal.lineUp()).toEqual([])

    await modal.request('p-ledger').answer(byClass())
    expect(modal.lineUp()).toEqual([
      ['On the tile', 'Ledger', 'Vault', ''],
      ['Asset Class', 'Asset Class', 'Asset Class', 'Groups the rows'],
      ['Market Value', 'Market Value', 'Amount', 'Adds up'],
    ])
    expect(modal.notes()).toEqual([])
    expect(modal.hint()).toBe('Opens on By source')
    expect(modal.canApply()).toBe(true)
  })

  it('hands the tile the spec and the answers it has, and leaves them alone from then on', async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(byClass())
    await modal.request('p-vault').answer(byClass())
    modal.apply()

    expect(modal.onApply).toHaveBeenCalledTimes(1)
    const [{ answers, axiosSource, ...choice }] = modal.onApply.mock.calls[0]
    expect(choice).toEqual({
      projectId: 'p-ledger',
      query: 'value by class',
      combine: { version: 1, sources: [LEDGER, VAULT], view: 'source' },
    })
    expect(Object.keys(answers)).toEqual(['p-ledger', 'p-vault'])
    await expect(answers['p-vault']).resolves.toEqual(byClass())

    wrapper.setProps({ isVisible: false })
    expect(axiosSource.token.reason).toBeUndefined()
  })

  it('can be applied while a source is still answering: the tile waits for the same request', async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(byClass())
    expect(modal.hint()).toBe('Vault is still answering')
    expect(modal.canApply()).toBe(true)
    modal.apply()

    const [{ answers, axiosSource, combine }] = modal.onApply.mock.calls[0]
    // Not known yet, so it's left to the tile's first whole answer
    expect(combine.view).toBeUndefined()
    wrapper.setProps({ isVisible: false })
    expect(axiosSource.token.reason).toBeUndefined()

    await modal.request('p-vault').answer(byClass())
    await expect(answers['p-vault']).resolves.toEqual(byClass())
  })

  it("doesn't ask again when a source that answered is unticked and ticked again", async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(byClass())
    await modal.request('p-vault').answer(byClass())
    modal.toggle('Vault')
    expect(modal.status('Vault')).toBe('')
    expect(modal.lineUp()).toEqual([])
    modal.toggle('Vault')

    expect(modal.askSource).toHaveBeenCalledTimes(2)
    expect(modal.lineUp()).toHaveLength(3)
  })

  it('says why a source has no answer, goes on without it, and asks it again when it is ticked again', async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(byClass())
    await modal.request('p-vault').fail({ response: failure })

    expect(modal.status('Vault')).toBe("Didn't answer: Internal Service Error (1.1.550)")
    expect(modal.notes()).toEqual(['There is no total: Vault is missing.'])
    expect(modal.canApply()).toBe(true)

    modal.toggle('Vault')
    modal.toggle('Vault')
    expect(modal.requests.map((request) => request.projectId)).toEqual(['p-ledger', 'p-vault', 'p-vault'])
    expect(modal.status('Vault')).toBe('Asking…')
    await modal.request('p-vault').answer(byClass())
    expect(modal.hint()).toBe('Opens on By source')
  })

  it("can't be applied while an answer doesn't line up, and says what to do", async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(byClass())
    await modal.request('p-vault').answer(single())

    expect(modal.notes()).toEqual([
      "Vault's answer doesn't line up: it has 1 number, against 1 group-by and 1 number. Untick Vault, or give it a tile of its own.",
    ])
    expect(modal.hint()).toBe('')
    expect(modal.canApply()).toBe(false)
    modal.apply()
    expect(modal.onApply).not.toHaveBeenCalled()

    modal.toggle('Vault')
    expect(modal.notes()).toEqual([])
  })

  it('adds up numbers of different types once the user says they mean the same thing', async () => {
    const modal = setup()
    modal.toggle('Vault')
    await modal.request('p-ledger').answer(single())
    await modal.request('p-vault').answer(single('QUANTITY'))

    expect(modal.lineUp()[1]).toEqual([
      'Market Value',
      'Market Valuedollar amount',
      'Market Valueplain number',
      'Add up',
    ])
    expect(modal.notes()).toEqual([
      'The two numbers have different types, so there is no total. Tick "Add up" if they mean the same thing.',
    ])
    expect(modal.hint()).toBe('Opens on By source')

    modal.addUp('Market Value').simulate('change')
    expect(modal.addUp('Market Value').prop('checked')).toBe(true)
    expect(modal.notes()).toEqual([])
    expect(modal.hint()).toBe('Opens on Total')

    modal.apply()
    expect(modal.onApply.mock.calls[0][0].combine).toEqual({
      version: 1,
      sources: [LEDGER, VAULT],
      columns: [
        { as: 'Market Value', role: 'measure', from: { 'p-ledger': 'value', 'p-vault': 'value' }, total: 'sum' },
      ],
      view: 'total',
    })
  })

  describe('a tile that is combined already', () => {
    it('opens with the answers it has, and has nothing to apply until something changes', () => {
      const modal = setup({ tile: { ...combinedTile, clearingNote: 'Its filter will be cleared.' } })

      expect(modal.askSource).not.toHaveBeenCalled()
      expect(modal.ticked()).toEqual(['Ledger', 'Vault'])
      expect(modal.lineUp()).toHaveLength(3)
      expect(modal.hint()).toBe('')
      expect(modal.notes()).toEqual([])
      expect(modal.canApply()).toBe(false)
    })

    it('asks when the tile has no answers to go by', () => {
      const modal = setup({ tile: { ...combinedTile, answers: {} } })
      expect(modal.requests.map((request) => request.projectId)).toEqual(['p-ledger', 'p-vault'])
    })

    it('asks only the source that is new', async () => {
      const modal = setup({ tile: combinedTile })
      modal.toggle('Desk')

      expect(modal.requests.map((request) => request.projectId)).toEqual([3])
      expect(modal.lineUp()[0]).toEqual(['On the tile', 'Ledger', 'Vault', ''])
      await modal.request(3).answer(byClass('Worth'))
      expect(modal.lineUp()[0]).toEqual(['On the tile', 'Ledger', 'Vault', 'Desk', ''])
    })

    it('goes back to a plain tile when one source is left, on that source', () => {
      const modal = setup({ tile: { ...combinedTile, clearingNote: 'Its filter will be cleared.' } })
      modal.toggle('Ledger')

      expect(modal.hint()).toBe('One source: the tile works as it does today')
      expect(modal.notes()).toEqual(['Its filter will be cleared.'])
      modal.apply()
      expect(modal.onApply.mock.calls[0][0]).toEqual({ projectId: 'p-vault', query: 'value by class' })
    })

    it('shows a source the host lists no more, so it can be unticked', () => {
      const modal = setup({ tile: combinedTile, projectSelectList: [PROJECTS[0]] })
      expect(modal.labels()).toEqual(['Ledger', 'Vault'])
      modal.toggle('Vault')
      expect(modal.canApply()).toBe(true)
    })
  })

  it('moves a plain tile to another source without a word about its settings, as it always has', () => {
    const modal = setup({ tile: { ...plainTile, clearingNote: 'Its filter will be cleared.' } })
    modal.toggle('Ledger')
    expect(modal.hint()).toBe('Tick at least one source')
    expect(modal.canApply()).toBe(false)

    modal.toggle('Vault')
    expect(modal.canApply()).toBe(true)
    expect(modal.notes()).toEqual([])
    expect(modal.askSource).not.toHaveBeenCalled()
    modal.apply()
    expect(modal.onApply.mock.calls[0][0]).toEqual({ projectId: 'p-vault', query: 'value by class' })
  })

  it('warns that combining clears what only fits one source', () => {
    const modal = setup({ tile: { ...plainTile, clearingNote: 'Its filter will be cleared.' } })
    modal.toggle('Vault')
    expect(modal.notes()).toEqual(['Its filter will be cleared.'])
  })

  it('takes several sources for a tile with no question yet, and asks nothing', () => {
    const modal = setup({ tile: { ...plainTile, query: undefined } })
    modal.toggle('Vault')

    expect(modal.askSource).not.toHaveBeenCalled()
    expect(modal.status('Vault')).toBe('')
    expect(modal.notes()).toEqual([
      'This tile has no question yet. Once it has one, this shows how the answers line up.',
    ])
    modal.apply()
    expect(modal.onApply.mock.calls[0][0]).toMatchObject({
      combine: { version: 1, sources: [LEDGER, VAULT] },
      answers: {},
    })
  })

  it('lists a project once, however often the host does', () => {
    const modal = setup({ projectSelectList: [...PROJECTS, { projectId: '3', displayName: 'Desk' }] })
    expect(modal.labels()).toEqual(['Ledger', 'Vault', 'Desk'])
  })

  describe('closing', () => {
    const reasonFor = (modal, projectId) => modal.request(projectId).axiosSource.token.reason?.message

    it('cancels what is still being asked, and starts over the next time', async () => {
      const modal = setup()
      modal.toggle('Vault')
      modal.cancel()
      expect(modal.onClose).toHaveBeenCalledTimes(1)
      wrapper.setProps({ isVisible: false })

      expect(reasonFor(modal, 'p-vault')).toBe(REQUEST_CANCELLED_ERROR)
      expect(modal.onApply).not.toHaveBeenCalled()

      // Once it has faded out
      await act(async () => new Promise((resolve) => setTimeout(resolve, 250)))
      wrapper.setProps({ isVisible: true })
      wrapper.update()
      expect(modal.ticked()).toEqual(['Ledger'])

      // A late answer to the closed window says nothing about this one
      await modal.request('p-vault').answer(byClass())
      modal.toggle('Vault')
      expect(modal.status('Vault')).toBe('Asking…')
      expect(modal.requests).toHaveLength(4)
    })

    it('closes with Escape, and not with a click outside', () => {
      const modal = setup()
      wrapper.find('.ReactModal__Overlay').hostNodes().simulate('click')
      expect(modal.onClose).not.toHaveBeenCalled()
      wrapper.find('.ReactModal__Content').hostNodes().simulate('keydown', { key: 'Escape', keyCode: 27 })
      expect(modal.onClose).toHaveBeenCalledTimes(1)
    })

    it('cancels what is still being asked when the tile goes away', () => {
      const modal = setup()
      modal.toggle('Vault')
      wrapper.unmount()
      wrapper = undefined
      expect(reasonFor(modal, 'p-ledger')).toBe(REQUEST_CANCELLED_ERROR)
    })
  })
})
