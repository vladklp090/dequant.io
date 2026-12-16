import { useMemo, useState } from 'react'
import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Chart } from './Chart'
import { SectionHeading } from './SectionHeading'
import { ModelLogo } from './ModelLogo'
import { defaultWeights, scoreMeta, type AIModel, type ScoreKey } from '../data/models'
import { useTheme } from '../context/ThemeContext'
import { chartPalette } from '../lib/chartTheme'

const presets: { name: string; weights: Record<ScoreKey, number> }[] = [
  { name: 'Инженер', weights: defaultWeights },
  { name: 'Исследователь', weights: { intelligence: 25, documents: 30, agents: 15, gameDev: 5, multimodal: 10, value: 10, openness: 5 } },
  { name: 'Бюджет', weights: { intelligence: 20, documents: 10, agents: 15, gameDev: 10, multimodal: 5, value: 35, openness: 5 } },
  { name: 'Свой сервер', weights: { intelligence: 20, documents: 10, agents: 15, gameDev: 10, multimodal: 5, value: 10, openness: 30 } },
]

interface Ranked { model: AIModel; score: number }

export function RankingSection({ ranked, weights, setWeights }: { ranked: Ranked[]; weights: Record<ScoreKey, number>; setWeights: (weights: Record<ScoreKey, number>) => void }) {
  const [weightsOpen, setWeightsOpen] = useState(false)
  const { theme } = useTheme()
  const option = useMemo(() => {
    const colors = chartPalette(false, theme)
    const data = [...ranked].reverse()
    return {
      animationDuration: 650,
      animationDurationUpdate: 650,
      animationEasing: 'cubicOut' as const,
      animationEasingUpdate: 'cubicOut' as const,
      animationDelay: (index: number) => index * 28,
      grid: { top: 12, right: 45, bottom: 28, left: 138 },
      xAxis: { type: 'value' as const, min: 0, max: 100, splitLine: { lineStyle: { color: colors.grid, type: 'dashed' as const } }, axisLabel: { color: colors.muted, fontFamily: 'monospace' } },
      yAxis: { type: 'category' as const, data: data.map(item => `${item.model.company} · ${item.model.shortName}`), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: colors.text, fontSize: 11, fontWeight: 600, width: 128, overflow: 'truncate' as const } },
      tooltip: { trigger: 'axis' as const, axisPointer: { type: 'shadow' as const }, formatter: (params: unknown) => {
        const items = params as { dataIndex: number; value: number }[]
        const item = data[items[0].dataIndex]
        return `<strong>${item.model.company} · ${item.model.shortName}</strong><br/>Редакционный балл: <strong>${item.score}</strong>/100<br/>${item.model.bestFor}`
      } },
      series: [{
        type: 'bar' as const, data: data.map((item, index) => ({ value: item.score, itemStyle: { color: index >= data.length - 3 ? colors.accent : colors.grid } })),
        barWidth: 18, label: { show: true, position: 'right' as const, color: colors.text, fontFamily: 'monospace', fontWeight: 700, formatter: '{c}' },
      }],
    }
  }, [ranked, theme])

  return (
    <section className="section" id="ranking">
      <SectionHeading index="01" eyebrow="Настраиваемый редакционный индекс" title="Рейтинг под вашу задачу" description="Семь оценок 0–10 взвешиваются и переводятся в балл 0–100. Это структурированное мнение редакции по проверенным данным, а не результат лабораторного теста." aside={<button className="outline-button" onClick={() => setWeightsOpen(!weightsOpen)} aria-expanded={weightsOpen}><SlidersHorizontal size={17} /> Настроить веса <ChevronDown className={weightsOpen ? 'rotated' : ''} size={16} /></button>} />
      {weightsOpen && (
        <div className="weights-panel">
          <div className="preset-row"><span>Готовые профили</span>{presets.map(preset => <button key={preset.name} onClick={() => setWeights({ ...preset.weights })}>{preset.name}</button>)}<button onClick={() => setWeights({ ...defaultWeights })}><RotateCcw size={14} /> Исходные</button></div>
          <div className="weights-grid">
            {scoreMeta.map(item => <label key={item.key} className="weight-control"><span><strong>{item.short}</strong><output>{weights[item.key]}</output></span><input type="range" min="0" max="40" step="5" value={weights[item.key]} onChange={e => setWeights({ ...weights, [item.key]: Number(e.target.value) })} /><small>{item.description}</small></label>)}
          </div>
          <p className="local-save-note">Настройки сохраняются только в этом браузере. Сумма весов нормализуется автоматически.</p>
        </div>
      )}
      <div className="ranking-layout">
        <div className="ranking-chart-wrap"><Chart option={option} className="ranking-chart" label="Горизонтальный рейтинг моделей по редакционному баллу от 0 до 100" /></div>
        <div className="podium" aria-label="Первые три места">
          {ranked.slice(0, 3).map((item, index) => <div className="podium-item" key={item.model.id}><span>0{index + 1}</span><ModelLogo model={item.model} /><div><strong>{item.model.shortName}</strong><small>{item.model.company}</small></div><b>{item.score}</b></div>)}
          <p>Лидеры разделены несколькими десятыми. Измените веса — и порядок может измениться: это нормальная чувствительность, а не «объективная истина».</p>
        </div>
      </div>
      <details className="data-details"><summary>Точные значения рейтинга</summary><ol>{ranked.map(item => <li key={item.model.id}><span>{item.model.company} · {item.model.shortName}</span><strong>{item.score}</strong></li>)}</ol></details>
    </section>
  )
}
