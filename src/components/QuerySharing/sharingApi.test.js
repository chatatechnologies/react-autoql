import { saveQuery, fetchSavedQueries, leaveSavedQuery } from 'autoql-fe-utils'

import { createShare, deleteShare, listShares, normalizeSavedQuery, saveQueryForMe, toShareError } from './sharingApi'

jest.mock('autoql-fe-utils', () => ({
  ...jest.requireActual('autoql-fe-utils'),
  saveQuery: jest.fn(),
  fetchSavedQueries: jest.fn(),
  leaveSavedQuery: jest.fn(),
}))

const AUTH = { token: 't', apiKey: 'k', domain: 'd' }

beforeEach(() => jest.clearAllMocks())

// Items as GET /query/saved-queries returns them
const SAVED_QUERY = {
  id: 'sq_b65clV5YRLqKbE7tS6Ywqg',
  text: 'Total CC sent by counterparty in the last 30 days',
  project_id: 'CT_ykLpKVFLNM2ctO3',
  organization_id: 'org_414b0667-d33b-4957-a112-a86b91f75596',
  message: 'Added provider wallet as a custom column',
  request: null,
  display_config: null,
  created_by_id: 'eerinle@chata.ai',
  created_by_email: 'eerinle@chata.ai',
  created_at: '2026-11-27T14:54:00Z',
  is_owner: false,
  users: [{ user_id: 'nmoore@chata.ai', user_email: 'nmoore@chata.ai', shared_at: '2026-11-28T09:00:00Z' }],
}

describe('normalizeSavedQuery', () => {
  it('turns a saved query into a share', () => {
    expect(normalizeSavedQuery(SAVED_QUERY)).toEqual({
      id: 'sq_b65clV5YRLqKbE7tS6Ywqg',
      projectId: 'CT_ykLpKVFLNM2ctO3',
      query: { query: 'Total CC sent by counterparty in the last 30 days' },
      note: 'Added provider wallet as a custom column',
      created_at: '2026-11-27T14:54:00.000Z',
      shared_by: { id: 'eerinle@chata.ai', email: 'eerinle@chata.ai' },
      recipients: [{ id: 'nmoore@chata.ai', email: 'nmoore@chata.ai', sharedAt: '2026-11-28T09:00:00.000Z' }],
      isOwn: false,
    })
  })

  it('has no note for a null message', () => {
    expect(normalizeSavedQuery({ ...SAVED_QUERY, message: null }).note).toBeUndefined()
  })

  it('takes the user id as the email when there is no user_email', () => {
    expect(normalizeSavedQuery({ ...SAVED_QUERY, users: [{ user_id: 'a@x.com' }] }).recipients).toEqual([
      { id: 'a@x.com', email: 'a@x.com', sharedAt: undefined },
    ])
  })

  it('brings back the request and display config as the query’s settings', () => {
    const share = normalizeSavedQuery({
      ...SAVED_QUERY,
      request: { filters: [{ name: 'f' }], orders: [{ name: 'o' }] },
      display_config: { displayType: 'column', chartControls: { showAverageLine: true } },
    })
    expect(share.query).toEqual({
      query: 'Total CC sent by counterparty in the last 30 days',
      filters: [{ name: 'f' }],
      orders: [{ name: 'o' }],
      displayType: 'column',
      chartControls: { showAverageLine: true },
    })
  })

  it('takes whether the caller made it from is_owner', () => {
    expect(normalizeSavedQuery({ ...SAVED_QUERY, is_owner: true }).isOwn).toBe(true)
  })

  it('leaves out a time it can’t read', () => {
    expect(normalizeSavedQuery({ ...SAVED_QUERY, created_at: 'nope' }).created_at).toBeUndefined()
  })
})

describe('toShareError', () => {
  it('explains known reference ids', () => {
    expect(toShareError({ reference_id: '1.1.530', message: 'Forbidden' }).message).toMatch(/another project/)
  })

  it('falls back to the server message, then the fallback', () => {
    expect(toShareError({ reference_id: '9', message: 'Oops' }).message).toBe('Oops')
    expect(toShareError(undefined, 'Fallback').message).toBe('Fallback')
  })

  it('keeps an Error as it is', () => {
    const error = new Error('x')
    expect(toShareError(error)).toBe(error)
  })
})

describe('sharing API calls', () => {
  it('createShare saves the query by id with the recipients as users and the note as the message', async () => {
    saveQuery.mockResolvedValue({ ...SAVED_QUERY, id: 'sq_1', text: undefined, users: [] })
    const query = {
      query: 'total sales',
      queryId: 'q_1',
      displayType: 'column',
      filters: [{ name: 'f' }],
      columnSelects: [{ name: 'c' }],
      chartControls: { showAverageLine: true },
    }

    const share = await createShare({ recipients: ['a@x.com'], note: 'Look', query, authentication: AUTH })

    expect(saveQuery).toHaveBeenCalledWith({
      ...AUTH,
      queryId: 'q_1',
      users: [{ user_id: 'a@x.com', user_email: 'a@x.com' }],
      message: 'Look',
      request: { filters: [{ name: 'f' }], columnSelects: [{ name: 'c' }] },
      displayConfig: { displayType: 'column', chartControls: { showAverageLine: true } },
    })
    // What the response doesn't echo back comes from the request.
    expect(share.id).toBe('sq_1')
    expect(share.query.query).toBe('total sales')
    expect(share.recipients).toEqual([{ email: 'a@x.com', id: 'a@x.com' }])
  })

  it('createShare rejects with a readable Error', async () => {
    saveQuery.mockRejectedValue({ reference_id: '1.1.531' })
    await expect(createShare({ recipients: ['a@x.com'], query: { queryId: 'q_1' } })).rejects.toThrow(
      'That query couldn’t be found.',
    )
  })

  it('saveQueryForMe saves with no users', async () => {
    saveQuery.mockResolvedValue({ ...SAVED_QUERY, id: 'sq_9', users: [] })
    const share = await saveQueryForMe({ query: { query: 'top customers', queryId: 'q_9' }, authentication: AUTH })
    expect(saveQuery).toHaveBeenCalledWith({
      ...AUTH,
      queryId: 'q_9',
      users: [],
      message: undefined,
      request: undefined,
      displayConfig: undefined,
    })
    expect(share.isOwn).toBe(true)
  })

  it('listShares normalizes each saved query', async () => {
    fetchSavedQueries.mockResolvedValue([
      { ...SAVED_QUERY, id: 'sq_1', text: 'a' },
      { ...SAVED_QUERY, id: 'sq_2', text: 'b' },
    ])
    const shares = await listShares(AUTH)
    expect(fetchSavedQueries).toHaveBeenCalledWith(AUTH)
    expect(shares.map((s) => [s.id, s.query.query])).toEqual([
      ['sq_1', 'a'],
      ['sq_2', 'b'],
    ])
  })

  it('deleteShare leaves the saved query', async () => {
    leaveSavedQuery.mockResolvedValue({})
    await deleteShare('sq_1', AUTH)
    expect(leaveSavedQuery).toHaveBeenCalledWith({ ...AUTH, savedQueryId: 'sq_1' })
  })
})
