import {
  getAnswerStatus,
  getClearingNote,
  getCombineEdit,
  getCombineForNewQuestion,
  getOpeningView,
  isSameCombine,
} from '../combineEditor'
import {
  buildCombinedResponse,
  combineAnswers,
  getCombineSpec,
  getEffectiveCombinedView,
  getTotalWithheldReason,
} from '../combineTile'

// The same two systems as combineTile.test.js, a ledger and a vault, and a third one, a desk

const column = (overrides) => ({
  alt_name: '',
  display_name: overrides.name,
  groupable: false,
  is_visible: true,
  type: 'STRING',
  ...overrides,
})

const answer = ({ columns, rows, countRows }) => ({
  data: {
    reference_id: '1.1.210',
    message: 'Success',
    data: { query_id: 'q_1', columns, rows, count_rows: countRows ?? rows.length },
  },
})

const failure = { data: { reference_id: '1.1.550', message: 'Internal Service Error: something went wrong' } }

const byClass = ({ group = 'class', number = 'value', label = 'Market Value', type = 'DOLLAR_AMT', rows } = {}) =>
  answer({
    columns: [
      column({ name: group, display_name: 'Asset Class', groupable: true }),
      column({ name: number, display_name: label, type }),
    ],
    rows: rows ?? [
      ['Equity', 4],
      ['Cash', 1],
    ],
  })

const single = ({ name = 'sum(value)', label = 'Total Market Value', type = 'DOLLAR_AMT', value = 7 } = {}) =>
  answer({ columns: [column({ name, display_name: label, type })], rows: [[value]] })

const byAdvisorAndClass = answer({
  columns: [
    column({ name: 'advisor', display_name: 'Advisor', groupable: true }),
    column({ name: 'class', display_name: 'Asset Class', groupable: true }),
    column({ name: 'value', display_name: 'Market Value', type: 'DOLLAR_AMT' }),
  ],
  rows: [['Ann', 'Equity', 1]],
})

const LEDGER = { projectId: 'p-ledger', label: 'Ledger' }
const VAULT = { projectId: 'p-vault', label: 'Vault' }
const DESK = { projectId: 3, label: 'Desk' }

const editOf = ({ sources = [LEDGER, VAULT], answers, ...rest } = {}) =>
  getCombineEdit({ sources, answers, ownProjectId: 'p-ledger', ...rest })

// The answers lined up by the spec the window saves, as the tile lines them up when it runs
const runTile = ({ combine }, answers) => {
  const spec = getCombineSpec({ combine })
  return combineAnswers({
    spec,
    ownProjectId: 'p-ledger',
    outcomes: spec.sources.map((source) => ({ ...source, response: answers[source.projectId] })),
  })
}

describe('getCombineEdit', () => {
  it('shows which column each source gives and what it does, and saves no pairs when pairing by itself does it', () => {
    const answers = {
      'p-ledger': byClass(),
      'p-vault': byClass({ group: 'cls', number: 'amt', label: 'Amount' }),
    }
    const edit = editOf({ answers })

    expect(edit.labels).toEqual(['Ledger', 'Vault'])
    expect(edit.rows.map((row) => [row.as, ...row.cells.map((cell) => cell.name), row.effect])).toEqual([
      ['Asset Class', 'Asset Class', 'Asset Class', 'Groups the rows'],
      ['Market Value', 'Market Value', 'Amount', 'Adds up'],
    ])
    expect(edit.warnings).toEqual([])
    expect(edit.opensOn).toBe('source')
    expect(edit.combine).toEqual({ version: 1, sources: [LEDGER, VAULT], view: 'source' })
  })

  it("puts the tile's own source first, whichever order the sources are ticked in", () => {
    const answers = { 'p-ledger': byClass(), 'p-vault': byClass({ label: 'Amount' }) }
    const edit = editOf({ sources: [VAULT, LEDGER], answers })

    expect(edit.labels).toEqual(['Ledger', 'Vault'])
    expect(edit.rows[1].as).toBe('Market Value')
  })

  it('opens a single number that adds up on its total', () => {
    const edit = editOf({ answers: { 'p-ledger': single(), 'p-vault': single() } })

    expect(edit.opensOn).toBe('total')
    expect(edit.combine.view).toBe('total')
  })

  describe('numbers of different types', () => {
    const answers = { 'p-ledger': single({ type: 'QUANTITY' }), 'p-vault': single({ name: 'sum(amt)' }) }

    it('names the types and offers to add them up', () => {
      const edit = editOf({ answers })

      expect(edit.rows).toEqual([
        {
          as: 'Total Market Value',
          cells: [
            { projectId: 'p-ledger', name: 'Total Market Value', type: 'plain number' },
            { projectId: 'p-vault', name: 'Total Market Value', type: 'dollar amount' },
          ],
          effect: "Doesn't add up",
          canAddUp: true,
          isAddedUp: false,
        },
      ])
      expect(edit.warnings).toEqual([
        'The two numbers have different types, so there is no total. Tick "Add up" if they mean the same thing.',
      ])
      expect(edit.opensOn).toBe('source')
      expect(edit.combine).toEqual({ version: 1, sources: [LEDGER, VAULT], view: 'source' })
    })

    it('saves the pairs with their total once "Add up" is ticked, and the tile then adds them up', () => {
      const edit = editOf({ answers, addUp: { 'Total Market Value': true } })

      expect(edit.rows[0]).toMatchObject({ effect: 'Adds up', canAddUp: true, isAddedUp: true })
      expect(edit.warnings).toEqual([])
      expect(edit.combine).toEqual({
        version: 1,
        sources: [LEDGER, VAULT],
        columns: [
          {
            as: 'Total Market Value',
            role: 'measure',
            from: { 'p-ledger': 'sum(value)', 'p-vault': 'sum(amt)' },
            total: 'sum',
          },
        ],
        view: 'total',
      })

      const combined = runTile(edit, answers)
      expect(getTotalWithheldReason(combined)).toBeUndefined()
      const total = buildCombinedResponse({ combined, view: edit.combine.view })
      expect(total.data.data.rows).toEqual([[14]])
    })

    it('goes back to pairing by itself once "Add up" is unticked again', () => {
      const saved = editOf({ answers, addUp: { 'Total Market Value': true } }).combine
      const edit = editOf({ answers, saved, addUp: { 'Total Market Value': false } })

      expect(edit.rows[0].isAddedUp).toBe(false)
      expect(edit.combine).toEqual({ version: 1, sources: [LEDGER, VAULT], view: 'source' })
    })

    it('opens with "Add up" as it was saved, and changes nothing by itself', () => {
      const saved = editOf({ answers, addUp: { 'Total Market Value': true } }).combine
      const edit = editOf({ answers, saved })

      expect(edit.rows[0].isAddedUp).toBe(true)
      expect(edit.combine).toEqual(saved)
      expect(isSameCombine(edit.combine, saved)).toBe(true)
    })

    it('keeps adding up when a source ticked since needs other pairs', () => {
      const saved = editOf({ answers, addUp: { 'Total Market Value': true } }).combine
      const edit = editOf({
        sources: [LEDGER, VAULT, DESK],
        answers: { ...answers, 3: single({ name: 'n', label: 'Holdings Worth' }) },
        saved,
      })

      expect(edit.hasMismatch).toBe(false)
      expect(edit.rows[0]).toMatchObject({ as: 'Total Market Value', isAddedUp: true })
      expect(edit.rows[0].cells.map((cell) => cell.name)).toEqual([
        'Total Market Value',
        'Total Market Value',
        'Holdings Worth',
      ])
      expect(edit.combine.columns[0].from).toEqual({ 'p-ledger': 'sum(value)', 'p-vault': 'sum(amt)', 3: 'n' })
    })

    it('names the number when it isn’t the only one, or the sources are more than two', () => {
      const three = editOf({ sources: [LEDGER, VAULT, DESK], answers: { ...answers, 3: single() } })
      expect(three.warnings).toEqual([
        'Total Market Value has a different type in each source, so there is no total. Tick "Add up" if it means the same thing in all of them.',
      ])
    })

    it('offers nothing for an average or a percentage', () => {
      const average = editOf({
        answers: {
          'p-ledger': single({ label: 'Average Value' }),
          'p-vault': single({ label: 'Value', type: 'QUANTITY' }),
        },
      })
      expect(average.rows[0]).toMatchObject({ effect: "Doesn't add up", canAddUp: false })
      expect(average.warnings).toEqual([])

      const percentage = editOf({
        answers: { 'p-ledger': single({ label: 'Return', type: 'PERCENT' }), 'p-vault': single({ label: 'Return' }) },
      })
      expect(percentage.rows[0]).toMatchObject({ effect: "Doesn't add up", canAddUp: false })
      expect(percentage.combine.view).toBe('source')
    })
  })

  it("says why an answer can't line up, and what to do", () => {
    const edit = editOf({ answers: { 'p-ledger': byClass(), 'p-vault': byAdvisorAndClass } })

    expect(edit.hasMismatch).toBe(true)
    expect(edit.rows).toEqual([])
    expect(edit.warnings).toEqual([
      "Vault's answer doesn't line up: it has 2 group-bys and 1 number, against 1 group-by and 1 number. Untick Vault, or give it a tile of its own.",
    ])
  })

  it('goes on without a source that failed: no total for now, and the view is left to the first whole answer', () => {
    const edit = editOf({ answers: { 'p-ledger': single(), 'p-vault': failure } })

    expect(edit.hasMismatch).toBe(false)
    expect(edit.rows).toEqual([])
    expect(edit.warnings).toEqual(['There is no total: Vault is missing.'])
    expect(edit.opensOn).toBe('source')
    expect(edit.combine).toEqual({ version: 1, sources: [LEDGER, VAULT] })
  })

  it('says there is no total when an answer holds only part of its rows', () => {
    const { data } = single().data
    const cutShort = { data: { ...single().data, data: { ...data, count_rows: 9 } } }
    const edit = editOf({ answers: { 'p-ledger': single(), 'p-vault': cutShort } })

    expect(edit.warnings).toEqual(['There is no total: Vault returned only part of its rows.'])
    expect(edit.opensOn).toBe('source')
  })

  it('leaves the view to the first whole answer while a source is still answering, or none has', () => {
    expect(editOf({ answers: { 'p-ledger': single() } }).combine).toEqual({ version: 1, sources: [LEDGER, VAULT] })

    const nothingYet = editOf({ answers: {} })
    expect(nothingYet.combine).toEqual({ version: 1, sources: [LEDGER, VAULT] })
    expect(nothingYet).toMatchObject({ rows: [], labels: [], warnings: [], hasMismatch: false, opensOn: undefined })
  })

  it('says a list is listed: it has no total to offer', () => {
    const list = (type) =>
      answer({
        columns: [column({ name: 'account', display_name: 'Account' }), column({ name: 'value', type })],
        rows: [['A-1', 5]],
      })
    const edit = editOf({ answers: { 'p-ledger': list('DOLLAR_AMT'), 'p-vault': list('QUANTITY') } })

    expect(edit.rows.map((row) => [row.effect, row.canAddUp])).toEqual([
      ['Listed', false],
      ['Listed', false],
    ])
    expect(edit.warnings).toEqual([])
  })

  describe('a tile that has a spec already', () => {
    const answers = { 'p-ledger': byClass(), 'p-vault': byClass({ number: 'amt', label: 'Amount' }), 3: byClass() }
    const saved = {
      version: 1,
      sources: [LEDGER, VAULT, DESK],
      columns: [
        { as: 'Class', role: 'group', from: { 'p-ledger': 'class', 'p-vault': 'class', 3: 'class' } },
        { as: 'Worth', role: 'measure', from: { 'p-ledger': 'value', 'p-vault': 'amt', 3: 'value' } },
      ],
      rename: { Class: { Equities: 'Equity' } },
      sourceColumn: 'System',
      view: 'table',
    }

    it('keeps its pairs, names, renames and view while every ticked source fits them', () => {
      const edit = editOf({ answers, saved, sources: saved.sources })

      expect(edit.rows.map((row) => row.as)).toEqual(['Class', 'Worth'])
      expect(edit.combine).toEqual(saved)
      expect(edit.opensOn).toBe('table')
    })

    it('drops the unticked source from its pairs', () => {
      const edit = editOf({ answers, saved })

      expect(edit.combine.sources).toEqual([LEDGER, VAULT])
      expect(edit.combine.columns.map((c) => c.from)).toEqual([
        { 'p-ledger': 'class', 'p-vault': 'class' },
        { 'p-ledger': 'value', 'p-vault': 'amt' },
      ])
      expect(edit.combine).toMatchObject({ rename: saved.rename, sourceColumn: 'System', view: 'table' })
    })

    it('pairs by itself when the pairs were made for other columns', () => {
      const edit = editOf({
        answers: { 'p-ledger': byClass({ group: 'a', number: 'b' }), 'p-vault': byClass({ group: 'c', number: 'd' }) },
        saved,
      })

      expect(edit.hasMismatch).toBe(false)
      expect(edit.rows.map((row) => row.as)).toEqual(['Asset Class', 'Market Value'])
      expect(edit.combine.columns).toBeUndefined()
    })
  })

  it('finds a column by another of its names when two share the first one', () => {
    const twice = answer({
      columns: [
        column({ name: 'value', display_name: 'Cost', type: 'DOLLAR_AMT' }),
        column({ name: 'value', display_name: 'Worth', type: 'DOLLAR_AMT' }),
      ],
      rows: [[1, 2]],
    })
    const counts = answer({
      columns: [
        column({ name: 'cost', display_name: 'Cost', type: 'QUANTITY' }),
        column({ name: 'worth', display_name: 'Worth', type: 'QUANTITY' }),
      ],
      rows: [[10, 20]],
    })
    const answers = { 'p-ledger': twice, 'p-vault': counts }
    const edit = editOf({ answers, addUp: { Cost: true, Worth: true } })

    expect(edit.combine.columns.map((c) => c.from['p-ledger'])).toEqual(['value', 'Worth'])
    expect(runTile(edit, answers).rows.map((row) => row.values)).toEqual([
      [1, 2],
      [10, 20],
    ])
  })
})

describe('getOpeningView', () => {
  const combined = (answers) => runTile({ combine: { sources: [LEDGER, VAULT] } }, answers)
  const numbers = combined({ 'p-ledger': single(), 'p-vault': single() })
  const groups = combined({ 'p-ledger': byClass(), 'p-vault': byClass() })
  const unlike = combined({ 'p-ledger': single(), 'p-vault': single({ type: 'QUANTITY' }) })

  it('is the total for a single number that adds up, else by source', () => {
    expect(getOpeningView(numbers)).toBe('total')
    expect(getOpeningView(groups)).toBe('source')
    expect(getOpeningView(unlike)).toBe('source')
  })

  it('stays on the table, and on a total while there is one', () => {
    expect(getOpeningView(numbers, 'table')).toBe('table')
    expect(getOpeningView(groups, 'total')).toBe('total')
    expect(getOpeningView(unlike, 'total')).toBe('source')
  })

  it('is a view the tile can show', () => {
    ;[numbers, groups, unlike].forEach((answers) => {
      expect(getEffectiveCombinedView(answers, getOpeningView(answers))).toBe(getOpeningView(answers))
    })
  })
})

describe('isSameCombine', () => {
  const combine = { version: 1, sources: [LEDGER, DESK], view: 'source' }

  it('looks past the view, the labels, the order of the sources and how ids are typed', () => {
    expect(isSameCombine(combine, { ...combine, view: 'total' })).toBe(true)
    expect(
      isSameCombine(combine, {
        sources: [{ projectId: '3' }, { projectId: 'p-ledger', label: 'Renamed' }],
        columns: [],
      }),
    ).toBe(true)
  })

  it('takes a spec with fewer than two sources for none', () => {
    expect(isSameCombine(undefined, { sources: [LEDGER] })).toBe(true)
    expect(isSameCombine(undefined, null)).toBe(true)
    expect(isSameCombine(undefined, combine)).toBe(false)
  })

  it('sees other sources, other pairs and other renames', () => {
    expect(isSameCombine(combine, { ...combine, sources: [LEDGER, VAULT] })).toBe(false)
    expect(isSameCombine(combine, { ...combine, columns: [{ as: 'Value', total: 'sum' }] })).toBe(false)
    expect(isSameCombine(combine, { ...combine, rename: { Class: { a: 'b' } } })).toBe(false)
  })

  it('takes a field left undefined for one that a saved tile lost', () => {
    const columns = [{ as: 'Value', role: 'measure', total: undefined }]
    expect(isSameCombine({ ...combine, columns }, JSON.parse(JSON.stringify({ ...combine, columns })))).toBe(true)
  })
})

describe('getCombineForNewQuestion', () => {
  it('keeps the sources and the view, and drops the pairs and renames', () => {
    const combine = { version: 1, sources: [LEDGER, VAULT], view: 'table', columns: [{ as: 'Value' }], rename: {} }
    expect(getCombineForNewQuestion(combine)).toEqual({ version: 1, sources: [LEDGER, VAULT], view: 'table' })
  })

  it('is the same spec when there is nothing to drop', () => {
    const combine = { sources: [LEDGER, VAULT] }
    expect(getCombineForNewQuestion(combine)).toBe(combine)
    expect(getCombineForNewQuestion(undefined)).toBeUndefined()
  })
})

describe('getAnswerStatus', () => {
  const rows = (count) => Array.from({ length: count }, () => ['x'])
  const columns = [column({ name: 'a' })]

  it('counts the rows, and says when there are none or only part of them', () => {
    expect(getAnswerStatus(answer({ columns, rows: rows(1) }))).toBe('1 row')
    expect(getAnswerStatus(answer({ columns, rows: rows(9) }))).toBe('9 rows')
    expect(getAnswerStatus(answer({ columns, rows: [] }))).toBe('No rows for this question')
    expect(getAnswerStatus(answer({ columns, rows: rows(2), countRows: 1234 }))).toBe('2 of 1,234 rows')
  })

  it('says why a source has no answer, when it says so itself', () => {
    expect(getAnswerStatus(failure)).toBe("Didn't answer: Internal Service Error (1.1.550)")
    expect(getAnswerStatus(undefined)).toBe("Didn't answer")
  })
})

describe('getClearingNote', () => {
  it('names what the user would miss, and whose it was', () => {
    expect(getClearingNote({ tableFilters: [{ name: 'a' }] }, 'Ledger')).toBe(
      "This tile's filter will be cleared. It only fits Ledger.",
    )
    expect(
      getClearingNote(
        { tableFilters: [{}], filters: [{}], orders: [{}], axisSorts: { 'x-0': 'asc' }, columnSelects: [{}, {}] },
        'Ledger',
      ),
    ).toBe("This tile's filters, sort and added columns will be cleared. They only fit Ledger.")
    expect(getClearingNote({ axisSorts: { 'x-0': 'alpha-asc' } })).toBe("This tile's sort will be cleared.")
  })

  it('says nothing when there is nothing to miss', () => {
    expect(getClearingNote(undefined, 'Ledger')).toBeUndefined()
    expect(
      getClearingNote({ tableFilters: [], filters: [], orders: [], axisSorts: { 'x-0': null }, columnSelects: [] }),
    ).toBeUndefined()
  })
})
