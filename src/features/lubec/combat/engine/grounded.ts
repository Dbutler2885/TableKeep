import type { Combatant } from './types'

/** Down as the table sees it: a down card on the sheet, or Top on the ground by a hold (R4.1). */
export const isDown = (fighter: Pick<Combatant, 'prone' | 'grounded'>): boolean => fighter.prone === true || fighter.grounded === true
