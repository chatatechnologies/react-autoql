import { isInsideNetworkMenu } from './networkMenus'

// A chart, as the network graph draws it: a group with the graph's svg and the menu buttons beside it
const html = (markup) => {
  const root = document.createElement('div')
  root.innerHTML = markup
  document.body.appendChild(root)
  return root
}
afterEach(() => {
  document.body.innerHTML = ''
})

const chartMarkup = (id) => `
  <svg><g id="${id}">
    <svg class="react-autoql-network-viz"><circle class="node" /></svg>
    <g class="node-filter-button"><g class="filter-button"><rect class="filter-button-rect" /></g></g>
    <g class="source-button-group"><g class="source-button"><rect class="source-button-rect" /></g></g>
    <g class="target-button-group"><rect class="target-button-rect" /></g>
    <g class="amount-button-group"><rect class="amount-button-rect" /></g>
    <g class="recenter-button"><rect class="recenter-button-rect" /></g>
  </g></svg>
`

describe('I4 one check for whether a click is in a network menu', () => {
  test('I4 a click in any popover counts as inside: the menus, a Select, or any other popover opened from them', () => {
    html(chartMarkup('chart'))
    const chart = document.getElementById('chart')
    html(`
      <div class="react-tiny-popover-container"><div class="popover-container-content">
        <div class="filter-dropdown-popover-content"><span id="menu-item">Sender</span></div>
      </div></div>
      <div class="react-tiny-popover-container react-autoql-select-popover-container"><li id="option">None</li></div>
      <div class="react-autoql-select-popover-container"><li id="bare-option">None</li></div>
      <div class="react-tiny-popover-container some-date-picker"><button id="day">1</button></div>
    `)
    ;['menu-item', 'option', 'bare-option', 'day'].forEach((id) =>
      expect(isInsideNetworkMenu(document.getElementById(id), chart)).toBe(true),
    )
  })

  test("I4 the chart's menu buttons count as inside, its graph, other buttons and the page don't", () => {
    html(chartMarkup('chart'))
    const chart = document.getElementById('chart')
    ;['filter-button-rect', 'source-button-rect', 'target-button-rect', 'amount-button-rect'].forEach((name) =>
      expect(isInsideNetworkMenu(chart.querySelector(`.${name}`), chart)).toBe(true),
    )
    expect(isInsideNetworkMenu(chart.querySelector('circle.node'), chart)).toBe(false)
    expect(isInsideNetworkMenu(chart.querySelector('.recenter-button-rect'), chart)).toBe(false)
    expect(isInsideNetworkMenu(document.body, chart)).toBe(false)
    expect(isInsideNetworkMenu(null, chart)).toBe(false)
  })

  test("I4 another chart's buttons don't count, nor does a popover the whole chart is in", () => {
    html(chartMarkup('chart'))
    html(chartMarkup('other'))
    const chart = document.getElementById('chart')
    const other = document.getElementById('other')
    expect(isInsideNetworkMenu(other.querySelector('.filter-button-rect'), chart)).toBe(false)

    // eg. a dashboard that shows the chart in a popover
    const host = html('<div class="react-tiny-popover-container" id="host"></div>').firstElementChild
    host.innerHTML = chartMarkup('hosted')
    const hosted = document.getElementById('hosted')
    expect(isInsideNetworkMenu(hosted.querySelector('circle.node'), hosted)).toBe(false)
    expect(isInsideNetworkMenu(hosted.querySelector('.filter-button-rect'), hosted)).toBe(true)
  })
})
