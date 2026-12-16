import { useMemo, useState } from 'react'
import { ArrowUpRight, Bug, Code2, Gamepad2, Play, RefreshCw, ScanSearch, TestTube2 } from 'lucide-react'
import { Chart } from './Chart'
import { SectionHeading } from './SectionHeading'
import { useCatalog } from '../context/CatalogContext'

type Engine = 'unreal' | 'unity' | 'godot'
const engineInfo = {
  unreal: {
    name: 'Unreal Engine 5.9', label: 'Официальный экспериментальный MCP',
    text: 'Unreal MCP работает с actors, Blueprints, materials, Niagara, Sequencer, profiling и automation tests. Assistant panel поддерживает Claude Code, Codex, Cursor и других клиентов.',
    caveat: 'Security: локальный Unreal MCP server не имеет authentication. Не открывайте его недоверенным локальным процессам и страницам localhost.',
    url: 'https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor', source: 'Epic: Unreal MCP',
  },
  unity: {
    name: 'Unity AI Gateway', label: 'Официальный managed gateway',
    text: 'AI Gateway подключает Claude Code, Cursor CLI, Codex CLI и Gemini CLI к GameObjects, scenes, prefabs, генерации кода и debugging через MCP. Нужны eligible Unity subscription и assigned seat.',
    caveat: 'Старый in-editor MCP server deprecated; рекомендуемый путь — Unity CLI и AI Gateway, а не архивные инструкции из community-репозиториев.',
    url: 'https://docs.unity3d.com/Packages/com.unity.ai.assistant@2.21/manual/integration/ai-gateway-get-started.html', source: 'Unity: AI Gateway',
  },
  godot: {
    name: 'Godot', label: 'Community MCP / addons',
    text: 'Текстовые .gd и .tscn, лёгкий CLI и быстрый запуск удобны для агента. Но интеграции создаются сообществом: официальный MCP от разработчиков движка не подтверждён.',
    caveat: 'Generic MCP compatibility не равна официальной поддержке. Проверяйте конкретный addon, права доступа и сохранение тестированного проекта.',
    url: 'https://godotengine.org/', source: 'Godot: официальный сайт',
  },
}

const workflow = [
  { icon: Code2, title: 'Код', text: 'C++ / C# / GDScript' },
  { icon: Gamepad2, title: 'Сцена', text: 'Actors, prefabs, nodes' },
  { icon: Play, title: 'Запуск', text: 'Editor и CLI' },
  { icon: Bug, title: 'Ошибки', text: 'Logs и stack trace' },
  { icon: ScanSearch, title: 'Проверка', text: 'Screenshot / video' },
  { icon: TestTube2, title: 'Тест', text: 'Automation + итерация' },
]

export function GameDevSection() {
  const [engine, setEngine] = useState<Engine>('unreal')
  const { models } = useCatalog()
  const sorted = useMemo(() => [...models].sort((a, b) => b.engines[engine] - a.engines[engine]), [engine, models])
  const chartData = sorted.slice(0, 8).reverse()
  const option = useMemo(() => ({
    grid: { left: 105, right: 42, top: 12, bottom: 30 },
    xAxis: { type: 'value' as const, min: 6, max: 10, splitLine: { lineStyle: { color: '#363e40', type: 'dashed' as const } }, axisLabel: { color: '#d6d6d6' } },
    yAxis: { type: 'category' as const, data: chartData.map(model => model.shortName), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: '#f5f5f5', fontWeight: 600 } },
    tooltip: { trigger: 'axis' as const, formatter: (params: unknown) => { const p = (params as { dataIndex: number }[])[0]; const model = chartData[p.dataIndex]; return `${model.company} · ${model.shortName}<br/><strong>${model.engines[engine].toFixed(1)}</strong>/10 • редакционная оценка` } },
    series: [{ type: 'bar' as const, data: chartData.map(model => model.engines[engine]), barWidth: 19, itemStyle: { color: '#ff7b7b' }, label: { show: true, position: 'right' as const, formatter: (p: unknown) => Number((p as { value: unknown }).value).toFixed(1), color: '#f5f5f5', fontWeight: 700 } }],
  }), [chartData, engine])
  const info = engineInfo[engine]

  return (
    <section className="section section-dark" id="gamedev">
      <SectionHeading index="05" eyebrow="Unreal • Unity • Godot" title="Игры проверяются запуском" description="Не оцениваем красивый фрагмент кода как готовую игру. Балл учитывает полный рабочий цикл, официальные интеграции, визуальный feedback и сохранённый протестированный проект." />
      <div className="workflow-strip">{workflow.map((step, index) => <div key={step.title} className="workflow-step"><span>{String(index + 1).padStart(2, '0')}</span><step.icon size={21} /><strong>{step.title}</strong><small>{step.text}</small>{index < workflow.length - 1 && <RefreshCw className="workflow-arrow" size={14} />}</div>)}</div>
      <div className="engine-tabs" role="tablist" aria-label="Игровой движок">{(Object.keys(engineInfo) as Engine[]).map(key => <button key={key} role="tab" aria-selected={engine === key} className={engine === key ? 'active' : ''} onClick={() => setEngine(key)}>{key === 'unreal' ? 'Unreal' : key === 'unity' ? 'Unity' : 'Godot'}</button>)}</div>
      <div className="engine-layout">
        <div className="engine-chart"><Chart option={option} className="game-chart" label={`Редакционный рейтинг восьми моделей для ${info.name}`} /></div>
        <div className="engine-copy"><span className="mini-label">{info.label}</span><h3>{info.name}</h3><p>{info.text}</p><div className="engine-caveat">{info.caveat}</div><a href={info.url} target="_blank" rel="noreferrer">{info.source}<ArrowUpRight size={14} /></a></div>
      </div>
      <div className="horizontal-scroll dark-scroll" tabIndex={0} aria-label="Полная таблица оценок по игровым движкам">
        <table className="engine-table"><thead><tr><th>Модель</th><th className={engine === 'unreal' ? 'active-column' : ''}>Unreal</th><th className={engine === 'unity' ? 'active-column' : ''}>Unity</th><th className={engine === 'godot' ? 'active-column' : ''}>Godot</th><th>Главная оговорка</th></tr></thead><tbody>{sorted.map(model => <tr key={model.id}><th>{model.company} · {model.shortName}</th><td className={engine === 'unreal' ? 'active-column' : ''}>{model.engines.unreal.toFixed(1)}</td><td className={engine === 'unity' ? 'active-column' : ''}>{model.engines.unity.toFixed(1)}</td><td className={engine === 'godot' ? 'active-column' : ''}>{model.engines.godot.toFixed(1)}</td><td>{model.modalities.worldOut ? 'World output — отдельный продукт' : 'Код сцены ≠ прямой 3D-выход'}</td></tr>)}</tbody></table>
      </div>
      <p className="dark-footnote">Оценки движков — редакционные, 0–10. Это не результаты единого автоматического game-dev бенчмарка; такого общего протокола для всех стеков не существует.</p>
    </section>
  )
}
