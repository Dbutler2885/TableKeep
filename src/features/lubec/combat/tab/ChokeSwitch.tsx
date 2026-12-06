import { holdRow } from '../engine/holdRows'
import { pairOf } from '../engine/pairs'
import type { CombatAttack, Combatant, CombatState } from '../engine/types'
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

export function ChokeSwitch({ state, attack, attacker, commands }: Props) {
  const act = useAct()
  const pair = pairOf(state, attacker.key)
  if (!pair || pair.kind !== 'ground' || pair.holderKey !== attacker.key || pair.level < 7 || attack.step !== 'aim' || attack.closed) return null
  const bottom = state.combatants.find((entry) => entry.key === pair.heldKey)?.name ?? 'them'
  const choking = holdRow(pair.row).choke === true
  const striking = !attack.frozen?.choice.maneuver
  const now = choking ? `Choking ${bottom} with both hands: ${dueWords(pair.choke!.due)}.` : `One hand free, no choke on ${bottom}.`
  const why = attack.chokeSwitched
    ? 'Chosen for this turn.'
    : choking ? 'Let the choke go to free a hand: the countdown ends.' : striking ? 'The choke takes both hands, so it rules out the Attack declared.' : 'Choke instead: both hands, and a fresh d4 countdown.'
  const disabled = attack.chokeSwitched === true || (!choking && striking) || act.busy
  return (
    <div className="choke-switch">
      <p className="note"><b>Total lockdown.</b> {now} {why}</p>
      <p><button type="button" className="btn line small" disabled={disabled} onClick={() => act.run(() => commands.chokeMode(attacker.key, !choking))}>{choking ? 'Let the choke go' : 'Choke instead'}</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}
