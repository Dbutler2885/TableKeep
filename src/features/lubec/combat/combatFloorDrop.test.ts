import { describe, expect, it, vi } from 'vitest'
import type { LubecItem } from '../../ruleSets/lubec/gear/gearRecord'
import { combatFloorDrop, sheetCombatantKey } from './combatFloorDrop'
import type { LubecLiveFight } from './combatWatch'
import type { CombatCommand, CombatFight } from './engine/types'
import type { CombatSend } from './useLubecCombatSend'

const scope = { groupId: 'g', campaignId: 'c' }
const ball = { id: 'ball', name: 'Dodgeball', carrier: 'hands', slot: 1 } as LubecItem
const wayne = { kind: 'character' as const, characterId: 'wayne' }

function live(outReason: string | null = null): LubecLiveFight {
  const combatants = [{ key: 'character:wayne', kind: 'character', sheetId: 'wayne', interactionSequence: 3, outReason }]
  return { id: 'fight', fight: { status: 'live', state: { round: 2, phase: 'declare', stageInstanceId: 'declare-2', combatants } } as unknown as CombatFight }
}

function rig(outcome: Awaited<ReturnType<CombatSend>> = { ok: true, fightId: 'fight', generatedIds: [], rolls: [] }) {
  const ordinary = vi.fn(async () => ({ ok: true as const }))
  const sent: CombatCommand[] = []
  const send: CombatSend = async (_key, make) => { sent.push(make()); return outcome }
  const settle = vi.fn(async () => undefined)
  return { ordinary, sent, send, settle }
}

describe('where a Gear drop goes', () => {
  it('names the combatant a sheet is in the fight', () => {
    expect(sheetCombatantKey(wayne)).toBe('character:wayne')
    expect(sheetCombatantKey({ kind: 'npc', npcId: 'roy' })).toBe('npc:roy')
    expect(sheetCombatantKey({ kind: 'gm-items' })).toBeNull()
  })

  it('sends a fighter\'s drop to the live fight\'s Floor, after the sheet\'s waiting save, bound to the stage and not an attack step', async () => {
    const { ordinary, sent, send, settle } = rig()
    expect(await combatFloorDrop(ordinary, wayne, { live: live(), scope, send, settle })!(ball)).toEqual({ ok: true, said: 'Dropped the dodgeball on the Floor, free.' })
    expect(ordinary).not.toHaveBeenCalled()
    expect(settle).toHaveBeenCalledOnce()
    expect(sent[0].payload).toEqual({ type: 'drop', itemId: 'ball', seen: { carrier: 'hands', pocket: null, slot: 1 } })
    expect(sent[0].envelope).toMatchObject({ fightId: 'fight', round: 2, phase: 'declare', stageInstanceId: 'declare-2', actorKey: 'character:wayne', interactionSequence: 3 })
    expect(sent[0].envelope).not.toHaveProperty('attackId')
  })

  it('keeps the ordinary drop with no live fight, for a sheet not in it, and for someone out of it', async () => {
    for (const fight of [null, live('left')]) {
      const { ordinary, sent, send, settle } = rig()
      await combatFloorDrop(ordinary, wayne, { live: fight, scope, send, settle })!(ball)
      expect(ordinary).toHaveBeenCalledWith(ball)
      expect(sent).toEqual([])
    }
    const { ordinary, send, settle } = rig()
    await combatFloorDrop(ordinary, { kind: 'character', characterId: 'dottie' }, { live: live(), scope, send, settle })!(ball)
    expect(ordinary).toHaveBeenCalledOnce()
  })

  it('says a drop that lost a race with the fight changed nothing, and passes any other refusal on', async () => {
    for (const reason of ['That fight is not live.', 'That fight stage is stale.']) {
      const { ordinary, send, settle } = rig({ ok: false, reason })
      expect(await combatFloorDrop(ordinary, wayne, { live: live(), scope, send, settle })!(ball)).toEqual({ ok: false, msg: 'The fight changed before the drop reached it. Nothing changed; drop it again.' })
    }
    const { ordinary, send, settle } = rig({ ok: false, reason: 'Someone moved that first. Nothing changed.' })
    expect(await combatFloorDrop(ordinary, wayne, { live: live(), scope, send, settle })!(ball)).toEqual({ ok: false, msg: 'Someone moved that first. Nothing changed.' })
  })

  it('is no drop for a viewer who may only look', () => {
    const { send, settle } = rig()
    expect(combatFloorDrop(null, wayne, { live: live(), scope, send, settle })).toBeNull()
  })
})
