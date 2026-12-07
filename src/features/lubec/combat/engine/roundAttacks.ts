import { combatSkipsStages } from './inputs'
import { aimRequests } from './attackAim'
import type { CombatLog } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { requireGm, requireLiveContext } from './context'
import { chokeSavesWaiting } from './chokeSaves'
import { withChokesDue } from './chokes'
import { combatAttackers } from './declare'
import { withMovementRequests } from './movement'
import type { CombatWound } from '../woundTypes'
import { endWoundRound, type EndRoundPlan } from '../../../ruleSets/lubec/woundLifetime'
import type { CombatAttack, Combatant, CombatDefenseLine, CombatHandler, CombatPlan, CombatState } from './types'

/** An attack of the round, as against a Sneak Attack granted before initiative. */
export const isRoundAttack = (state: CombatState, attack: CombatAttack): boolean => state.round > 0 && attack.grantId === null

const finished = (state: CombatState): CombatAttack | null => (state.attack?.closed ? state.attack : state.lastAttack ?? null)

/** The next attacker, fastest first, who has not had their turn this round. */
const nextAttacker = (state: CombatState): Combatant | undefined =>
  combatAttackers(state).find((entry) => !(state.attacked ?? []).includes(entry.key))

/** A declared attack opens on the attacker's turn with its frozen aim and split, waiting for the GM's range anew and the Roll. */
function opened(state: CombatState, attacker: Combatant, entropy: CombatEntropy): CombatState {
  const { aim, frozen } = attacker.declaration!
  const attack: CombatAttack = { id: entropy.id('round-attack', 0), grantId: null, attackerKey: attacker.key, step: 'aim', detached: [], closed: false, aim, frozen, range: null, roll: null, repair: null }
  return { ...state, attack, lastAttack: finished(state), attacked: [...(state.attacked ?? []), attacker.key], pendingActions: aimRequests(attack) }
}

const freshFighter = (entry: Combatant): Combatant => ({ ...entry, movement: null, declaration: null, proposedDeclaration: null, declarationRejected: false })

/** The round's end as its wounds say it, before the next round begins. */
const endingOf = (state: CombatState): EndRoundPlan =>
  endWoundRound({ round: state.round, combatants: state.combatants, roundWatch: state.roundWatch, countdowns: state.countdowns })

/**
 * The end of the round, once: every combatant with a round window or countdown from this fight still to process gets
 * one identified tick, which the delivery service turns into sheet changes. The next round's rolls wait for it.
 */
function endOfRound(state: CombatState, ending: EndRoundPlan): Pick<CombatState, 'woundOutbox' | 'roundWatch' | 'countdowns'> {
  const ticks: CombatWound[] = ending.tickKeys.map((key) => {
    const combatant = state.combatants.find((entry) => entry.key === key)!
    return {
      kind: 'tick' as const, tickRound: state.round, id: `round-${state.round}:${key}`, target: { kind: combatant.kind, sheetId: combatant.sheetId },
      originatingRound: state.round, effectiveRound: state.round + 1, traumaDelta: 0, stressDelta: 0,
    }
  })
  return { woundOutbox: [...state.woundOutbox, ...ticks], roundWatch: ending.roundWatch, countdowns: ending.countdowns }
}

const COUNTDOWN_WORDS = {
  bleed: (name: string, wound: string) => `${name}'s bleeding from ${wound} is due: +1 Trauma.`,
  critical: (name: string, wound: string) => `${name}'s Critical countdown from ${wound} is due: a Death Save, which the GM resolves privately.`,
} as const

/** The countdowns falling due at this round's end, in the log once: the sheet change itself is the tick's. */
const countdownLogs = (ending: EndRoundPlan): CombatLog[] =>
  ending.due.map((countdown) => ({ event: COUNTDOWN_WORDS[countdown.kind](countdown.name, countdown.wound), actor: countdown.key }))

/** The round is over: its end is processed, and the next one begins at Movement by itself, with the last result still in view. */
function nextRound(state: CombatState, ending: EndRoundPlan, entropy: CombatEntropy): CombatState {
  const round = state.round + 1
  return withMovementRequests({
    ...state, ...endOfRound(state, ending), round, phase: 'movement', stageInstanceId: entropy.id('round-stage', 0), combatants: state.combatants.map(freshFighter),
    attack: null, lastAttack: finished(state), attacked: [], movementComplete: false,
  })
}

const turnLog = (attacker: Combatant): CombatLog => ({ event: `${attacker.name}'s turn to attack.`, actor: attacker.key })

/** Endings with nothing to show: a Pass, a Floor pickup, or the GM taking the attacker Out mid-attack. */
const NO_RESULTS: readonly string[] = ['passed', 'picked-up', 'interrupted']

/** A round attack that reached a result holds it on screen until the GM moves the fight on. */
export const awaitingContinue = (state: CombatState, attack: CombatAttack): boolean =>
  attack.closed && isRoundAttack(state, attack) && !attack.continued && !NO_RESULTS.includes(attack.outcome ?? '')

/** A live fight in Attack with no attack open and no Results waiting on the GM. */
const betweenAttacks = ({ fight }: CombatPlan): boolean => {
  const { attack } = fight.state
  return fight.status === 'live' && fight.state.phase === 'attack' && (!attack || (attack.closed && !awaitingContinue(fight.state, attack)))
}

/** After any command: during Attack with nothing open, the next attacker's turn opens, or the next round begins. */
export function withRoundFlow(plan: CombatPlan, entropy: CombatEntropy): CombatPlan {
  if (!betweenAttacks(plan)) return plan
  const { state } = plan.fight
  const attacker = nextAttacker(state)
  if (attacker) return { ...plan, fight: { ...plan.fight, state: opened(state, attacker, entropy) }, logs: [...plan.logs, turnLog(attacker)] }
  // A GC4 Body Save triggered at the last round's end is rolled before this one ends, so its countdown starts on time.
  if (chokeSavesWaiting(state)) return plan
  // A choke falling due lands before the round's end is read, so its wound's rounds are watched like any other.
  const choked = withChokesDue(state, entropy)
  const ending = endingOf(choked.state)
  const next = nextRound(choked.state, ending, entropy)
  return { ...plan, fight: { ...plan.fight, state: next }, logs: [...plan.logs, ...choked.logs, ...countdownLogs(ending), { event: `Round ${next.round}, Movement.`, actor: null }] }
}

/** The GM moves on from a round attack's Results; the round flow then opens the next turn or round. */
const continueResults: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const { attack } = fight.state
  if (!attack || !awaitingContinue(fight.state, attack)) throw new Error('There is no result waiting.')
  return { fight: { ...fight, state: { ...fight.state, attack: { ...attack, continued: true } } }, items: [], logs: [] }
}

export const combatResultsHandlers: Readonly<Record<string, CombatHandler>> = { continue: continueResults }

/** In a round, the target's declared line against this attacker, if it still stands: what Defense rolls with, or nothing to roll. */
export function declaredLine(state: CombatState, attack: CombatAttack): (CombatDefenseLine & { full: boolean }) | null {
  // Everyone in the fight during Attack has a declaration: made, Ran, or the empty one a Return gives.
  const defender = state.combatants.find((entry) => entry.key === attack.aim!.targetKey)!
  if (combatSkipsStages(defender)) return null
  const declaration = defender.declaration!
  const line = declaration.stopped ? undefined : declaration.lines.find((entry) => entry.against === attack.attackerKey)
  return line ? { ...line, full: declaration.full } : null
}
