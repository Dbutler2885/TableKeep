import type { CombatHand, CombatPair, CombatPairKind } from './types'

// The reviewed Clinch Table (spec "Clinch Table"). A row is read from the
// current Hold Level; at 3-4 the Holder picks Arm tied up (C2a, pinning one of
// Held's arms) or Headlock (C2b). A row's stable id is the mechanical contract;
// its label is the table's working wording.

export type CombatHoldRow = {
  id: string
  kind: CombatPairKind
  label: string
  /** The band of Hold Levels it is read from; null top for open-ended. */
  min: number
  max: number | null
  /** The holder's hands the hold occupies. */
  holderHands: 1 | 2
  /** How many of the held fighter's arms it pins; for 1 the holder chooses which. */
  pins: 0 | 1 | 2
  /** Whether the holder may Attack with a free hand while holding. */
  holderAttacks: boolean
  /** What else the row does, for the table. */
  effect: string
}

export const CLINCH_ROWS: readonly CombatHoldRow[] = [
  { id: 'C1', kind: 'clinch', label: 'Collar grab', min: 1, max: 2, holderHands: 1, pins: 0, holderAttacks: true, effect: 'Ordinary role rules.' },
  { id: 'C2a', kind: 'clinch', label: 'Arm tied up', min: 3, max: 4, holderHands: 1, pins: 1, holderAttacks: true, effect: 'Human Shield. Gear in the pinned hand stays held and unusable.' },
  { id: 'C2b', kind: 'clinch', label: 'Headlock', min: 3, max: 4, holderHands: 1, pins: 0, holderAttacks: true, effect: 'Human Shield.' },
  { id: 'C3', kind: 'clinch', label: 'Bear hug', min: 5, max: 6, holderHands: 2, pins: 2, holderAttacks: false, effect: 'Human Shield and Takedown Handle at Advantage.' },
  { id: 'C4', kind: 'clinch', label: 'Crushing lock', min: 7, max: null, holderHands: 2, pins: 2, holderAttacks: false, effect: "Human Shield and Takedown Handle at Advantage. Held's Break Free Strength at Disadvantage." },
]

const ALL_ROWS = CLINCH_ROWS

export function holdRow(id: string): CombatHoldRow {
  const row = ALL_ROWS.find((entry) => entry.id === id)
  if (!row) throw new Error(`No hold row ${id}.`)
  return row
}

const inBand = (row: CombatHoldRow, level: number) => level >= row.min && (row.max === null || level <= row.max)

/** The rows a level is read from: one, or the two C2 variants at 3-4. */
export const rowsAt = (kind: CombatPairKind, level: number): CombatHoldRow[] =>
  ALL_ROWS.filter((row) => row.kind === kind && inBand(row, level))

/** A row's band, as one number per tier (1 for C1, 2 for both C2 variants...), so variants compare equal. */
export const tierOf = (row: CombatHoldRow): number => row.min

/** The Hold Level a chosen row records when it is weaker than the level rolled: the top of its band, never above what was rolled. */
export const levelFor = (row: CombatHoldRow, rolled: number): number => (row.max === null ? rolled : Math.min(rolled, row.max))

/** "Clinch 4 · Arm tied up (left arm pinned)". */
export function holdWords(pair: Pick<CombatPair, 'kind' | 'level' | 'row' | 'pinned'>): string {
  const row = holdRow(pair.row)
  const pinned = row.pins === 1 && pair.pinned[0] ? ` (${pair.pinned[0]} arm pinned)` : ''
  return `${pair.kind === 'clinch' ? 'Clinch' : 'Ground'} ${pair.level} · ${row.label}${pinned}`
}

export const OTHER_HAND: Readonly<Record<CombatHand, CombatHand>> = { left: 'right', right: 'left' }
export const HANDS: readonly CombatHand[] = ['left', 'right']
