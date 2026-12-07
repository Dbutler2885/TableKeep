import { lubecCombatantRecord, type LubecCombatant } from '../../fight/lubecFightRequest'
import { combatInputModifiers } from '../engine/inputModifiers'
import type { CombatAttack, Combatant, CombatState } from '../engine/types'
import type { AttackCommands } from './attackCommands'
import { combatFightCombatant, type CombatRosterRecords } from './combatFightCombatants'

// What every card of the result sequence reads: who owns a step, the names it
// uses, and the sheets this viewer may read.

/** What this viewer may do in the sequence: the steps they own, the GM's way to act for an absent player, and the commands. */
export type StepControls = {
  owns: (key: string) => boolean
  isGm: boolean
  commands: AttackCommands
  onActFor: (key: string) => void
  roster: CombatRosterRecords
  fightId: string
}

export type StepProps = { state: CombatState; attack: CombatAttack; controls: StepControls | null; active: boolean }

export const nameOf = (state: CombatState, key: string): string => state.combatants.find((entry) => entry.key === key)!.name
export const combatantOf = (state: CombatState, key: string): Combatant => state.combatants.find((entry) => entry.key === key)!

export const half = (value: number) => Math.max(8, Math.min(92, value / 2))

/** Whether this viewer works the step now: it is waiting, and they own (or act for) its combatant. */
export const working = (props: StepProps, key: string): props is StepProps & { controls: StepControls } => props.active && props.controls !== null && props.controls.owns(key)

/** The defender's sheet as this viewer can read it: Handle for the pool, Strength for the attacker. */
export function sheetOf(state: CombatState, key: string, controls: StepControls) {
  const sheet = readableSheet(combatFightCombatant(combatantOf(state, key), controls.roster))
  return sheet ? { sheet, modifiers: combatInputModifiers(sheet, { fightId: controls.fightId, round: state.round }) } : null
}

const readableSheet = (record: LubecCombatant | null) => (record ? lubecCombatantRecord(record)?.lubec : undefined)
