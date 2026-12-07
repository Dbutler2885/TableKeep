import { describe, expect, it } from 'vitest'
import { keptLeft } from './keptInside'

describe('a bar label kept inside its bar', () => {
  it('centres on its point while it fits, and stops at either end when it would not', () => {
    expect(keptLeft(1000, 200, 50)).toBe(400)
    // Declare Full Defense at Handle 10 on a wide bar: centred at 5% it would start 65px before the bar.
    expect(keptLeft(1000, 230, 5)).toBe(0)
    expect(keptLeft(1000, 230, 97)).toBe(770)
  })

  it('starts at the bar\'s start when the label is wider than the whole bar', () => {
    expect(keptLeft(200, 230, 50)).toBe(0)
  })
})
