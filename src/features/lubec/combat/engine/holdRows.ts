import type { CombatHand, CombatPair, CombatPairKind } from './types'

// The reviewed Clinch Table and Ground Control Table (spec "Clinch Table",
// "Ground Control Table"). A row is read from the current Hold Level; at Clinch
// 3-4 the Holder picks Arm tied up (C2a, pinning one of Held's arms) or Headlock
// (C2b), and at Ground 7+ Top picks the free-hand mode (G5) or the choke (G5c).
// A row's stable id is the mechanical contract; its label is the table's
// working wording.

export type CombatHoldRow = {
  id: string
  kind: CombatPairKind
  label: string
  /** The band of Hold Levels it is read from; null top for open-ended. */
  min: number
  max: number | null
  /** The holder's hands the hold occupies: Mounted (G2) takes none. */
  holderHands: 0 | 1 | 2
  /** How many of the held fighter's arms it pins; for 1 the holder chooses which. */
  pins: 0 | 1 | 2
  /** Whether the holder may Attack with a free hand while holding. */
  holderAttacks: boolean
  /** What else the row does, for the table. */
  effect: string
  /** The row chokes Bottom: G4, and G5 in its choke mode. */
  choke?: true
}

export const CLINCH_ROWS: readonly CombatHoldRow[] = [
  { id: 'C1', kind: 'clinch', label: 'Collar grab', min: 1, max: 2, holderHands: 1, pins: 0, holderAttacks: true, effect: 'Ordinary role rules.' },
  { id: 'C2a', kind: 'clinch', label: 'Arm tied up', min: 3, max: 4, holderHands: 1, pins: 1, holderAttacks: true, effect: 'Human Shield. Gear in the pinned hand stays held and unusable.' },
  { id: 'C2b', kind: 'clinch', label: 'Headlock', min: 3, max: 4, holderHands: 1, pins: 0, holderAttacks: true, effect: 'Human Shield.' },
  { id: 'C3', kind: 'clinch', label: 'Bear hug', min: 5, max: 6, holderHands: 2, pins: 2, holderAttacks: false, effect: 'Human Shield and Takedown Handle at Advantage.' },
  { id: 'C4', kind: 'clinch', label: 'Crushing lock', min: 7, max: null, holderHands: 2, pins: 2, holderAttacks: false, effect: "Human Shield and Takedown Handle at Advantage. Held's Break Free Strength at Disadvantage." },
]

export const GROUND_ROWS: readonly CombatHoldRow[] = [
  { id: 'G1', kind: 'ground', label: 'Scramble on top', min: 1, max: 2, holderHands: 1, pins: 0, holderAttacks: true, effect: 'Top can Attack at Advantage.' },
  { id: 'G2', kind: 'ground', label: 'Mounted', min: 3, max: 4, holderHands: 0, pins: 1, holderAttacks: true, effect: 'Top can Attack at Advantage. One of Bottom\'s arms is trapped under a knee.' },
  { id: 'G3', kind: 'ground', label: 'Full pin', min: 5, max: 5, holderHands: 2, pins: 2, holderAttacks: false, effect: 'No choke.' },
  { id: 'G4', kind: 'ground', label: 'Chokehold', min: 6, max: 6, holderHands: 2, pins: 0, holderAttacks: false, effect: 'Choke is active.', choke: true },
  { id: 'G5', kind: 'ground', label: 'Total lockdown', min: 7, max: null, holderHands: 1, pins: 2, holderAttacks: true, effect: 'Top can Attack at Advantage with the free hand, or choose to choke instead.' },
  { id: 'G5c', kind: 'ground', label: 'Total lockdown, choking', min: 7, max: null, holderHands: 2, pins: 2, holderAttacks: false, effect: 'Choke is active. Both of Top\'s hands are on it.', choke: true },
]

const ALL_ROWS = [...CLINCH_ROWS, ...GROUND_ROWS]

/** The rows of one kind of hold, weakest first. */
export const rowsOf = (kind: CombatPairKind): readonly CombatHoldRow[] => (kind === 'clinch' ? CLINCH_ROWS : GROUND_ROWS)

export function holdRow(id: string): CombatHoldRow {
  const row = ALL_ROWS.find((entry) => entry.id === id)
  if (!row) throw new Error(`No hold row ${id}.`)
  return row
}

const inBand = (row: CombatHoldRow, level: number) => level >= row.min && (row.max === null || level <= row.max)

/** The rows a level is read from: one, or the two C2 variants at 3-4. */
export const rowsAt = (kind: CombatPairKind, level: number): CombatHoldRow[] =>
  ALL_ROWS.filter((row) => row.kind === kind && inBand(row, level))

/** A row's band, as one number per tier (C2a and C2b, G5 and G5c share theirs), so variants compare equal. */
export const tierOf = (row: CombatHoldRow): number => row.min

/** The Hold Level a chosen row records when it is weaker than the level rolled: the top of its band, never above what was rolled. */
export const levelFor = (row: CombatHoldRow, rolled: number): number => (row.max === null ? rolled : Math.min(rolled, row.max))

/** "Clinch 4 · Arm tied up (left arm pinned)". */
export function holdWords(pair: Pick<CombatPair, 'kind' | 'level' | 'row' | 'pinned'>): string {
  const row = holdRow(pair.row)
  const pinned = row.pins === 1 && pair.pinned[0] ? ` (${pair.pinned[0]} arm ${pair.kind === 'ground' ? 'trapped' : 'pinned'})` : ''
  return `${pair.kind === 'clinch' ? 'Clinch' : 'Ground'} ${pair.level} · ${row.label}${pinned}`
}

const HANDS_WORDS = ['No hands', 'One hand', 'Both hands'] as const

/** What a row's pins do, by how many arms, in each kind's own word for it. */
const PIN_WORDS: Readonly<Record<CombatPairKind, readonly string[]>> = {
  clinch: ['', 'ties up one arm', 'pins both arms'],
  ground: ['', 'traps one arm', 'pins both arms'],
}

/** "Both hands · chokes", "No hands · traps one arm": what a row takes, in the table's terms. */
export function holdRowWords(row: CombatHoldRow): string {
  return [HANDS_WORDS[row.holderHands], row.choke ? 'chokes' : '', PIN_WORDS[row.kind][row.pins]].filter(Boolean).join(' · ')
}

/** A Hold Level as a command names it: a whole number from 1 to 99, or why not. */
export function wholeHoldLevel(raw: unknown): number {
  if (!Number.isSafeInteger(raw)) throw new Error('A Hold Level is a whole number from 1 to 99.')
  return inHoldRange(raw as number)
}

function inHoldRange(level: number): number {
  if (level < 1 || level > 99) throw new Error('A Hold Level is a whole number from 1 to 99.')
  return level
}

/** "Holding" a Clinch's Held, "on top of" a Ground hold's Bottom. */
export const holdingWords = (kind: CombatPairKind): string => (kind === 'ground' ? 'on top of' : 'holding')

export const OTHER_HAND: Readonly<Record<CombatHand, CombatHand>> = { left: 'right', right: 'left' }
export const HANDS: readonly CombatHand[] = ['left', 'right']
