// Where the transfers panel goes. It opens inside the chart's plot area, at the top right, clear of the control
// buttons, and can be dragged anywhere by its header. Its place is kept as an offset from the plot area's top
// left, so it moves with the chart when the page scrolls, and it's always kept within the browser window so it
// can never be lost off screen.

// Space between the panel and the plot area's edge
export const PANEL_INSET = 10
// Room on the right for the control buttons (30px wide, 37px in from the right edge)
const BUTTON_CLEARANCE = 47

// Its offset from the plot area's top left when it hasn't been moved
export const getDefaultPanelOffset = (chartWidth, panelWidth) => ({
  x: Math.max(PANEL_INSET, chartWidth - panelWidth - BUTTON_CLEARANCE),
  y: PANEL_INSET,
})

// A place on screen moved so the whole panel is within the window (its top left wins when it's bigger)
export const clampToWindow = ({ left, top }, { width, height }, windowSize) => ({
  left: Math.max(0, Math.min(left, windowSize.width - width)),
  top: Math.max(0, Math.min(top, windowSize.height - height)),
})

// Its place on screen, for the plot area's place on screen (`anchorRect`), the panel's size and its offset
export const getPanelPosition = ({ anchorRect, panelSize, offset, windowSize }) =>
  clampToWindow({ left: anchorRect.left + offset.x, top: anchorRect.top + offset.y }, panelSize, windowSize)

export const getWindowSize = () => ({ width: window.innerWidth, height: window.innerHeight })
