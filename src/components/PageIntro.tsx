import type { ReactNode } from 'react'

export function PageIntro({ eyebrow, title, description, aside }: { eyebrow: string; title: string; description: string; aside?: ReactNode }) {
  return (
    <section className="page-intro">
      <div><p className="kicker">{eyebrow}</p><h1>{title}</h1></div>
      <div className="page-intro-copy"><p>{description}</p>{aside}</div>
    </section>
  )
}
