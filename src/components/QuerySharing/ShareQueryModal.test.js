import React from 'react'
import { mount } from 'enzyme'
import { act } from 'react-dom/test-utils'

import ShareQueryModal from './ShareQueryModal'

const QUERY = {
  query: 'total sales by customer',
  queryId: 'q-1',
  displayType: 'column',
  filters: [{ key: 'customer', value: 'c1', format_txt: 'Brown Family', show_message: 'Customer' }],
}

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

const setup = (props = {}) => {
  const wrapper = mount(<ShareQueryModal isVisible query={QUERY} {...props} />)
  const input = () => wrapper.find('.react-autoql-email-chip-input-field').hostNodes()
  const typeRecipient = (email) => input().simulate('change', { target: { value: email } })
  const addRecipient = (email) => {
    typeRecipient(email)
    input().simulate('keydown', { key: 'Enter' })
  }
  // Button marks itself disabled with a class, and still fires onClick.
  const shareButton = () =>
    wrapper
      .find('button')
      .filterWhere((b) => b.text() === 'Share')
      .first()
  const isShareDisabled = () => shareButton().hasClass('disabled')
  const clickShare = async () => {
    shareButton().simulate('click')
    await flush()
    wrapper.update()
  }
  return { wrapper, addRecipient, typeRecipient, isShareDisabled, clickShare }
}

describe('ShareQueryModal', () => {
  it('shows the query, its locked filters, and that it runs with the recipient’s access', () => {
    const { wrapper } = setup()
    const preview = wrapper.find('[data-test="react-autoql-share-preview"]').hostNodes()
    expect(preview.text()).toContain('total sales by customer')
    expect(preview.text()).toContain('Brown Family')
    expect(wrapper.find('.react-autoql-share-live-notice').hostNodes().text()).toMatch(/their own data access/)
  })

  it('keeps Share disabled until there is a valid recipient', () => {
    const { addRecipient, isShareDisabled } = setup()
    expect(isShareDisabled()).toBe(true)
    addRecipient('not-an-email')
    expect(isShareDisabled()).toBe(true)
  })

  it('sends the recipients, trimmed note and query, then says who it went to and closes', async () => {
    const createShare = jest.fn(async (body) => ({ id: 's1', ...body }))
    const onSuccessAlert = jest.fn()
    const onClose = jest.fn()
    const { wrapper, addRecipient, isShareDisabled, clickShare } = setup({ createShare, onSuccessAlert, onClose })

    addRecipient('a@x.com')
    addRecipient('b@y.com')
    wrapper.find('textarea').simulate('change', { target: { value: '  Have a look  ' } })
    expect(isShareDisabled()).toBe(false)

    await clickShare()

    expect(createShare).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: ['a@x.com', 'b@y.com'], note: 'Have a look', query: QUERY }),
    )
    expect(onSuccessAlert).toHaveBeenCalledWith('Shared with 2 people')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('names the one recipient in the toast', async () => {
    const onSuccessAlert = jest.fn()
    const { addRecipient, clickShare } = setup({ createShare: jest.fn(async () => ({ id: 's1' })), onSuccessAlert })
    addRecipient('a@x.com')
    await clickShare()
    expect(onSuccessAlert).toHaveBeenCalledWith('Shared with a@x.com')
  })

  it('counts a typed address as a recipient without Enter or comma', async () => {
    const createShare = jest.fn(async (body) => ({ id: 's1', ...body }))
    const { wrapper, typeRecipient, isShareDisabled, clickShare } = setup({ createShare })

    expect(wrapper.find('[data-test="react-autoql-share-hint"]').hostNodes().text()).toMatch(/comma or Enter/)
    typeRecipient('a@x')
    expect(isShareDisabled()).toBe(true)
    typeRecipient('a@x.com')
    expect(isShareDisabled()).toBe(false)

    await clickShare()
    expect(createShare).toHaveBeenCalledWith(expect.objectContaining({ recipients: ['a@x.com'] }))
  })

  it('adds a typed address to the chips already there', async () => {
    const createShare = jest.fn(async (body) => ({ id: 's1', ...body }))
    const { addRecipient, typeRecipient, clickShare } = setup({ createShare })
    addRecipient('a@x.com')
    typeRecipient('b@y.com')
    await clickShare()
    expect(createShare).toHaveBeenCalledWith(expect.objectContaining({ recipients: ['a@x.com', 'b@y.com'] }))
  })

  it('flags addresses the server rejects and stays open to fix them', async () => {
    const error = Object.assign(new Error('Some recipients could not be shared with'), {
      recipientErrors: { 'b@unknown.test': 'No user with this email' },
    })
    const createShare = jest
      .fn()
      .mockRejectedValueOnce(error)
      .mockImplementation(async (body) => ({ id: 's1', ...body }))
    const onErrorCallback = jest.fn()
    const onClose = jest.fn()
    const { wrapper, addRecipient, isShareDisabled, clickShare } = setup({ createShare, onErrorCallback, onClose })

    addRecipient('a@x.com')
    addRecipient('b@unknown.test')
    await clickShare()

    expect(onErrorCallback).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="react-autoql-share-error"]').hostNodes().exists()).toBe(true)
    expect(
      wrapper
        .find('.react-autoql-email-chip-error')
        .hostNodes()
        .map((c) => c.text()),
    ).toEqual(['b@unknown.test'])
    expect(isShareDisabled()).toBe(true)

    // A click while disabled doesn't send.
    await clickShare()
    expect(createShare).toHaveBeenCalledTimes(1)

    // Removing the rejected address clears its error, and sharing goes through.
    wrapper.find('.react-autoql-email-chip-error .react-autoql-chip-delete-btn').hostNodes().simulate('click')
    expect(isShareDisabled()).toBe(false)
    expect(wrapper.find('[data-test="react-autoql-share-error"]').exists()).toBe(false)
    await clickShare()
    expect(createShare).toHaveBeenLastCalledWith(expect.objectContaining({ recipients: ['a@x.com'] }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('passes the viewer’s authentication to createShare', async () => {
    const createShare = jest.fn(async (body) => ({ id: 's1', ...body }))
    const authentication = { token: 't', apiKey: 'k', domain: 'd' }
    const { addRecipient, clickShare } = setup({ createShare, authentication })
    addRecipient('a@x.com')
    await clickShare()
    expect(createShare).toHaveBeenCalledWith(expect.objectContaining({ authentication }))
  })

  it('reports other errors through onErrorCallback', async () => {
    const error = new Error('Network down')
    const onErrorCallback = jest.fn()
    const onClose = jest.fn()
    const { addRecipient, clickShare } = setup({
      createShare: jest.fn(async () => Promise.reject(error)),
      onErrorCallback,
      onClose,
    })
    addRecipient('a@x.com')
    await clickShare()
    expect(onErrorCallback).toHaveBeenCalledWith(error)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('starts fresh when opened again', async () => {
    const { wrapper, addRecipient } = setup()
    addRecipient('a@x.com')
    wrapper.setProps({ isVisible: false })
    wrapper.setProps({ isVisible: true })
    wrapper.update()
    expect(wrapper.find('.react-autoql-email-chip').hostNodes().exists()).toBe(false)
  })
})
