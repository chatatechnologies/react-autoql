import React from 'react'
import { mount } from 'enzyme'
import { Tooltip as ReactTooltip } from 'react-tooltip'
import fs from 'fs'
import path from 'path'
import { Tooltip, ChartTooltip } from './Tooltip'

// A stacking context that would trap an inline-rendered tooltip beneath body-level portals
const Host = ({ children }) => <div style={{ position: 'relative', zIndex: 1 }}>{children}</div>

// react-tooltip renders no DOM at all until it has something to show
const openTooltipProps = { isOpen: true, content: 'hello' }

describe('Tooltip portalling', () => {
  it('renders into document.body rather than inside its parent stacking context', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const wrapper = mount(
      <Host>
        <Tooltip tooltipId='portal-test-id' {...openTooltipProps} />
      </Host>,
      { attachTo: container },
    )

    expect(container.querySelector('#portal-test-id')).toBeNull()
    expect(document.body.querySelector('#portal-test-id')?.parentElement).toBe(document.body)

    wrapper.detach()
    document.body.removeChild(container)
  })

  it('portals to document.body specifically', () => {
    const wrapper = mount(<Tooltip tooltipId='container-test-id' {...openTooltipProps} />)

    const portal = wrapper.find('Portal')
    expect(portal).toHaveLength(1)
    expect(portal.at(0).prop('containerInfo')).toBe(document.body)

    wrapper.unmount()
  })

  it('cleans the portalled node out of the body on unmount', () => {
    const wrapper = mount(<Tooltip tooltipId='unmount-test-id' {...openTooltipProps} />)
    expect(document.body.querySelector('#unmount-test-id')).not.toBeNull()

    wrapper.unmount()
    expect(document.body.querySelector('#unmount-test-id')).toBeNull()
  })

  it('keeps the generated fallback id stable across re-renders so anchors are not lost', () => {
    const wrapper = mount(<Tooltip />)
    const initialId = wrapper.find(ReactTooltip).prop('id')

    expect(initialId).toMatch(/^react-autoql-tooltip-default-id-/)

    wrapper.setProps({ className: 'changed' })
    wrapper.update()

    expect(wrapper.find(ReactTooltip).prop('id')).toBe(initialId)

    wrapper.unmount()
  })

  it('uses the caller-provided tooltipId when given', () => {
    const wrapper = mount(<Tooltip tooltipId='explicit-id' />)
    expect(wrapper.find(ReactTooltip).prop('id')).toBe('explicit-id')
    wrapper.unmount()
  })

  it('forwards extra props through to react-tooltip', () => {
    const wrapper = mount(<Tooltip tooltipId='strategy-id' positionStrategy='fixed' />)
    expect(wrapper.find(ReactTooltip).prop('positionStrategy')).toBe('fixed')
    wrapper.unmount()
  })
})

// Hovering any tooltip and then resizing the window froze the page for good: without `resize`,
// react-tooltip tracks the last anchor with autoUpdate, which looped on every render.
describe('Tooltip global close events', () => {
  it('closes on window resize as well as scroll', () => {
    const wrapper = mount(<Tooltip tooltipId='close-events-test-id' {...openTooltipProps} />)
    expect(wrapper.find(ReactTooltip).prop('globalCloseEvents')).toEqual({ scroll: true, resize: true })
    wrapper.unmount()
  })

  it('passes the same object on every render', () => {
    // Closed: an open tooltip needs ResizeObserver to update, which jsdom lacks
    const wrapper = mount(<Tooltip tooltipId='close-events-identity-id' />)
    const first = wrapper.find(ReactTooltip).prop('globalCloseEvents')
    wrapper.setProps({ className: 'changed' })
    expect(wrapper.find(ReactTooltip).prop('globalCloseEvents')).toBe(first)
    wrapper.unmount()
  })
})

// A `render` prop makes react-tooltip wrap the content and watch it with a ResizeObserver that it
// recreates on every render. In legacy-mode React that happens mid-resize and the browser reports
// "ResizeObserver loop completed with undelivered notifications" (eg. resizing Data Messenger).
describe('Tooltip content observer', () => {
  it('does not pass a render prop for plain tooltips', () => {
    const wrapper = mount(<Tooltip tooltipId='plain-content-test-id' {...openTooltipProps} />)
    expect(wrapper.find(ReactTooltip).prop('render')).toBeUndefined()
    expect(document.body.querySelector('.react-tooltip-content-wrapper')).toBeNull()
    wrapper.unmount()
  })

  it('still passes a render prop through when one is given', () => {
    const render = () => <span>custom</span>
    const wrapper = mount(<Tooltip tooltipId='custom-render-test-id' render={render} />)
    expect(wrapper.find(ReactTooltip).prop('render')).toBe(render)
    wrapper.unmount()
  })
})

// Chart tooltip HTML is one <div> per line with newlines between the tags. Under the plain tooltip's
// `white-space: pre-line` each of those newlines renders as a blank line, which is why chart tooltips
// need the chart class (Tooltip.scss). ChartTooltip always carries it.
describe('ChartTooltip', () => {
  it('carries the chart tooltip class and shows without delay', () => {
    const wrapper = mount(<ChartTooltip tooltipId='chart-test-id' className='extra' />)
    const tooltip = wrapper.find(ReactTooltip)
    expect(tooltip.prop('className').split(' ')).toEqual(
      expect.arrayContaining(['react-autoql-tooltip', 'react-autoql-chart-tooltip', 'extra']),
    )
    expect(tooltip.prop('delayShow')).toBe(0)
    wrapper.unmount()
  })

  it('is what every chart tooltip in the library renders with', () => {
    const srcDir = path.join(__dirname, '..', '..')
    const offenders = []
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) return walk(file)
        if (!/\.jsx?$/.test(entry.name) || /\.test\.jsx?$/.test(entry.name)) return
        const source = fs.readFileSync(file, 'utf8')
        // A plain <Tooltip> given a chart tooltip id
        const matches = source.match(/<Tooltip\b[^>]*tooltipId=\{[^}]*chart[^}]*\}/gi) || []
        matches.forEach((m) => offenders.push(`${path.relative(srcDir, file)}: ${m}`))
      })
    walk(srcDir)
    expect(offenders).toEqual([])
  })
})
