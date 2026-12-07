import { lubecCurrentValue } from '../../../ruleSets/lubec/derivations'
import { LUBEC_CHOKE_GC4 } from '../../../ruleSets/lubec/woundTables/choke'
import type { CombatChokeSave, CombatState } from '../engine/types'
import { SegmentRoll } from './AttackBar'
import { CombatStepper, CombatWindow } from './CombatParts'
import { ActFor, Refusal, WaitWords } from './ResultSteps'
import { combatantOf, half, nameOf, sheetOf, type StepControls } from './resultStepReads'
import { RollBar } from './RollBar'
import { useAct } from './useAct'

/**
 * GC4, choked past out (A23): the Body Save a choke kept on past GC3 triggered at a round's end, in every phase until
 * Bottom's controller rolls it. The round it waits in cannot end before it.
 */
export function ChokeSaveWindow({ state, controls }: { state: CombatState; controls: StepControls }) {
  const save = state.chokeSaves?.[0]
  return save ? <ChokeSave state={state} controls={controls} save={save} /> : null
}

/** Bottom's current Body as this viewer can read it. */
function bodyOf(state: CombatState, key: string, controls: StepControls): number | null {
  const read = sheetOf(state, key, controls)
  return read ? lubecCurrentValue(read.sheet, 'Body', read.modifiers) ?? null : null
}

function ChokeSave({ state, controls, save }: { state: CombatState; controls: StepControls; save: CombatChokeSave }) {
  const act = useAct()
  const owns = controls.owns(save.heldKey)
  const body = owns ? bodyOf(state, save.heldKey, controls) : null
  const control = owns
    ? <SegmentRoll at={half(body ?? 100)} label="Roll Body Save" call disabled={act.busy} onRoll={(called) => act.run(() => controls.commands.chokeSave(save.heldKey, called))} />
    : <WaitWords state={state} owner={save.heldKey} what="Body Save" />
  return (
    <CombatWindow className="choke-save" title={LUBEC_CHOKE_GC4.name} stepper={<CombatStepper steps={['Body Save']} now={0} />}>
      <p className="check-why"><b>{nameOf(state, save.holderKey)}</b> kept the choke on through the end of round {save.round}. {LUBEC_CHOKE_GC4.text}.</p>
      <p className="say"><b>{combatantOf(state, save.heldKey).name}</b> rolls a Body Save.</p>
      {body !== null ? <RollBar value={body} tag="BODY" roll={null} controls={control} /> : <div className="roll-controls">{control}</div>}
      <Refusal refusal={act.refusal} />
      {owns ? null : <ActFor state={state} controls={controls} owner={save.heldKey} />}
    </CombatWindow>
  )
}
