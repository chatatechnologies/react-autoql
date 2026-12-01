import React from 'react'
import { render } from '@testing-library/react'
import ChataSankeyDiagram from './ChataSankeyDiagram'

const columns = [
  { name: 'settlement_source', display_name: 'Settlement Source Name', type: 'STRING' },
  { name: 'commodity', display_name: 'Commodity Name', type: 'STRING' },
  { name: 'cap_strike', display_name: 'Cap Strike', type: 'QUANTITY' },
]

const renderSankey = (data) =>
  render(
    <svg>
      <ChataSankeyDiagram columns={columns} data={data} width={600} height={400} />
    </svg>,
  )

describe('ChataSankeyDiagram empty state', () => {
  it('explains a blank chart when every value is zero or empty', () => {
    const { container } = renderSankey([['Kalshi', 'Silver', null]])
    expect(container.querySelector('.sankey-empty-message').textContent).toBe('No positive values to display')
  })

  it('explains a blank chart when the path columns are empty', () => {
    const { container } = renderSankey([[null, 'Silver', 5]])
    expect(container.querySelector('.sankey-empty-message').textContent).toMatch(/path columns are empty/)
  })

  it('shows no empty message when there are flows', () => {
    const { container } = renderSankey([['Kalshi', 'Silver', 5]])
    expect(container.querySelector('.sankey-empty-message')).toBeNull()
  })
})
