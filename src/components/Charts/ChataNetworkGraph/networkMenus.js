// Any popover: the menus themselves, and anything opened from them (eg. a Select's options, which open outside the
// menu). The Select's own class too, for a Select menu without the usual container class.
const POPOVERS = '.react-tiny-popover-container, .react-autoql-select-popover-container'
// The buttons that open the menus
const MENU_BUTTONS = '.node-filter-button, .source-button-group, .target-button-group, .amount-button-group'

/**
 * Whether a click on target is in one of a network graph's menus, so it shouldn't close them: anywhere in a popover,
 * or on one of the chart's menu buttons (which open and close the menus themselves). chartRoot is the element the
 * chart draws in, with its graph and buttons, so that a popover the whole chart is shown in doesn't count, and
 * another chart's buttons don't either.
 */
export const isInsideNetworkMenu = (target, chartRoot) => {
  if (!target?.closest) {
    return false
  }
  const popover = target.closest(POPOVERS)
  if (popover && !popover.contains(chartRoot ?? null)) {
    return true
  }
  const button = target.closest(MENU_BUTTONS)
  return !!button && !!chartRoot?.contains(button)
}
