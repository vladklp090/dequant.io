import { useEffect, useState } from 'react'

/**
 * «Живой» плейсхолдер поиска: «Что вы хотите сделать?» печатается как машинка,
 * затем циклически показываются примеры. Декоративный слой (aria-hidden):
 * настоящий input сохраняет placeholder-атрибут и доступное имя, а при вводе
 * текста слой скрывается. При prefers-reduced-motion — статичная фраза без
 * курсора и без анимации.
 */

const SEARCH_PLACEHOLDER = 'Что вы хотите сделать?'

const PLACEHOLDER_PHRASES = [
  SEARCH_PLACEHOLDER,
  'расшифровать встречу на русском бесплатно',
  'какая модель лучше для кода?',
  'сколько VRAM нужно для запуска?',
]

const NARROW_QUERY = '(max-width: 620px)'
const PAUSE_AFTER_FIRST = 2400
const PAUSE_AFTER_EXAMPLE = 1800

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export function TypingPlaceholder() {
  const reduced = usePrefersReducedMotion()
  const [display, setDisplay] = useState('')

  useEffect(() => {
    if (reduced) return
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches
    // На узком экране поле короткое: циклические примеры не помещаются, поэтому
    // печатаем только базовую фразу (она всё равно «оживает»).
    const phrases = narrow ? [SEARCH_PLACEHOLDER] : PLACEHOLDER_PHRASES
    let phraseIndex = 0
    let charIndex = 0
    let deleting = false
    let timer: number | undefined
    let cancelled = false

    const tick = () => {
      if (cancelled) return
      const phrase = phrases[phraseIndex]
      if (!deleting) {
        charIndex += 1
        setDisplay(phrase.slice(0, charIndex))
        if (charIndex >= phrase.length) {
          deleting = true
          timer = window.setTimeout(tick, phraseIndex === 0 ? PAUSE_AFTER_FIRST : PAUSE_AFTER_EXAMPLE)
          return
        }
        // Небольшая «человеческая» неровность скорости печати.
        const jitter = 12 * (phrase.charCodeAt(charIndex - 1) % 4)
        timer = window.setTimeout(tick, (charIndex <= 1 ? 300 : 52) + jitter)
      } else {
        charIndex -= 1
        setDisplay(phrase.slice(0, Math.max(0, charIndex)))
        if (charIndex <= 0) {
          deleting = false
          phraseIndex = (phraseIndex + 1) % phrases.length
          timer = window.setTimeout(tick, 360)
          return
        }
        timer = window.setTimeout(tick, 24)
      }
    }

    timer = window.setTimeout(tick, 420)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [reduced])

  return <div className="smart-search-placeholder" aria-hidden="true">
    <span className="smart-search-placeholder-text">{reduced ? SEARCH_PLACEHOLDER : display}</span>
    {!reduced && <span className="smart-search-placeholder-caret" />}
  </div>
}
