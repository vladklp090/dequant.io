import { useMemo, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Chart } from './Chart'
import { SectionHeading } from './SectionHeading'
import { independentSnapshot, webDevSnapshot } from '../data/models'
import { useCatalog } from '../context/CatalogContext'
import { useTheme } from '../context/ThemeContext'
import { chartPalette } from '../lib/chartTheme'

type Tab = 'intelligence' | 'api' | 'webdev'

export function ChartsSection() {
  const [tab, setTab] = useState<Tab>('intelligence')
  const { models } = useCatalog()
  const { theme } = useTheme()
  const option = useMemo(() => {
    const colors = chartPalette(false, theme)
    if (tab === 'intelligence') {
      const data = independentSnapshot.flatMap(item => { const model = models.find(candidate => candidate.id === item.id); return model ? [{ ...item, model }] : [] }).sort((a, b) => a.score - b.score)
      return {
        grid: { left: 110, right: 48, top: 18, bottom: 35 },
        xAxis: { type: 'value' as const, min: 50, max: 68, name: 'AA Intelligence Index • ненулевая шкала', nameLocation: 'middle' as const, nameGap: 28, splitLine: { lineStyle: { color: colors.grid, type: 'dashed' as const } }, axisLabel: { color: colors.muted } },
        yAxis: { type: 'category' as const, data: data.map(item => item.model.shortName), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: colors.text, fontWeight: 600 } },
        tooltip: { trigger: 'axis' as const, formatter: (params: unknown) => { const p = (params as { dataIndex: number }[])[0]; const item = data[p.dataIndex]; return `${item.model.company} · ${item.model.shortName}<br/><strong>${item.score}</strong> • AA v4.0` } },
        series: [{ type: 'bar' as const, data: data.map(item => item.score), barWidth: 19, itemStyle: { color: colors.accent }, label: { show: true, position: 'right' as const, color: colors.text, fontWeight: 700 } }],
      }
    }
    if (tab === 'webdev') {
      const data = webDevSnapshot.flatMap(item => { const model = models.find(candidate => candidate.id === item.id); return model ? [{ ...item, model }] : [] }).sort((a, b) => a.score - b.score)
      return {
        grid: { left: 110, right: 60, top: 18, bottom: 35 },
        xAxis: { type: 'value' as const, min: 1680, max: 1840, name: 'Arena Elo • ненулевая шкала', nameLocation: 'middle' as const, nameGap: 28, splitLine: { lineStyle: { color: colors.grid, type: 'dashed' as const } }, axisLabel: { color: colors.muted } },
        yAxis: { type: 'category' as const, data: data.map(item => item.model.shortName), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: colors.text, fontWeight: 600 } },
        tooltip: { trigger: 'axis' as const, formatter: (params: unknown) => { const p = (params as { dataIndex: number }[])[0]; const item = data[p.dataIndex]; return `${item.model.company} · ${item.model.shortName}<br/><strong>${item.score}</strong> • WebDev Elo` } },
        series: [{ type: 'bar' as const, data: data.map(item => item.score), barWidth: 20, itemStyle: { color: colors.secondary }, label: { show: true, position: 'right' as const, color: colors.text, fontWeight: 700 } }],
      }
    }
    const data = models.filter(model => model.api).sort((a, b) => a.api!.output - b.api!.output)
    return {
      legend: { top: 0, right: 0, textStyle: { color: colors.text } },
      grid: { left: 100, right: 38, top: 45, bottom: 42 },
      xAxis: { type: 'log' as const, min: 0.1, max: 60, name: '$ за 1M tokens • логарифмическая шкала', nameLocation: 'middle' as const, nameGap: 30, splitLine: { lineStyle: { color: colors.grid, type: 'dashed' as const } }, axisLabel: { color: colors.muted } },
      yAxis: { type: 'category' as const, data: data.map(model => model.shortName), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: colors.text, fontWeight: 600 } },
      tooltip: { trigger: 'axis' as const, formatter: (params: unknown) => { const p = params as { dataIndex: number; seriesName: string; value: number }[]; const model = data[p[0].dataIndex]; return `<strong>${model.company} · ${model.shortName}</strong><br/>${p.map(item => `${item.seriesName}: $${item.value}`).join('<br/>')}${model.api?.note ? `<br/><small>${model.api.note}</small>` : ''}` } },
      series: [
        { name: 'Input', type: 'bar' as const, data: data.map(model => model.api!.input), itemStyle: { color: colors.accent }, barWidth: 10, label: { show: true, position: 'right' as const, color: colors.text, fontSize: 10, formatter: '${c}' } },
        { name: 'Output', type: 'bar' as const, data: data.map(model => model.api!.output), itemStyle: { color: colors.muted }, barWidth: 10, label: { show: true, position: 'right' as const, color: colors.text, fontSize: 10, formatter: '${c}' } },
      ],
    }
  }, [tab, models, theme])

  return (
    <section className="section section-tinted" id="evidence">
      <SectionHeading index="03" eyebrow="Независимый слой • не редакционный балл" title="Замеры и экономика API" description="Каждый график живёт в собственной системе координат. Нельзя вычитать Arena Elo из Intelligence Index или сравнивать разные версии одного индекса без пересчёта." />
      <div className="chart-tabs" role="tablist" aria-label="Выбор графика">
        <button role="tab" aria-selected={tab === 'intelligence'} className={tab === 'intelligence' ? 'active' : ''} onClick={() => setTab('intelligence')}>Intelligence Index</button>
        <button role="tab" aria-selected={tab === 'api'} className={tab === 'api' ? 'active' : ''} onClick={() => setTab('api')}>Цена API</button>
        <button role="tab" aria-selected={tab === 'webdev'} className={tab === 'webdev' ? 'active' : ''} onClick={() => setTab('webdev')}>WebDev Arena</button>
      </div>
      <div className="evidence-chart-layout">
        <div className="evidence-chart"><Chart option={option} className="main-data-chart" label={tab === 'api' ? 'Сравнение цен API за миллион входных и выходных токенов' : tab === 'intelligence' ? 'Artificial Analysis Intelligence Index для 10 моделей' : 'WebDev Arena Elo для шести моделей'} /></div>
        <aside className="chart-annotation">
          {tab === 'intelligence' && <><span className="mini-label">Срез 11.12.2026 • AA v4.0</span><h3>65 против 62 — не «на 5% умнее»</h3><p>Это взвешенный индекс нескольких тестов, а не вероятность успеха. Для пяти участников сопоставимого значения нет: Meta, Perplexity, Yandex, Сбер и ByteDance не получают выдуманных нулей.</p><a href="https://artificialanalysis.ai/leaderboards/models" target="_blank" rel="noreferrer">Artificial Analysis <ArrowUpRight size={14} /></a></>}
          {tab === 'api' && <><span className="mini-label">USD / 1M tokens • стандартные тарифы</span><h3>Подписка не оплачивает API</h3><p>DeepSeek показан по peak-тарифу. ByteDance — приблизительная релизная конверсия из CNY 6/30, не текущий валютный курс. Meta Wonder Full, Perplexity, Yandex и Сбер исключены: у них нет сопоставимого публичного тарифа выбранной конфигурации.</p><a href="https://openai.com/api/pricing/" target="_blank" rel="noreferrer">Пример официального API-прайса <ArrowUpRight size={14} /></a></>}
          {tab === 'webdev' && <><span className="mini-label">Срез 10–11.12.2026</span><h3>Предпочтение людей, не тест движка</h3><p>WebDev оценивает человеческое предпочтение небольших веб-приложений. Он не доказывает ни корректность большого репозитория, ни компетенцию в Unreal, Unity или Godot.</p><a href="https://www.benchleader.com/benchmarks/lmarena_webdev" target="_blank" rel="noreferrer">Методика и leaderboard <ArrowUpRight size={14} /></a></>}
        </aside>
      </div>
    </section>
  )
}
