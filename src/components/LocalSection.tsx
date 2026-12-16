import { Cloud, HardDrive, Laptop, Server, ShieldCheck } from 'lucide-react'
import { localAlternatives } from '../data/models'
import { useCatalog } from '../context/CatalogContext'
import { SectionHeading } from './SectionHeading'

const tiers = [
  { tier: 0, icon: Cloud, title: 'Только облако', text: 'Веса закрыты. Self-host невозможен независимо от бюджета.' },
  { tier: 1, icon: HardDrive, title: 'Анонсировано, не скачать', text: 'Обещание весов не засчитывается как локальная возможность.' },
  { tier: 2, icon: Server, title: 'Серверный self-host', text: 'Веса доступны, но нужны сотни ГБ или ТБ памяти и инфраструктура.' },
  { tier: 3, icon: Laptop, title: 'Есть меньшая альтернатива', text: 'Практический путь существует, но это другая модель с другим качеством.' },
]

export function LocalSection() {
  const { models } = useCatalog()
  return (
    <section className="section" id="local">
      <SectionHeading index="06" eyebrow="Open weights ≠ open source ≠ обычный ПК" title="Что значит запустить модель локально" description="Лицензия отвечает на вопрос «можно ли использовать», размер чекпоинта — «что потребуется скачать», а память и runtime — «будет ли это работать с приемлемой скоростью»." />
      <div className="tier-grid">{tiers.map(tier => <article key={tier.tier} className="tier-item"><tier.icon size={23} /><span className="mini-label">Уровень {tier.tier}</span><h3>{tier.title}</h3><p>{tier.text}</p><div className="tier-models">{models.filter(model => model.localTier === tier.tier).map(model => <span key={model.id}>{model.shortName}</span>)}</div></article>)}</div>
      <div className="hardware-band">
        <div><span>Kimi K3.1 Pro</span><strong>≈ 1,56 ТБ</strong><small>MXFP4 weights</small></div>
        <div><span>Mistral Large 4</span><strong>≈ 1,06 ТБ</strong><small>официальный FP8</small></div>
        <div><span>DeepSeek V4.1 Flash</span><strong>≈ 510,3 ГБ</strong><small>официальный checkpoint</small></div>
        <p>Размер файла не равен точному потреблению VRAM: runtime, KV-cache, квантование и offload меняют требования.</p>
      </div>
      <div className="alternatives-layout">
        <div><p className="kicker">Практическая рекомендация</p><h3>Для обычного ПК выбирайте меньшую модель</h3><p>Qwen4-35B-A3B и компактные Mistral честнее рекомендовать для рабочей станции, чем обещать «локальный флагман» по одному наличию весов. Качество и возможности альтернативы оцениваются отдельно.</p><div className="privacy-note"><ShieldCheck size={20} /><span>Локальный запуск полезен для приватности и контроля, но небезопасный MCP или agent permissions всё равно могут выдать доступ к файлам и редактору.</span></div></div>
        <div className="horizontal-scroll"><table className="alternatives-table"><thead><tr><th>Альтернатива</th><th>Аппаратный ориентир</th><th>Что важно</th></tr></thead><tbody>{localAlternatives.map(item => <tr key={item.name}><th>{item.name}<small>{item.company}</small></th><td>{item.hardware}</td><td>{item.note}</td></tr>)}</tbody></table></div>
      </div>
    </section>
  )
}
