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

const getEmptyMessage = (container) => container.querySelector('.sankey-empty-message')

const getNodeBoxes = (container) =>
  Array.from(container.querySelectorAll('.sankey-node rect')).map((rect) => {
    const top = Number(rect.getAttribute('y'))
    return { top, bottom: top + Number(rect.getAttribute('height')) }
  })

describe('ChataSankeyDiagram', () => {
  it('explains a blank chart when every value is zero or empty', () => {
    const { container } = renderSankey([['Kalshi', 'Silver', null]])
    const message = getEmptyMessage(container)
    expect(message.textContent).toBe('No positive values to display')
    // Centered in the drawing area, left of the control buttons
    expect(message.getAttribute('text-anchor')).toBe('middle')
    expect(Number(message.getAttribute('y'))).toBe(200)
    expect(Number(message.getAttribute('x'))).toBeGreaterThan(250)
    expect(Number(message.getAttribute('x'))).toBeLessThan(300)
  })

  it('explains a blank chart when the path columns are empty', () => {
    const { container } = renderSankey([[null, 'Silver', 5]])
    expect(getEmptyMessage(container).textContent).toBe('No values in the selected path columns')
  })

  it('draws a single flow as a short band centered vertically', () => {
    const { container } = renderSankey([['Kalshi', 'Silver', 5]])
    const boxes = getNodeBoxes(container)
    expect(getEmptyMessage(container)).toBeNull()
    expect(boxes).toHaveLength(2)
    boxes.forEach(({ top, bottom }) => {
      expect(bottom - top).toBeLessThanOrEqual(80)
      // Drawing area is 400 - 20 margin = 380 tall
      expect(Math.abs((top + bottom) / 2 - 190)).toBeLessThan(5)
    })
  })

  it('still fills the height when a column has many nodes', () => {
    const data = Array.from({ length: 8 }, (_, i) => [`Source ${i}`, 'Silver', 5])
    const boxes = getNodeBoxes(renderSankey(data).container)
    expect(boxes).toHaveLength(9)
    expect(Math.max(...boxes.map((b) => b.bottom)) - Math.min(...boxes.map((b) => b.top))).toBeGreaterThan(360)
  })
})
