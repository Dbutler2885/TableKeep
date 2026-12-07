import { useLayoutEffect, useRef } from 'react'

/** The left edge, in pixels, that centres an element of `own` width on `at` percent of `width`, kept wholly inside it. */
export function keptLeft(width: number, own: number, at: number): number {
  return Math.min(Math.max((width * at) / 100 - own / 2, 0), Math.max(width - own, 0))
}

type Observer = new (callback: () => void) => { observe: (target: Element) => void; disconnect: () => void }

/** Places `node` over `box` now, and again whenever either resizes where that can be watched; returns the stop. */
export function keepInside(node: HTMLElement, box: HTMLElement, at: number, Watch: Observer | undefined = globalThis.ResizeObserver): () => void {
  const place = () => {
    node.style.left = `${keptLeft(box.clientWidth, node.offsetWidth, at)}px`
    node.style.transform = 'none'
  }
  place()
  if (!Watch) return () => undefined
  const watch = new Watch(place)
  watch.observe(box)
  watch.observe(node)
  return () => watch.disconnect()
}

/**
 * Keeps an absolutely placed label or button centred on `at` percent of the bar it sits over, but never past either
 * end of it, however wide its words are against the bar: a fixed percentage clamp cannot, because a label is a share of
 * a wide bar and most of a phone's. Before layout, and where nothing is measured, it stays centred on `at`.
 */
export function useKeptInside<T extends HTMLElement>(at: number) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const box = ref.current?.offsetParent
    return box instanceof HTMLElement ? keepInside(ref.current!, box, at) : undefined
  }, [at])
  return ref
}
