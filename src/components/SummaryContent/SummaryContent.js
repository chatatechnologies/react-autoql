import React from 'react'
import PropTypes from 'prop-types'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'

import { dataFormattingDefault } from 'autoql-fe-utils'

import { Icon } from '../Icon'
import { TableItem } from '../AgentMessenger/renderers'
import { dataFormattingType } from '../../props/types'

import './SummaryContent.scss'

export default class SummaryContent extends React.Component {
  static propTypes = {
    content: PropTypes.string,
    // The analysis as the agent sent it: text and tables in order (autoAnalyze getAnalysisItems).
    // Shown instead of content when given; content is the text alone.
    items: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, type: PropTypes.string, data: PropTypes.object })),
    dataFormatting: dataFormattingType,
    focusPromptUsed: PropTypes.string,
    className: PropTypes.string,
    titleClassName: PropTypes.string,
    focusPromptClassName: PropTypes.string,
    markdownClassName: PropTypes.string,
    showTitle: PropTypes.bool,
  }

  static defaultProps = {
    content: '',
    items: undefined,
    dataFormatting: dataFormattingDefault,
    focusPromptUsed: undefined,
    className: '',
    titleClassName: '',
    focusPromptClassName: '',
    markdownClassName: '',
    showTitle: true,
  }

  renderMarkdown = (content) => {
    if (!content) return null

    // Convert content to string if it's not already
    let contentStr = typeof content === 'string' ? content : String(content)

    // Replace literal "\n" strings with actual newlines if they exist
    // (in case the API returns escaped newlines)
    contentStr = contentStr.replace(/\\n/g, '\n')

    // Pass content directly to react-markdown without any manipulation
    return (
      <ReactMarkdown
        remarkPlugins={[remarkBreaks]}
        components={{
          // Handle lists
          ul: ({ children }) => <ul>{children}</ul>,
          li: ({ children }) => <li>{children}</li>,
          // Handle formatting
          strong: ({ children }) => <strong>{children}</strong>,
          em: ({ children }) => <em>{children}</em>,
          // Handle line breaks (remark-breaks will create these automatically)
          br: () => <br />,
        }}
      >
        {contentStr}
      </ReactMarkdown>
    )
  }

  // Text and tables in the order the agent wrote them. Tables are drawn by the data agent's own
  // table (TableItem), so they look and export the same as they do there.
  renderItems = (items) => {
    const { markdownClassName, dataFormatting } = this.props

    return items.map((item, index) => {
      const key = item.id ?? index
      if (item.type === 'table') {
        return (
          <div key={key} className='summary-content-table' data-test='summary-content-table'>
            <TableItem data={item.data} dataFormatting={dataFormatting} maxHeight={320} isRevealed />
          </div>
        )
      }
      return (
        <div key={key} className={`summary-content-markdown ${markdownClassName}`}>
          {this.renderMarkdown(item.data?.text)}
        </div>
      )
    })
  }

  render = () => {
    const {
      content,
      items,
      focusPromptUsed,
      className,
      titleClassName,
      focusPromptClassName,
      markdownClassName,
      showTitle,
    } = this.props

    return (
      <div className={`summary-content ${className}`}>
        {showTitle && (
          <div className={`summary-content-title ${titleClassName}`}>
            <Icon type='magic-wand' />
            <strong>Analysis:</strong>
          </div>
        )}
        {focusPromptUsed && (
          <div className={`summary-content-focus-prompt ${focusPromptClassName}`}>
            Analysis objective: {focusPromptUsed}
          </div>
        )}
        {items?.length ? (
          this.renderItems(items)
        ) : (
          <div className={`summary-content-markdown ${markdownClassName}`}>{this.renderMarkdown(content)}</div>
        )}
      </div>
    )
  }
}
