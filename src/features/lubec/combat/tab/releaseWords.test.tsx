// @vitest-environment jsdom
/**
 * Release rolls nothing (R4.6): the attack window says so, the bar names no attack number, and no declaration line
 * gives it one.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { LubecCombatant } from '../../fight/lubecFightRequest'
import type { CombatFrozenAim } from '../engine/types'
import { AttackBar } from './AttackBar'
import { AttackAsk } from './AttackWindowParts'
import { atkWords } from './attackWords'

afterEach(cleanup)

const wayne = { kind: 'npc', npc: { name: 'Wayne' }, sheet: null } as unknown as LubecCombatant
const segments = { defense: 0, attackFrom: 0, attackWidth: 20, edge: 20, attackNumber: 20 }
const reading = { handle: 10, skill: { name: 'Athletics', bonus: 10 }, total: 20 } as never

describe('a Release on the attack window', () => {
  it('asks to let go, with no roll and no attack number on the bar', () => {
    render(<><AttackAsk target={wayne} reading={reading} range={null} segments={segments} release /><AttackBar segments={segments} controls={null} release /></>)
    expect(screen.getByText('Let go of Wayne: no roll.')).toBeTruthy()
    expect(screen.getByText('RELEASE')).toBeTruthy()
    expect(screen.getByText('No roll')).toBeTruthy()
    expect(screen.queryByText('ATK')).toBeNull()
  })

  it('asks for a roll to hit, with the attack number, for anything else', () => {
    render(<><AttackAsk target={wayne} reading={reading} range={null} segments={segments} /><AttackBar segments={segments} controls={null} /></>)
    expect(screen.getByText('Roll to hit Wayne.')).toBeTruthy()
    expect(screen.getByText('ATK')).toBeTruthy()
  })

  it('gives a declared Release no ATK in any declaration line', () => {
    const frozen = (maneuver: string) => ({ choice: { id: maneuver, name: maneuver, maneuver }, weaponName: maneuver, ranges: [], attack: 20, sourceRevision: 1 }) as unknown as CombatFrozenAim
    expect(atkWords(frozen('release'))).toBeNull()
    expect(atkWords(frozen('tighten'))).toBe('ATK 20')
  })
})
