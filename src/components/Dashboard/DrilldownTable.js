import React from 'react'
import PropTypes from 'prop-types'
import { authenticationDefault, autoQLConfigDefault, dataFormattingDefault, getAutoQLConfig } from 'autoql-fe-utils'

import { QueryOutput } from '../QueryOutput'
import { VizToolbar } from '../VizToolbar'
import { OptionsToolbar } from '../OptionsToolbar'
import { isCombinedResponse } from '../../js/responseUtils'

import { authenticationType, autoQLConfigType, dataFormattingType, valueActionCallbacksType } from '../../props/types'

export default class DrilldownTable extends React.Component {
  static propTypes = {
    authentication: authenticationType,
    autoQLConfig: autoQLConfigType,
    dataFormatting: dataFormattingType,
    tooltipID: PropTypes.string,
    chartTooltipID: PropTypes.string,
    reportProblemCallback: PropTypes.func,
    enableMagicWand: PropTypes.bool,
    showMagicWandQuoteButton: PropTypes.bool,
    enableBillingGate: PropTypes.bool,
    onQuotaExceeded: PropTypes.func,
    valueActionCallbacks: valueActionCallbacksType,
    // The drilldown's answer: one source's as it came, or several stacked in the browser (combineTile.js)
    queryResponse: PropTypes.object,
    showQueryInterpretation: PropTypes.bool,
  }

  static defaultProps = {
    authentication: authenticationDefault,
    autoQLConfig: autoQLConfigDefault,
    dataFormatting: dataFormattingDefault,
    tooltipID: null,
    chartTooltipID: null,
    reportProblemCallback: () => {},
    enableMagicWand: false,
    showMagicWandQuoteButton: false,
    enableBillingGate: false,
    onQuotaExceeded: undefined,
    valueActionCallbacks: undefined,
  }

  onUpdateFilterResponse = (localRTFilterResponse) => {
    this.setState({ localRTFilterResponse })
  }

  componentDidMount = () => {
    this.setState({
      isMounted: true,
    })
  }

  // What a drilldown made in the browser from several sources' answers leaves out (combineTile.js
  // stackDrilldownAnswers): a source that failed, or one that returned only part of its rows
  renderCombinedNotes = () => {
    const notes = this.props.queryResponse?.data?.data?.combined?.notes
    if (!notes?.length) {
      return null
    }
    return (
      <div className='dashboard-tile-combine-notes dashboard-drilldown-combine-notes' role='status'>
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
    )
  }

  render = () => {
    // An answer made in the browser has no query on the server to say how its filters read
    const isCombined = isCombinedResponse(this.props.queryResponse)
    return (
      <div className='react-autoql-dashboard-drilldown-table'>
        <div className='dashboard-drilldown-table-and-toolbars-container'>
          {this.renderCombinedNotes()}
          <QueryOutput
            ref={(r) => (this.responseRef = r)}
            vizToolbarRef={this.vizToolbarRef}
            optionsToolbarRef={this.optionsToolbarRef}
            initialDisplayType='table'
            isResizing={this.props.isResizing}
            authentication={this.props.authentication}
            autoQLConfig={{
              ...getAutoQLConfig(this.props.autoQLConfig),
              enableDrilldowns: false,
            }}
            originalQueryID={this.props.queryResponse?.data?.data?.query_id}
            dataFormatting={this.props.dataFormatting}
            valueActionCallbacks={this.props.valueActionCallbacks}
            queryResponse={this.props.queryResponse}
            drilldownFilters={this.props.drilldownFilters}
            renderTooltips={false}
            reportProblemCallback={this.props.reportProblemCallback}
            showQueryInterpretation={this.props.showQueryInterpretation && !isCombined}
            reverseTranslationPlacement='top'
            tooltipID={this.props.tooltipID}
            chartTooltipID={this.props.chartTooltipID}
            allowDisplayTypeChange={true}
            height='100%'
            width='100%'
            onUpdateFilterResponse={this.onUpdateFilterResponse}
            enableCustomColumns={this.props.enableCustomColumns}
          />
          <div className='drilldown-modal-toolbars'>
            <div className='drilldown-modal-viz-toolbar'>
              <VizToolbar
                ref={(r) => (this.vizToolbarRef = r)}
                autoQLConfig={this.props.autoQLConfig}
                responseRef={this.responseRef}
                tooltipID={this.props.tooltipID}
              />
            </div>
            <div className='drilldown-modal-options-toolbar'>
              <OptionsToolbar
                ref={(r) => (this.optionsToolbarRef = r)}
                responseRef={this.responseRef}
                authentication={this.props.authentication}
                autoQLConfig={{ ...getAutoQLConfig(this.props.autoQLConfig), enableNotifications: false }}
                tooltipID={this.props.tooltipID}
                onErrorCallback={this.props.onErrorCallback}
                onSuccessAlert={this.props.onSuccessCallback}
                popoverPositions={['top', 'left', 'right', 'bottom']}
                onCSVDownloadStart={this.props.onCSVDownloadStart}
                onCSVDownloadProgress={this.props.onCSVDownloadProgress}
                onCSVDownloadFinish={this.props.onCSVDownloadFinish}
                onPNGDownloadFinish={this.props.onPNGDownloadFinish}
                popoverAlign='end'
                enableMagicWand={this.props.enableMagicWand}
                showMagicWandQuoteButton={this.props.showMagicWandQuoteButton}
                enableBillingGate={this.props.enableBillingGate}
                onQuotaExceeded={this.props.onQuotaExceeded}
              />
            </div>
          </div>
        </div>
      </div>
    )
  }
}
