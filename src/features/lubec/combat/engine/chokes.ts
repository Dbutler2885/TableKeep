import { landWoundLifetime } from '../../../ruleSets/lubec/woundLifetime'
import { LUBEC_CHOKE_GC3, LUBEC_CHOKE_PART, LUBEC_CHOKE_TABLE } from '../../../ruleSets/lubec/woundTables/choke'
import type { CombatWound } from '../woundTypes'
import { withWoundSchedule } from './attackTableRow'
import type { CombatLog } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { withChokesEscalated } from './chokeSaves'
import { withLostStages } from './stages'
import type { CombatPair, CombatState } from './types'
import { lubecLanded, lubecRollAmounts } from './woundLanding'

// A Ground choke falling due (the spec's choke countdown, GC3): at the end of the round its d4 named, while the same
// choke is still on, Bottom takes the Choke wound once. The pair stays; an unconscious Bottom is still held (R5.3).

const nameIn = (state: CombatState, key: string) => state.combatants.find((entry) => entry.key === key)?.name ?? 'Someone'

/** The chokes that land at the end of this round: on, due now, and not landed before. */
const dueNow = (state: CombatState): CombatPair[] =>
  (state.pairs ?? []).filter((pair) => pair.choke && pair.choke.due === state.round && pair.choke.landed === undefined)

/** GC3 as a final wound on Bottom's sheet, with its unconscious dice and Minimum Stress rolled once. */
function chokeWound(state: CombatState, pair: CombatPair, index: number, entropy: CombatEntropy) {
  const bottom = state.combatants.find((entry) => entry.key === pair.heldKey)!
  const row = LUBEC_CHOKE_GC3
  const landed = lubecLanded(row, null, [])
  if (!landed.wound) throw new Error('A choke always lands.')
  const { rolled, dice } = lubecRollAmounts(landed.outcome, entropy)
  const minimumStress = rolled.minimumStress ?? 0
  const source = {
    table: LUBEC_CHOKE_TABLE.key, tableName: LUBEC_CHOKE_TABLE.name, location: LUBEC_CHOKE_PART, part: LUBEC_CHOKE_PART, impact: row.impact,
    severity: row.severity, row: row.name, prose: row.text, branch: null, contentVersion: row.contentVersion ?? '',
    dice, checks: [], trauma: landed.trauma, stress: 0, minimumStress,
  }
  const cause = `Choke, held by ${nameIn(state, pair.holderKey)} from round ${pair.choke!.started}: ${row.severity} ${row.name}`
  const lifetime = landWoundLifetime({ outcome: landed.outcome, context: { source, cause, rolled }, at: { round: state.round, actionTaken: true } })
  const wound: CombatWound = {
    id: entropy.id('choke-wound', index), target: { kind: bottom.kind, sheetId: bottom.sheetId }, originatingRound: state.round, effectiveRound: state.round,
    traumaDelta: landed.trauma, stressDelta: 0, ...(minimumStress ? { minimumStressDelta: minimumStress } : {}),
    ...(lifetime.cards.length ? { effect: lifetime.cards[0] } : {}), effects: lifetime.cards,
  }
  return { wound, landing: lifetime.public! }
}

/**
 * Every choke due at this round's end lands GC3 once, recorded on its pair so it never lands again; a choke whose GC3
 * landed last round and is still on triggers GC4 once first.
 */
export function withChokesDue(state: CombatState, entropy: CombatEntropy): { state: CombatState; logs: CombatLog[] } {
  const escalated = withChokesEscalated(state, entropy)
  const due = dueNow(escalated.state)
  if (!due.length) return escalated
  let next = escalated.state
  const logs: CombatLog[] = [...escalated.logs]
  due.forEach((pair, index) => {
    const { wound, landing } = chokeWound(next, pair, index, entropy)
    const staged = landing.losses.reduce<CombatState>((current, loss) => withLostStages(current, pair.heldKey, loss.rounds, loss.reason, LUBEC_CHOKE_GC3.name), next)
    const out = landing.unconscious ? staged.combatants.map((entry) => (entry.key === pair.heldKey ? { ...entry, unconscious: true } : entry)) : staged.combatants
    const pairs = (staged.pairs ?? []).map((entry) => (entry.id === pair.id ? { ...entry, choke: { ...entry.choke!, landed: state.round } } : entry))
    next = { ...staged, combatants: out, pairs, woundOutbox: [...staged.woundOutbox, wound], ...withWoundSchedule(staged, wound, landing) }
    logs.push({ event: `${nameIn(state, pair.heldKey)} is choked out by ${nameIn(state, pair.holderKey)}: ${LUBEC_CHOKE_GC3.severity} ${LUBEC_CHOKE_GC3.name}, +${wound.traumaDelta} Trauma.`, actor: pair.holderKey })
  })
  return { state: next, logs }
}
