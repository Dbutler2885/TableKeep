import type { Combatant, CombatState } from './types'

/** Down as the table sees it: a down card on the sheet, or Top on the ground by a hold (R4.1). */
export const isDown = (fighter: Pick<Combatant, 'prone' | 'grounded'>): boolean => fighter.prone === true || fighter.grounded === true

/**
 * Down by the fight rather than a card: Top on the ground in a hold, both fighters a Tackle took down, or a tackler
 * who wiped out (R4.3, R4.4). Standing clears it.
 */
export function downByFight(state: CombatState, key: string): CombatState {
  return { ...state, combatants: state.combatants.map((entry) => (entry.key === key && !isDown(entry) ? { ...entry, grounded: true as const } : entry)) }
}
