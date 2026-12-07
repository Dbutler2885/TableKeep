import { useState } from 'react'
import { lubecFreeHands, type LubecHands } from '../../ruleSets/lubec/gear/held'
import { lubecCatchRule } from '../gear/catchLabels'
import { LubecFightPicture } from './LubecFightPicture'
import { LubecFightCardWords, LubecFightGlyph } from './LubecFightWeaponContent'
import { lubecFightAttacks, lubecFightCells, lubecFightFists, type LubecFightCell } from './lubecFightWeapons'
import { LUBEC_FISTICUFFS_ID, LUBEC_MANEUVER_ID, lubecCombatantGear, lubecCombatantWielder, lubecMayKick, lubecOpenAttacks, lubecRequestHands, type LubecFightRequest } from './lubecFightRequest'

type HandsProps = { request: LubecFightRequest; onInventory: (hands: LubecHands) => void; onWeapon: (id: string) => void; readOnly?: boolean; weaponLocked?: boolean; /** Offer maneuvers, which take no hand: a round's Declare and a granted Sneak Attack resolve them; the Fight tab does not. */ maneuvers?: boolean }
type HandOption = { cell: LubecFightCell; hands: LubecHands; weaponId: string | null; refused: string | null }

const FREE_GLYPH = 'M7 11V7.5a1.5 1.5 0 0 1 3 0V10M10 9.5V6.5a1.5 1.5 0 0 1 3 0V10M13 9.5V7a1.5 1.5 0 0 1 3 0v3.5M16 10V9a1.5 1.5 0 0 1 3 0v4.5c0 3.6-2.6 6.5-6.2 6.5h-1.1c-2.2 0-4-1-5.2-2.8L5 15.2a1.6 1.6 0 0 1 2.3-2.1L9 14.5'

const heldWeapon = (cell: LubecFightCell): boolean => cell.kind === 'held' && cell.held.weapon
const weaponOf = (cell: LubecFightCell): string | null => cell.unusable ? null : cell.kind === 'free' ? LUBEC_FISTICUFFS_ID : cell.held.weapon ? cell.held.itemId : null
/** Why every use of this hand's weapon is closed from where the fighters are, or null when one is open. */
function refusedWhy(request: LubecFightRequest, weaponId: string | null): string | null {
  if (weaponId === null || !request.refuseAttack) return null
  const uses = lubecFightAttacks(lubecCombatantGear(request.attacker), weaponId, lubecMayKick(request), lubecRequestHands(request))
  const { open, refused } = lubecOpenAttacks(request, uses, weaponId)
  return uses.length && !open.length ? refused!.brief : null
}

const handOption = (request: LubecFightRequest) => (cell: LubecFightCell, index: number): HandOption => {
  const weaponId = weaponOf(cell)
  const refused = refusedWhy(request, weaponId)
  return { cell, hands: cell.kind === 'held' ? cell.held.hands : index === 0 ? 'left' : 'right', weaponId: refused ? null : weaponId, refused }
}
const inventoryHint = (locked?: boolean): string => locked ? 'Your declared weapon and attack are locked for this turn.' : 'Select a hand to attack with it. Use Inventory to change what you hold.'

function selectedHand(option: HandOption, weaponId: string | undefined, freeHand: HandOption | undefined): boolean {
  if (option.weaponId !== weaponId) return false
  return option.cell.kind === 'held' || option.hands === freeHand?.hands
}

function HeldWords({ cell, refused }: { cell: Extract<LubecFightCell, { kind: 'held' }>; refused: string | null }) {
  return <span>
    <LubecFightCardWords name={cell.held.name} line={cell.unusable ?? refused ?? cell.line} attack={null} />
    {lubecCatchRule(cell.item).map((rule) => <small className="catch-rule" key={rule}>{rule}</small>)}
  </span>
}

function HandCard({ option, selected, readOnly, onPick }: { option: HandOption; selected: boolean; readOnly?: boolean; onPick: (option: HandOption) => void }) {
  const { cell } = option
  const held = cell.kind === 'held'
  return <button type="button" className={`pick${held ? '' : ' empty'}`} aria-pressed={selected} data-selected={selected} data-weapon={heldWeapon(cell)} disabled={readOnly || option.weaponId === null} onClick={() => onPick(option)}>
    <span className="where">{cell.where}{selected ? ' · attacking with' : ''}</span>
    {held ? <LubecFightPicture item={cell.item} /> : <LubecFightGlyph d={FREE_GLYPH} />}
    {held ? <HeldWords cell={cell} refused={option.refused} /> : <EmptyHandWords cell={cell} refused={option.refused} />}
  </button>
}

function EmptyHandWords({ cell, refused }: { cell: LubecFightCell; refused: string | null }) {
  return <span><span className="name">{cell.unusable ? 'Out of use' : 'Empty'}</span><small>{cell.unusable ?? refused ?? 'Unarmed'}</small></span>
}

/** Kick needs no hand, so it stays available with full hands to anyone who may kick. */
function FullHandsKick({ request, onWeapon, readOnly, weaponLocked }: Omit<HandsProps, 'onInventory'>) {
  const attacker = request.attacker
  const fists = lubecFightFists(lubecCombatantGear(attacker), lubecCombatantWielder(attacker), lubecMayKick(request), lubecRequestHands(request))
  if (!fists.offered || lubecFreeHands(lubecCombatantGear(attacker), lubecRequestHands(request)) > 0) return null
  if (refusedWhy(request, LUBEC_FISTICUFFS_ID)) return null
  return <button className="btn line small" type="button" disabled={readOnly || weaponLocked} aria-pressed={request.weaponItemId === LUBEC_FISTICUFFS_ID} onClick={() => onWeapon(LUBEC_FISTICUFFS_ID)}>Kick with full hands</button>
}

/** Hand cards choose an attack source. Inventory is a separate, explicit navigation action. */
/** Picking a hand with something to use in it: that hand, and its weapon when it is not the one chosen already. */
function pickHand(option: HandOption, chosen: string | undefined, setPickedHand: (hands: LubecHands) => void, onWeapon: (weaponId: string) => void): void {
  if (option.weaponId === null) return
  setPickedHand(option.hands)
  if (option.weaponId !== chosen) onWeapon(option.weaponId)
}

export function LubecFightHands({ request, onInventory, onWeapon, readOnly, weaponLocked, maneuvers }: HandsProps) {
  const [pickedHand, setPickedHand] = useState<LubecHands>('left')
  const options = lubecFightCells(lubecCombatantGear(request.attacker), lubecCombatantWielder(request.attacker), lubecRequestHands(request)).map(handOption(request))
  const free = options.filter((option) => option.cell.kind === 'free')
  const freeHand = free.find((option) => option.hands === pickedHand) ?? free[0]
  const inventoryHand = options.find((option) => selectedHand(option, request.weaponItemId, freeHand)) ?? options[0]
  const pick = (option: HandOption) => pickHand(option, request.weaponItemId, setPickedHand, onWeapon)
  return <div>
    <span className="label">Weapon</span>
    <div className="picks">{options.map((option) => <HandCard key={option.hands} option={option} selected={selectedHand(option, request.weaponItemId, freeHand)} readOnly={readOnly || weaponLocked} onPick={pick} />)}</div>
    <div className="weapon-choice">
      <button className="btn line small" type="button" disabled={readOnly} onClick={() => onInventory(inventoryHand.hands)}>Inventory</button>
      <FullHandsKick request={request} onWeapon={onWeapon} readOnly={readOnly} weaponLocked={weaponLocked} />
      {maneuvers ? <button className="btn line small" type="button" disabled={readOnly || weaponLocked} aria-pressed={request.weaponItemId === LUBEC_MANEUVER_ID} onClick={() => onWeapon(LUBEC_MANEUVER_ID)}>Maneuver</button> : null}
    </div>
    <p className="note inventory-hint">{inventoryHint(weaponLocked)}</p>
  </div>
}
