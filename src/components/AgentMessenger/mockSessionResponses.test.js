import { getMockStatusLines } from './mockSessionResponses'

describe('getMockStatusLines', () => {
  it('sends only the lines a run passes through on its way to the phase it stops at', () => {
    expect(getMockStatusLines('planning').map((status) => status.text)).toEqual(['Thinking…'])
    expect(getMockStatusLines('data').map((status) => status.text)).toEqual(['Thinking…', 'Fetching data…'])
    expect(getMockStatusLines('summary').map((status) => status.text)).toEqual([
      'Thinking…',
      'Fetching data…',
      'Writing the summary…',
    ])
  })

  it('falls back to the first line for an unknown or missing phase', () => {
    expect(getMockStatusLines(null).map((status) => status.text)).toEqual(['Thinking…'])
  })
})
