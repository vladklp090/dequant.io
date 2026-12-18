import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { CatalogFilters as Filters, FilterGroupId, FilterGroupView } from '../lib/catalog'
import { CatalogFilters } from './CatalogFilters'

interface Props {
  groups: FilterGroupView[]
  filters: Filters
  resultCount: number
  activeCount: number
  onToggle: (group: FilterGroupId, value: string) => void
  onReset: () => void
  includeUnverified?: boolean
  showUnverifiedToggle?: boolean
  onToggleUnverified?: () => void
  onClose: () => void
}

const returnFocusId = 'mobile-filters-button'

export function FilterDrawer({ groups, filters, resultCount, activeCount, includeUnverified, showUnverifiedToggle, onToggleUnverified, onToggle, onReset, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  // Актуальный onClose храним в ref, чтобы основной эффект с подпиской на
  // keydown не пересоздавался на каждый рендер (иначе сбрасывался бы фокус).
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const previousHtmlOverflow = document.documentElement.style.overflow
    const previousBodyOverflow = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    const firstFocusable = panelRef.current?.querySelector<HTMLElement>('button, input, a[href]')
    firstFocusable?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) return
      const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter(element => element.offsetParent !== null)
      if (!focusables.length) {
        event.preventDefault()
        panelRef.current.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.documentElement.style.overflow = previousHtmlOverflow
      document.body.style.overflow = previousBodyOverflow
      window.requestAnimationFrame(() => document.getElementById(returnFocusId)?.focus({ preventScroll: true }))
    }
  }, [])

  return createPortal(
    <div className="filter-drawer-root">
      <div className="filter-drawer-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        className="filter-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Фильтры каталога моделей"
        ref={panelRef}
        tabIndex={-1}
      >
        <CatalogFilters
          groups={groups}
          filters={filters}
          resultCount={resultCount}
          activeCount={activeCount}
          includeUnverified={includeUnverified}
          showUnverifiedToggle={showUnverifiedToggle}
          onToggleUnverified={onToggleUnverified}
          idPrefix="mobile"
          onToggle={onToggle}
          onReset={onReset}
          onApply={onClose}
          onClose={onClose}
        />
      </div>
    </div>,
    document.body,
  )
}
