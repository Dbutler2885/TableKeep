// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { keepInside, keptLeft, useKeptInside } from './keptInside'

afterEach(cleanup)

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

  /** A label `own` pixels wide over a bar `width` pixels wide. */
  const sized = (width: number, own: number) => {
    const box = document.createElement('div')
    const node = document.createElement('span')
    Object.defineProperty(box, 'clientWidth', { value: width, configurable: true })
    Object.defineProperty(node, 'offsetWidth', { value: own })
    return { box, node }
  }

  it('places the label now, again on every resize, and stops watching when asked', () => {
    const { box, node } = sized(1000, 230)
    const watched: Element[] = []
    let resize = () => undefined as void
    const disconnect = vi.fn()
    class Watch { constructor(callback: () => void) { resize = callback } observe(target: Element) { watched.push(target) } disconnect() { disconnect() } }
    const stop = keepInside(node, box, 5, Watch)
    expect(node.style.left).toBe('0px')
    expect(node.style.transform).toBe('none')
    expect(watched).toEqual([box, node])
    Object.defineProperty(box, 'clientWidth', { value: 300 })
    resize()
    expect(node.style.left).toBe('0px')
    stop()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('places the label once where resizes cannot be watched', () => {
    const { box, node } = sized(1000, 200)
    keepInside(node, box, 50, undefined)()
    expect(node.style.left).toBe('400px')
  })

  function Label({ at }: { at: number }) {
    const kept = useKeptInside<HTMLSpanElement>(at)
    return <span ref={kept} data-testid="label" style={{ left: `${at}%` }}>DEF 1</span>
  }

  it('leaves the label centred on its point until it sits in a laid-out bar', () => {
    const { getByTestId } = render(<Label at={5} />)
    expect(getByTestId('label').style.left).toBe('5%')
  })

  it('keeps the label inside the bar it sits over once laid out', () => {
    const bar = document.createElement('div')
    Object.defineProperty(bar, 'clientWidth', { value: 1000 })
    const parent = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(bar)
    const own = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(230)
    const { getByTestId } = render(<Label at={5} />)
    expect(getByTestId('label').style.left).toBe('0px')
    parent.mockRestore()
    own.mockRestore()
  })
})
