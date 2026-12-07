import type { LubecWoundKind } from '../../../ruleSets/lubec/gear/gearRecord'
import type { LubecArmorZone } from '../../fight/lubecNpcFightSummary'
import type { CombatPendingAction } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { lubecLandingPart, lubecPairedRegion, lubecStartRegion } from './hitLocation'
import { lubecWoundTable } from '../../../ruleSets/lubec/woundTables'
import { readDodgeballRow } from './attackRow'
import { readTableRow } from './attackTableRow'
import { settleCombatAttack } from './settlement'
import { toContest } from './maneuvers'
import { isDown } from './grounded'
import type { CombatAttack, CombatAttackOutcome, CombatFight, CombatFrozenAim, CombatImpact, CombatLanding, CombatState } from './types'

export const tens = (value: number): number => Math.floor(value / 10)
export const pad = (value: number): string => String(value).padStart(2, '0')
export const signed = (value: number): string => (value < 0 ? `−${-value}` : `+${value}`)

/**
 * The start table a hit lands on: a kick or blunt swing at a target on the ground uses its grounded table,
 * read from the target's posture as the hit location is determined, whether or not anyone holds them.
 */
export const landingTable = (frozen: CombatFrozenAim, targetDown: boolean): string =>
  (targetDown && frozen.choice.groundedStart ? frozen.choice.groundedStart : frozen.choice.start)

/** The app rolls where an unstopped hit lands: d100 on the attack's start table, then d10 for a paired part's side. */
export function rollLanding(frozen: CombatFrozenAim, entropy: CombatEntropy, targetDown = false): CombatLanding {
  const table = landingTable(frozen, targetDown)
  const startRoll = entropy.die('landing', 100)
  const region = lubecStartRegion(table, startRoll)
  const sideRoll = lubecPairedRegion(region) ? entropy.die('side', 10) : null
  return { table, startRoll, sideRoll, start: lubecLandingPart(region, sideRoll ?? 0), part: null, moved: 0 }
}

/** The step that waits on someone, and who. */
export const stepRequest = (combatantKey: string, action: CombatPendingAction['action']): CombatPendingAction[] => [{ combatantKey, action }]

/** An unstopped hit goes to its landing, with `net` quality left as reach. */
export function toLocation(state: CombatState, attack: CombatAttack, net: number, entropy: CombatEntropy): CombatState {
  // A maneuver lands nowhere: what Quality is left goes to its Strength contest (R3.2).
  if (attack.frozen!.choice.maneuver) return toContest(state, attack, net)
  const struck = state.combatants.find((entry) => entry.key === attack.aim!.targetKey)
  const targetDown = struck ? isDown(struck) : false
  const landing = rollLanding(attack.frozen!, entropy, targetDown)
  return { ...state, attack: { ...attack, step: 'location', net, landing }, pendingActions: stepRequest(attack.attackerKey, 'location') }
}

/** The Quality a hit carries into Defense: a Human Shield hit is Quality 0, whatever the missed roll was (R5.1). */
export const hitQuality = (attack: CombatAttack): number => (attack.shield ? 0 : attack.roll!.quality!)

/** The sequence ends: the object still in flight lands on the Floor, and nothing waits any more. */
export const closeAttack = (state: CombatState, attack: CombatAttack, outcome: CombatAttackOutcome): CombatState =>
  settleCombatAttack({ ...state, attack: { ...attack, step: 'done', outcome }, pendingActions: [] })

/** What the target wears on that part against that kind of wound, from its public summary. */
export const armorAtPart = (zones: readonly LubecArmorZone[], part: string, kind: LubecWoundKind): number =>
  zones.find((zone) => zone.locs.includes(part))?.armor[kind] ?? 0

/** Impact = quality left + base Impact + Strength's bonus - steps moved - armor at that part for that wound. */
export function combatImpact(attack: CombatAttack, armor: readonly LubecArmorZone[], strength: number | null): CombatImpact {
  const { choice } = attack.frozen!
  const landing = attack.landing!
  const worn = armorAtPart(armor, landing.part!, choice.armor)
  const total = attack.net! + choice.impact + (strength ?? 0) - landing.moved - worn
  return { quality: attack.net!, base: choice.impact, strength, moved: landing.moved, armor: worn, total, table: choice.wound }
}

/** How much Impact the armor took: all of its value, or only what there was to take when that was less. */
export const armorAbsorbed = (impact: CombatImpact): number => Math.min(impact.armor, Math.max(0, impact.total + impact.armor))

/** Where Impact leaves the attack: no wound at 0 or less, a table the app has reads its row, any other is the GM's to record. */
function impactOutcome(impact: CombatImpact): CombatAttackOutcome {
  if (impact.total <= 0) return 'no-wound'
  return impact.table === 'dodgeball' || lubecWoundTable(impact.table) ? 'pending-wound' : 'manual'
}

export function finishImpact(fight: CombatFight, attack: CombatAttack, strength: number | null, entropy: CombatEntropy): CombatFight {
  const target = fight.state.combatants.find((entry) => entry.key === attack.aim!.targetKey)!
  const impact = combatImpact(attack, target.armor, strength)
  const outcome = impactOutcome(impact)
  const done = { ...attack, impact, outcome }
  if (outcome !== 'pending-wound') return { ...fight, state: closeAttack(fight.state, done, outcome) }
  return impact.table === 'dodgeball' ? readDodgeballRow(fight, done, entropy) : readTableRow(fight, done, entropy)
}

export const impactWords = (impact: CombatImpact): string =>
  `Impact ${impact.total} = quality ${impact.quality} ${signed(impact.base)} base${impact.strength === null ? '' : ` ${signed(impact.strength)} Strength`} − ${impact.moved} moved − ${impact.armor} armor.`
