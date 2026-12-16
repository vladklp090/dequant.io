import { useMemo, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { benchmarks, listOnlineModels, modelTasks, type ModelTask, type OnlineSnapshot } from '../data/onlineModels'

const pageSize = 12
const formatNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

export function OnlineModelList({ snapshot, task, query, loading }: {
  snapshot: OnlineSnapshot
  task: ModelTask | 'all'
  query: string
  loading: boolean
}) {
  const [limit, setLimit] = useState(pageSize)
  const visible = useMemo(() => {
    const models = listOnlineModels(snapshot).filter(model =>
      (task === 'all' || model.tasks.includes(task)) &&
      (!query || `${model.id} ${model.tasks.map(item => modelTasks[item]).join(' ')}`.toLowerCase().includes(query)),
    )
    const benchmark = benchmarks.find(item => item.task === task)
    if (!benchmark) return models
    const rank = (model: (typeof models)[number]) =>
      model.results.find(result => result.dataset === benchmark.dataset)?.rank ?? Number.MAX_SAFE_INTEGER
    return models.sort((a, b) => rank(a) - rank(b))
  }, [snapshot, task, query])

  return <>
    <p className="online-model-count" aria-live="polite">
      {visible.length ? `Найдено в онлайн-каталоге: ${visible.length}` : loading ? 'Загружаем данные…' : 'По этим условиям моделей в онлайн-каталоге пока нет.'}
    </p>
    <div className="online-model-grid">
      {visible.slice(0, limit).map(model => {
        const [owner, name] = model.id.split('/')
        return <article className="online-model-card" key={model.id}>
          <div className="online-model-tags">{model.tasks.map(item => <span key={item}>{modelTasks[item]}</span>)}</div>
          <p className="online-model-owner">{owner}</p>
          <h3><a href={`https://huggingface.co/${model.id}`} target="_blank" rel="noreferrer">{name}<ArrowUpRight size={16} aria-hidden="true" /></a></h3>
          {model.results.length ? <ul className="online-model-results">
            {model.results.map(result => <li key={result.dataset}>
              <a href={`https://huggingface.co/datasets/${result.dataset}`} target="_blank" rel="noreferrer">{result.name}</a>
              <strong>{formatNumber.format(result.value)}% · №{result.rank}</strong>
              <small>{result.verified ? 'Подтверждён в Hub' : 'Без независимой проверки в Hub'}</small>
            </li>)}
          </ul> : <p className="online-model-note">Карточка Hugging Face Hub</p>}
        </article>
      })}
    </div>
    {visible.length > limit && <button className="outline-button online-model-more" onClick={() => setLimit(size => size + pageSize)}>Показать ещё</button>}
  </>
}
