import { holdRow } from '../engine/holdRows'
import { pairOf } from '../engine/pairs'
import { isLockdownTop } from '../engine/holds'
import type { CombatAttack, Combatant, CombatPair, CombatState } from '../engine/types'
import type { AttackCommands } from './attackCommands'
import { Refusal } from './ResultSteps'
import { useAct } from './useAct'

// Top's choice at Total lockdown (the spec's choke countdown): at the start of
// their own Action, before its first roll and once a turn, choke with both
// hands, or let the choke go and keep a hand free. The command decides; the
// card only offers the one switch the moment allows.

type Props = { state: CombatState; attack: CombatAttack; attacker: Combatant; commands: AttackCommands }

/** The choke's countdown in words: "due at the end of round 4". */
const dueWords = (due: number) => `due at the end of round ${due}`

/** Top's hold at Total lockdown on their own open aim; null when there is no choke to switch now. */
function lockdownPair(state: CombatState, attack: CombatAttack, attacker: Combatant): CombatPair | null {
  if (attack.step !== 'aim' || attack.closed) return null
  const pair = pairOf(state, attacker.key)
  return pair && isLockdownTop(pair, attacker.key) ? pair : null
}

/** What Top's hands are doing now. */
const nowWords = (pair: CombatPair, bottom: string, choking: boolean): string =>
  (choking ? `Choking ${bottom} with both hands: ${dueWords(pair.choke!.due)}.` : `One hand free, no choke on ${bottom}.`)

/** What switching does, or why it cannot be done this turn. */
function switchWhy(attack: CombatAttack, choking: boolean, striking: boolean): string {
  if (attack.chokeSwitched) return 'Chosen for this turn.'
  if (choking) return 'Let the choke go to free a hand: the countdown ends.'
  return striking ? 'The choke takes both hands, so it rules out the Attack declared.' : 'Choke instead: both hands, and a fresh d4 countdown.'
}

/** Once a turn, and never a choke over an Attack already declared. */
const switchLocked = (attack: CombatAttack, choking: boolean, striking: boolean): boolean => attack.chokeSwitched === true || (!choking && striking)

export function ChokeSwitch(props: Props) {
  const pair = lockdownPair(props.state, props.attack, props.attacker)
  return pair ? <LockdownSwitch {...props} pair={pair} /> : null
}

function LockdownSwitch({ state, attack, attacker, commands, pair }: Props & { pair: CombatPair }) {
  const act = useAct()
  const bottom = state.combatants.find((entry) => entry.key === pair.heldKey)?.name ?? 'them'
  const choking = holdRow(pair.row).choke === true
  const striking = !attack.frozen?.choice.maneuver
  return (
    <div className="choke-switch">
      <p className="note"><b>Total lockdown.</b> {nowWords(pair, bottom, choking)} {switchWhy(attack, choking, striking)}</p>
      <p><button type="button" className="btn line small" disabled={switchLocked(attack, choking, striking) || act.busy} onClick={() => act.run(() => commands.chokeMode(attacker.key, !choking))}>{choking ? 'Let the choke go' : 'Choke instead'}</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}
