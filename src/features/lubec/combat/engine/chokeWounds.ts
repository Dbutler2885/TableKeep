import type { LubecWoundRolledCheck } from '../../../ruleSets/lubec/woundCards'
import type { LubecWoundTableRow } from '../../../ruleSets/lubec/woundTables/types'
import { LUBEC_CHOKE_PART, LUBEC_CHOKE_TABLE } from '../../../ruleSets/lubec/woundTables/choke'
import type { CombatCheckRoll } from './types'
import { lubecLanded, type LubecLanded } from './woundLanding'

// What GC3's wound and GC4's failed Save share: a choke row always lands, and its source names the Choke table at
// the neck, with the row's own words and whatever was rolled.

/** A choke row's landing, which always carries a wound. */
export function landedChoke(row: LubecWoundTableRow, checks: readonly CombatCheckRoll[]): Extract<LubecLanded, { wound: true }> {
  const landed = lubecLanded(row, null, checks)
  if (!landed.wound) throw new Error('A choke always lands.')
  return landed
}

type Rolled = { dice: Record<string, number[]>; checks: LubecWoundRolledCheck[]; trauma: number; stress: number; minimumStress: number }

/** The wound source a choke row records, with what this landing rolled and charged. */
export function chokeSource(row: LubecWoundTableRow, rolled: Rolled) {
  return {
    table: LUBEC_CHOKE_TABLE.key, tableName: LUBEC_CHOKE_TABLE.name, location: LUBEC_CHOKE_PART, part: LUBEC_CHOKE_PART, impact: row.impact,
    severity: row.severity, row: row.name, prose: row.text, branch: null, contentVersion: row.contentVersion ?? '', ...rolled,
  }
}

/** The first card as the wound's own effect, beside every card it carries. */
export const withCards = <T>(cards: T[]): { effect?: T; effects: T[] } => (cards.length ? { effect: cards[0], effects: cards } : { effects: cards })
