export function chartPalette(inverted = false, theme?: string) {
  if (inverted) return { text: '#f5f5f5', muted: '#d6e4dc', grid: '#31564a', accent: '#ff7b7b', secondary: '#7ee0a3' }
  if (theme === 'winter') return { text: '#f4f6f2', muted: '#d6e9dc', grid: '#3f6b5a', accent: '#ff7b7b', secondary: '#7ee0a3' }
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return {
    text: read('--ink', '#111111'),
    muted: read('--body-ink', '#363e40'),
    grid: read('--grid', '#d6d6d6'),
    accent: read('--yellow', '#c0392b'),
    secondary: read('--coral-ink', '#1f7a4d'),
  }
}
