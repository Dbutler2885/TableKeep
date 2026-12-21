import { putDownCarrier } from '../../ruleSets/lubec/gear/carrying'
import { useEffect, useRef } from 'react'
import { lubecCarried, type LubecCarrierKind } from '../../ruleSets/lubec/gear/carriers'
import type { LubecCarrier, LubecGear } from '../../ruleSets/lubec/gear/gearRecord'
import type { LubecHiddenCarrier } from '../../ruleSets/lubec/gear/hiddenCarrier'
import { lubecCarrierGear } from '../../ruleSets/lubec/gear/containers'
import { lubecCarrierAddedToast } from './carrierLabels'
import { LubecCarrierDetail } from './LubecCarrierDetail'
import type { CarryControls } from './LubecCarryControls'
import { LubecCarrierDialog } from './LubecCarrierDialog'
import { LubecCarrierUse, LubecCarriersList } from './LubecCarriersList'
import { lubecOpenHidden, lubecOpenShared } from './lubecGearWork'
import type { LubecSharedSeat } from './lubecSharedSeat'
import { LubecSharedDetail } from './LubecSharedDetail'
import type { LubecGearAdd } from './LubecGearPack'
import { lubecMarkOf, useLubecDropClass } from './lubecDragMarks'
import type { LubecCarrierActs, LubecCarrierActsOptions, LubecGearView } from './useLubecCarriers'

// B starts a carrier at the top of the page: the list scrolls back to its top on a desktop, and a phone brings the view up when it is above the screen.
function useTopOnOpen(key: string) {
  const ref = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = 0
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }, [key])
  return ref
}

type CarriedRowProps = { gear: LubecGear; carrier: LubecCarrier; onOpenCarrier: (id: string) => void; carryControls: CarryControls | null }

// A carried carrier on On you: things can be dragged onto it, and it opens or is put down from here.
function CarriedRow({ gear, carrier, onOpenCarrier, carryControls }: CarriedRowProps) {
  const lit = useLubecDropClass(lubecMarkOf(carrier.id, null))
  return (
    <div className={`row-item static${lit}`} data-drop={carrier.id}>
      <span>{carrier.name}<small><LubecCarrierUse gear={gear} carrier={carrier} /></small></span>
      <span className="tags">
        <button type="button" className="btn line small" onClick={() => onOpenCarrier(carrier.id)}>Open</button>
        {carryControls ? <button type="button" className="btn line small" onClick={() => carryControls.change(putDownCarrier(gear, carrier.id))}>Put it down</button> : null}
      </span>
    </div>
  )
}

type CarryingProps = Omit<CarriedRowProps, 'carrier'>

/** Show the Carrying panel only while the character carries a load. */
export function LubecCarrying(props: CarryingProps) {
  const carried = lubecCarried(props.gear)
  if (!carried.length) return null
  return (
    <div className="panel ink">
      <div className="section-head"><h2>Carrying</h2></div>
      <div className="row-list">{carried.map((c) => <CarriedRow key={c.id} carrier={c} {...props} />)}</div>
    </div>
  )
}

type ViewProps = {
  gear: LubecGear
  /** The hidden carriers this viewer may see. */
  hidden: readonly LubecHiddenCarrier[]
  owner: string
  view: Exclude<LubecGearView, { name: 'on-you' }>
  show: (name: 'on-you' | 'carriers') => void
  openCarrier: (id: string) => void
  onNewCarrier: (() => void) | null
  onAdd: LubecGearAdd
  onOpenItem: ((itemId: string) => void) | null
  carryControls: CarryControls | null
  shared: LubecSharedSeat | null
  toast: (text: string) => void
}

// The open carrier, or the list when it is gone (deleted, or never there). A hidden one is never carried: it is not on anyone.
function CarriersBody({ gear, hidden, owner, view, show, openCarrier, onNewCarrier, onAdd, onOpenItem, carryControls, shared, toast }: ViewProps) {
  const onBack = () => show('carriers')
  const carrier = view.name === 'carrier' ? gear.carriers.find((c) => c.id === view.carrierId) : undefined
  if (carrier) return <LubecCarrierDetail gear={gear} carrier={carrier} owner={owner} onBack={onBack} carryControls={carryControls} onAdd={onAdd} onOpenItem={onOpenItem} />
  const open = lubecOpenShared(view, shared)
  if (open && shared) return <LubecSharedDetail carrier={open} seat={shared} onBack={onBack} onAdd={onAdd} onOpenItem={onOpenItem} toast={toast} />
  const stash = lubecOpenHidden(view, hidden)
  if (stash) return <LubecCarrierDetail gear={lubecCarrierGear(stash)} carrier={stash} owner={owner} onBack={onBack} carryControls={null} hidden onAdd={onAdd} onOpenItem={onOpenItem} />
  return <LubecCarriersList gear={gear} hidden={hidden} owner={owner} onOnYou={() => show('on-you')} onOpenCarrier={openCarrier} onNewCarrier={onNewCarrier} onOpenItem={onOpenItem} shared={shared} />
}

/** The Carriers tab's panel: B's list of carriers, or one carrier's detail. On a desktop it scrolls inside the pane. */
export function LubecCarriersView(props: ViewProps) {
  const ref = useTopOnOpen(props.view.name === 'carrier' ? props.view.carrierId : '')
  return (
    <section ref={ref} id="lubec-gear-view-carriers" className="carriers-view" role="tabpanel" aria-labelledby="lubec-gear-tab-carriers">
      <CarriersBody {...props} />
    </section>
  )
}

type DialogOverProps = LubecCarrierActsOptions & {
  acts: LubecCarrierActs
  kinds: readonly LubecCarrierKind[]
  shared: LubecSharedSeat | null
  /** Keeps a new hidden carrier apart from the sheet; null where a carrier cannot be hidden. */
  onHide: ((carrier: LubecCarrier) => void) | null
}

/** The add-carrier dialog over the page, while it is open for a viewer who may change the gear. The new carrier is one commit, on the sheet or apart from it. */
export function LubecCarrierDialogOver({ gear, change, toast, acts, kinds, shared, onHide }: DialogOverProps) {
  if (!acts.adding || !change) return null
  const onAdded = (next: LubecGear, carrier: LubecCarrier, kind: LubecCarrierKind) => {
    if (kind === 'hidden') onHide?.(carrier)
    else change(next)
    acts.close()
    toast(lubecCarrierAddedToast(carrier))
  }
  return <LubecCarrierDialog gear={gear} kinds={onHide ? kinds : kinds.filter((k) => k !== 'hidden')} onAdded={onAdded} onClose={acts.close} toast={toast} shared={shared} />
}
