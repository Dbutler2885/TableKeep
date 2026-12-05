import type { CombatState } from '../engine/types'
import { combatantName } from './attackWords'

type PickerProps = { state: CombatState; targetKey: string | null; chosen: string | null | undefined; disabled: boolean; onItem: (itemId: string) => void }

/** A Disarm names one thing the target holds, from what the fight publishes of their hands (R7.1). */
export function DisarmItemPicker({ state, targetKey, chosen, disabled, onItem }: PickerProps) {
  if (!targetKey) return null
  const name = combatantName(state, targetKey)
  const held = state.combatants.find((entry) => entry.key === targetKey)?.held ?? []
  return (
    <div className="disarm-pick">
      <span className="label">Knock out of {name}&apos;s hands</span>
      {held.length ? (
        <div className="modes" role="radiogroup" aria-label={`What to knock out of ${name}'s hands`}>
          {held.map((item) => (
            <button className="mode" type="button" role="radio" key={item.itemId} aria-checked={chosen === item.itemId} disabled={disabled} onClick={() => onItem(item.itemId)}>
              <b>{item.qty > 1 ? `${item.qty} × ${item.name}` : item.name}</b><small>{item.hands === 'both' ? 'Both hands' : `${item.hands === 'left' ? 'Left' : 'Right'} hand`}</small>
            </button>
          ))}
        </div>
      ) : <p className="note">{name} holds nothing to knock loose.</p>}
    </div>
  )
}
