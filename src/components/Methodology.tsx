import { ArrowUpRight, Database, Gauge, Scale, ShieldAlert } from 'lucide-react'
import { defaultWeights, scoreMeta } from '../data/models'
import { SectionHeading } from './SectionHeading'

export function Methodology() {
  return (
    <section className="section methodology" id="methodology">
      <SectionHeading index="07" eyebrow="Как читать атлас" title="Методика и границы выводов" description="Мы намеренно оставляем неопределённость видимой. Неопубликованный лимит — это «не раскрыто», а не ноль и не безлимит; отсутствие независимого замера не заполняется средним числом." />
      <div className="method-grid">
        <article><Scale size={23} /><h3>Формула редакционного балла</h3><p>Для каждой модели семь оценок от 0 до 10 умножаются на выбранные веса, суммируются, делятся на сумму весов и умножаются на 10. Исходные веса: {scoreMeta.map(item => `${item.short.toLowerCase()} ${defaultWeights[item.key]}`).join(' • ')}.</p><code>Score = 10 × Σ(scoreᵢ × weightᵢ) / Σweightᵢ</code></article>
        <article><Gauge size={23} /><h3>Бенчмарки не смешиваются</h3><p>Artificial Analysis, Arena WebDev и редакционный индекс — разные шкалы. На графиках указаны версия и дата среза. Значения из другой версии индекса не переносятся в общий ряд.</p><a href="https://artificialanalysis.ai/methodology" target="_blank" rel="noreferrer">Методология Artificial Analysis <ArrowUpRight size={14} /></a></article>
        <article><Database size={23} /><h3>Статус доказательности</h3><p><strong>Сильная база</strong> — официальные спецификации и сопоставимые независимые данные. <strong>Средняя</strong> — часть показателей зависит от производителя или доступа. <strong>Мало данных</strong> — есть существенные незакрытые пробелы.</p></article>
        <article><ShieldAlert size={23} /><h3>Оговорки без мелкого шрифта</h3><p>Цены без налогов и региональных корректировок, если не указано иное. Квоты могут быть динамическими. Consumer subscription не покупает API. Заявленный game workflow не является прямым 3D output.</p></article>
      </div>
      <div className="method-notes">
        <div><h3>Что именно сравнивалось</h3><p>Для закрытых labs участвует флагманская модель вместе с явно названным потребительским или agent product. Для Perplexity и Yandex это осознанно продуктовый стек: разделить одну «чистую модель» от сервиса без потери главной функции невозможно. Компании без классической международной подписки остаются в исследовании с меткой «бесплатно/API/региональный доступ».</p></div>
        <div><h3>Что атлас не доказывает</h3><p>Редакционный балл не заменяет тест на ваших документах, репозитории и игровом проекте. Мы не запускали одинаковый hours-long сценарий на всех тарифах и не измеряли фактическое число доступных запросов у каждого аккаунта. Поэтому для дорогой покупки правильный следующий шаг — небольшой собственный pilot с одинаковыми задачами, фиксацией ошибок, времени и стоимости.</p></div>
      </div>
      <div className="verification-links"><span>Официальные engine-источники:</span><a href="https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine" target="_blank" rel="noreferrer">Epic: Assistant panel <ArrowUpRight size={13} /></a><a href="https://docs.unity3d.com/Packages/com.unity.ai.assistant@2.8/manual/integration/ai-gateway-intro.html" target="_blank" rel="noreferrer">Unity: Gateway intro <ArrowUpRight size={13} /></a></div>
    </section>
  )
}
