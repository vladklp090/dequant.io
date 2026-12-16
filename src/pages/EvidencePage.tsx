import { PageIntro } from '../components/PageIntro'
import { ChartsSection } from '../components/ChartsSection'
import { ModalitySection } from '../components/ModalitySection'
import { GameDevSection } from '../components/GameDevSection'
import { Methodology } from '../components/Methodology'

export default function EvidencePage() {
  return <>
    <PageIntro eyebrow="Доказательства и границы" title="Не все баллы измеряют одно и то же" description="Независимые индексы, редакционные оценки и заявления производителей разведены по слоям. Здесь можно проверить, что стоит за выводами каталога." />
    <ChartsSection />
    <ModalitySection />
    <GameDevSection />
    <Methodology />
  </>
}
