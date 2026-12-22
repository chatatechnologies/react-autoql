import { BAR_GRADIENT_OPACITY_STOPS, getGradientOpacityStops } from './chartPropHelpers'
import { PIE_SLICE_OPACITY } from './ChataPieChart/ChataPieChart'

describe('chart fill opacity', () => {
  test('bar, column, histogram, rose and treemap gradients run from 60% to 80%', () => {
    expect(BAR_GRADIENT_OPACITY_STOPS).toEqual([0.6, 0.7, 0.8])
    expect(getGradientOpacityStops('horizontal')).toEqual([0.6, 0.7, 0.8])
    expect(getGradientOpacityStops('vertical')).toEqual([0.8, 0.7, 0.6])
  })

  test('pie slices rest at 92% opacity (hover still goes to 100%)', () => {
    expect(PIE_SLICE_OPACITY).toBe(0.92)
  })
})
