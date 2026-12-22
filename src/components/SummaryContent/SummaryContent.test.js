import React from 'react'
import { shallow } from 'enzyme'
import SummaryContent from './SummaryContent'

const setup = (props = {}) => {
  return shallow(<SummaryContent content='Test summary content' {...props} />)
}

describe('SummaryContent', () => {
  describe('rendering', () => {
    test('renders without crashing', () => {
      const wrapper = setup()
      expect(wrapper.find('.summary-content').exists()).toBe(true)
    })

    test('renders Analysis title by default', () => {
      const wrapper = setup()
      expect(wrapper.find('.summary-content-title').exists()).toBe(true)
    })

    test('does not render title when showTitle=false', () => {
      const wrapper = setup({ showTitle: false })
      expect(wrapper.find('.summary-content-title').exists()).toBe(false)
    })

    test('renders focusPrompt section when focusPromptUsed is provided', () => {
      const wrapper = setup({ focusPromptUsed: 'Filter by region' })
      expect(wrapper.find('.summary-content-focus-prompt').exists()).toBe(true)
      expect(wrapper.find('.summary-content-focus-prompt').text()).toBe('Analysis objective: Filter by region')
    })

    test('does not render focusPrompt section when focusPromptUsed is not provided', () => {
      const wrapper = setup({ focusPromptUsed: undefined })
      expect(wrapper.find('.summary-content-focus-prompt').exists()).toBe(false)
    })

    test('applies custom className', () => {
      const wrapper = setup({ className: 'my-class' })
      expect(wrapper.find('.summary-content').hasClass('my-class')).toBe(true)
    })

    test('applies custom titleClassName', () => {
      const wrapper = setup({ titleClassName: 'title-class' })
      expect(wrapper.find('.summary-content-title').hasClass('title-class')).toBe(true)
    })

    test('renders ReactMarkdown for content', () => {
      const wrapper = setup({ content: '**Bold text**' })
      expect(wrapper.find('ReactMarkdown').exists()).toBe(true)
    })

    test('passes content string to ReactMarkdown', () => {
      const wrapper = setup({ content: 'Hello world' })
      expect(wrapper.find('ReactMarkdown').prop('children')).toBe('Hello world')
    })
  })
})

describe('analysis items (text and tables, as the data agent sends them)', () => {
  const { render, screen } = require('@testing-library/react')

  const items = [
    { id: 'a', type: 'text', data: { text: 'Sales by **region**:' } },
    {
      id: 'b',
      type: 'table',
      data: {
        columns: [
          { display_name: 'Region', type: 'STRING' },
          { display_name: 'Sales', type: 'QUANTITY' },
        ],
        rows: [
          ['West', 120],
          ['East', 80],
        ],
      },
    },
    { id: 'c', type: 'text', data: { text: 'West led.' } },
  ]

  test('draws each table as a table, between the text around it', () => {
    const { container } = render(<SummaryContent content='ignored when items are given' items={items} />)

    const parts = [...container.querySelector('.summary-content').children].map((el) => el.className)
    expect(parts.filter((name) => !name.includes('title'))).toStrictEqual([
      expect.stringContaining('summary-content-markdown'),
      'summary-content-table',
      expect.stringContaining('summary-content-markdown'),
    ])

    const table = screen.getByTestId('summary-content-table')
    expect(table.textContent).toContain('Region')
    expect(table.textContent).toContain('West')
    expect(table.textContent).toContain('East')
    expect(screen.getByText('region').tagName).toBe('STRONG')
    expect(screen.queryByText('ignored when items are given')).toBeNull()
  })

  test('falls back to the Markdown content without items, as older messages have', () => {
    render(<SummaryContent content='Just text' />)
    expect(screen.getByText('Just text')).toBeTruthy()
    expect(screen.queryByTestId('summary-content-table')).toBeNull()
  })
})
