import { ArrowRight, HeartHandshake } from 'lucide-react'
import { Link } from 'react-router'
import { PageIntro } from '../components/PageIntro'

export default function DonatePage() {
  return <>
    <PageIntro eyebrow="Поддержка проекта" title="Пожертвовать" description="Поддержка поможет развивать каталог ИИ-моделей, обновлять сравнения и выпускать новые руководства." />
    <section className="donate-panel" aria-labelledby="donate-heading">
      <HeartHandshake size={42} strokeWidth={1.5} aria-hidden="true" />
      <div>
        <h2 id="donate-heading">Пожертвования откроются позже</h2>
        <p>Спасибо, что хотите поддержать dequantLabs.</p>
        <Link className="text-button" to="/learn/articles">К статьям <ArrowRight size={17} /></Link>
      </div>
    </section>
  </>
}
