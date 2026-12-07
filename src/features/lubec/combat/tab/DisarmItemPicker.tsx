import type { CombatHeldItem, CombatState } from '../engine/types'
import { combatantName, stackWords } from './attackWords'

type PickerProps = { state: CombatState; targetKey: string | null; chosen: string | null | undefined; disabled: boolean; onItem: (itemId: string) => void }

const HAND_WORDS: Readonly<Record<CombatHeldItem['hands'], string>> = { both: 'Both hands', left: 'Left hand', right: 'Right hand' }

/** A Disarm names one thing the target holds, from what the fight publishes of their hands (R7.1). */
export function DisarmItemPicker({ state, targetKey, chosen, disabled, onItem }: PickerProps) {
  if (!targetKey) return null
  const name = combatantName(state, targetKey)
  const held = state.combatants.find((entry) => entry.key === targetKey)?.held ?? []
  return (
    <div className="disarm-pick">
      <span className="label">Knock out of {name}&apos;s hands</span>
      {held.length ? <HeldItems name={name} held={held} chosen={chosen} disabled={disabled} onItem={onItem} /> : <p className="note">{name} holds nothing to knock loose.</p>}
    </div>
  )
}

function HeldItems({ name, held, chosen, disabled, onItem }: Omit<PickerProps, 'state' | 'targetKey'> & { name: string; held: CombatHeldItem[] }) {
  return (
    <div className="modes" role="radiogroup" aria-label={`What to knock out of ${name}'s hands`}>
      {held.map((item) => (
        <button className="mode" type="button" role="radio" key={item.itemId} aria-checked={chosen === item.itemId} disabled={disabled} onClick={() => onItem(item.itemId)}>
          <b>{stackWords(item)}</b><small>{HAND_WORDS[item.hands]}</small>
        </button>
      ))}
    </div>
  )
}
