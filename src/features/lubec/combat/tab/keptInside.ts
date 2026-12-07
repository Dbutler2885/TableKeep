import { useLayoutEffect, useRef } from 'react'

/** The left edge, in pixels, that centres an element of `own` width on `at` percent of `width`, kept wholly inside it. */
export function keptLeft(width: number, own: number, at: number): number {
  return Math.min(Math.max((width * at) / 100 - own / 2, 0), Math.max(width - own, 0))
}

/**
 * Keeps an absolutely placed label or button centred on `at` percent of the bar it sits over, but never past either
 * end of it, however wide its words are against the bar: a fixed percentage clamp cannot, because a label is a share of
 * a wide bar and most of a phone's. Before layout, and where nothing is measured, it stays centred on `at`.
 */
export function useKeptInside<T extends HTMLElement>(at: number) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const node = ref.current
    const box = node?.offsetParent
    if (!node || !(box instanceof HTMLElement)) return
    const place = () => {
      node.style.left = `${keptLeft(box.clientWidth, node.offsetWidth, at)}px`
      node.style.transform = 'none'
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(box)
    observer.observe(node)
    return () => observer.disconnect()
  }, [at])
  return ref
}
