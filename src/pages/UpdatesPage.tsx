import { useEffect, useRef, useState } from 'react'
import { Check, Download, Edit3, FileJson, Plus, RefreshCw, RotateCcw, Save, Trash2, Upload, X } from 'lucide-react'
import { PageIntro } from '../components/PageIntro'
import { ModelLogo } from '../components/ModelLogo'
import { useCatalog, type CatalogFeed } from '../context/CatalogContext'
import { defaultWeights, editorialScore, scoreMeta, type AIModel } from '../data/models'

const modalityMeta = [
  ['imageIn', 'Изображения →'], ['videoIn', 'Видео →'], ['audioIn', 'Аудио →'], ['files', 'Файлы'], ['imageOut', 'Изображения ←'], ['videoOut', 'Видео ←'], ['worldOut', '3D / world ←'],
] as const

function emptyModel(): AIModel {
  return {
    id: `new-model-${Date.now()}`, company: '', name: '', shortName: '', access: 'subscription', accessLabel: 'Подписка', plan: '', price: '', monthlyPrice: null,
    context: 'Не раскрыто', fileLimit: 'Не раскрыто', quota: 'Не раскрыто', api: null, aa: null,
    scores: { intelligence: 5, documents: 5, agents: 5, gameDev: 5, multimodal: 5, value: 5, openness: 0 },
    modalities: { imageIn: 0, videoIn: 0, audioIn: 0, files: 0, imageOut: 0, videoOut: 0, worldOut: 0 },
    localTier: 0, localLabel: 'Закрытые веса', localDetail: '', engines: { unreal: 5, unity: 5, godot: 5 }, evidence: 'limited',
    bestFor: '', verdict: '', strengths: [], limitations: [], sources: [],
  }
}
function isModel(value: unknown): value is AIModel {
  const model = value as AIModel
  return Boolean(model && typeof model.id === 'string' && typeof model.company === 'string' && typeof model.name === 'string' && model.scores && model.modalities && model.engines && Array.isArray(model.sources) && Array.isArray(model.strengths) && Array.isArray(model.limitations))
}

export default function UpdatesPage() {
  const { models, setModels, resetCatalog, remoteUrl, setRemoteUrl, autoDaily, setAutoDaily, lastChecked, syncStatus, syncMessage, refreshCatalog } = useCatalog()
  const [feedInput, setFeedInput] = useState(remoteUrl)
  const [draft, setDraft] = useState<AIModel | null>(null)
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const editorRef = useRef<HTMLElement>(null)

  useEffect(() => setFeedInput(remoteUrl), [remoteUrl])
  useEffect(() => { if (draft) editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [draft])

  const openEditor = (model?: AIModel) => {
    setDraft(model ? structuredClone(model) : emptyModel())
    setEditingOriginalId(model?.id ?? null); setFormError(''); setNotice('')
  }
  const saveModel = () => {
    if (!draft) return
    const required = [draft.id, draft.company, draft.name, draft.shortName, draft.plan, draft.price, draft.bestFor, draft.verdict, draft.localDetail]
    if (required.some(value => !value.trim())) { setFormError('Заполните ID, компанию, названия, тариф, цену, сценарий, вывод и локальный статус.'); return }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(draft.id)) { setFormError('ID: только латинские строчные буквы, цифры и дефис.'); return }
    if (models.some(model => model.id === draft.id && model.id !== editingOriginalId)) { setFormError('Такой ID уже существует. Выберите уникальный.'); return }
    if (Object.values(draft.scores).some(value => !Number.isFinite(value) || value < 0 || value > 10) || Object.values(draft.engines).some(value => !Number.isFinite(value) || value < 0 || value > 10)) { setFormError('Оценки должны быть числами от 0 до 10.'); return }
    if (Object.values(draft.modalities).some(value => !Number.isInteger(value) || value < 0 || value > 2)) { setFormError('Модальности принимают только 0, 1 или 2.'); return }
    if (!draft.sources.length || draft.sources.some(source => !source.label.trim() || !/^https?:\/\//.test(source.url))) { setFormError('Добавьте хотя бы один источник в формате «Название | https://…».'); return }
    const next = editingOriginalId ? models.map(model => model.id === editingOriginalId ? draft : model) : [...models, draft]
    setModels(next); setDraft(null); setNotice(`Сохранено: ${draft.shortName}. Балл и все диаграммы пересчитаны автоматически.`)
  }
  const removeModel = (model: AIModel) => {
    if (!window.confirm(`Удалить «${model.name}» из локального каталога? Встроенную версию можно восстановить сбросом.`)) return
    setModels(models.filter(item => item.id !== model.id)); setNotice(`Удалено: ${model.shortName}.`)
  }
  const exportFeed = () => {
    const feed: CatalogFeed = { schemaVersion: 1, verifiedAt: new Date().toISOString(), models }
    const blob = new Blob([JSON.stringify(feed, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'dequant-io-catalog.json'; link.click(); URL.revokeObjectURL(url)
    setNotice('JSON-канал выгружен. Его можно опубликовать на HTTPS-хостинге с разрешённым CORS.')
  }
  const importFeed = async (file: File) => {
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const list = Array.isArray(parsed) ? parsed : (parsed as CatalogFeed)?.models
      if (!Array.isArray(list) || !list.length || !list.every(isModel)) throw new Error('schema')
      const ids = new Set(list.map(model => model.id)); if (ids.size !== list.length) throw new Error('ids')
      setModels(list); setNotice(`Импортировано ${list.length} моделей. Рейтинг пересчитан.`)
    } catch { setNotice('Не удалось импортировать: проверьте схему, обязательные поля и уникальность ID.') }
  }
  const saveFeed = () => {
    if (feedInput && !/^https?:\/\//.test(feedInput)) { setNotice('URL канала должен начинаться с http:// или https://.'); return }
    setRemoteUrl(feedInput.trim()); setNotice(feedInput ? 'Канал сохранён. Теперь доступна ежедневная проверка при открытии сайта.' : 'Внешний канал отключён. Ручная проверка использует встроенный JSON.')
  }

  return <>
    <PageIntro eyebrow="Сопровождение без программирования" title="Каталог обновляется вами, а не обещаниями" description="Редактируйте модели визуально, переносите данные через JSON и подключите проверенный канал. Все таблицы, рекомендации и графики читают один текущий каталог." aside={<button className="primary-link" onClick={() => openEditor()}><Plus size={18} /> Добавить модель</button>} />

    <section className="sync-section section">
      <div className="sync-heading"><div><p className="kicker">Внешний JSON-канал</p><h2>Ежедневная проверка при открытии</h2></div><RefreshCw size={28} /></div>
      <div className="sync-grid">
        <div className="feed-settings"><label><span>HTTPS URL проверенного JSON</span><input type="url" value={feedInput} onChange={event => setFeedInput(event.target.value)} placeholder="https://example.org/dequant-io.json" /></label><div className="feed-buttons"><button className="outline-button" onClick={saveFeed}><Save size={16} /> Сохранить канал</button><button className="primary-link" onClick={async () => { if (feedInput !== remoteUrl) { if (!/^https?:\/\//.test(feedInput)) { setNotice('Сначала укажите корректный URL.'); return } setRemoteUrl(feedInput.trim()) } await refreshCatalog(feedInput.trim() || undefined) }} disabled={syncStatus === 'loading'}><RefreshCw size={16} /> {syncStatus === 'loading' ? 'Проверяем…' : 'Проверить сейчас'}</button></div><label className="daily-toggle"><input type="checkbox" checked={autoDaily} onChange={event => setAutoDaily(event.target.checked)} disabled={!remoteUrl} /><span><strong>Проверять раз в сутки</strong><small>При открытии сайта и раз в час, пока вкладка открыта. Нужен сохранённый внешний URL.</small></span></label></div>
        <div className={`sync-status ${syncStatus}`} aria-live="polite"><span className="mini-label">Состояние</span><strong>{syncStatus === 'loading' ? 'Синхронизация' : syncStatus === 'error' ? 'Ошибка канала' : syncStatus === 'success' ? 'Данные проверены' : 'Встроенный срез'}</strong><p>{syncMessage}</p><small>Последняя успешная проверка: {lastChecked ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastChecked)) : 'ещё не выполнялась'}</small></div>
      </div>
      <div className="automation-truth"><strong>Что сайт не делает</strong><p>Статическая страница не работает фоном сутками, не посещает сайты производителей и не исследует изменения самостоятельно. Для автономного исследования нужен отдельный проверенный сервис, который обновляет JSON. Без внешнего URL автопроверка выключена.</p></div>
    </section>

    <section className="catalog-editor section section-tinted">
      <div className="editor-heading"><div><p className="kicker">Визуальный редактор</p><h2>{models.length} моделей в текущем каталоге</h2><p>Изменения хранятся в localStorage этого браузера и не синхронизируются между устройствами. Экспортируйте резервную копию.</p></div><div className="editor-actions"><button className="outline-button" onClick={exportFeed}><Download size={16} /> Экспорт JSON</button><label className="outline-button file-button"><Upload size={16} /> Импорт JSON<input type="file" accept="application/json,.json" onChange={event => { const file = event.target.files?.[0]; if (file) void importFeed(file); event.target.value = '' }} /></label><button className="text-button danger" onClick={() => { if (window.confirm('Восстановить встроенный каталог? Локальные изменения будут заменены.')) { resetCatalog(); setNotice('Встроенный каталог восстановлен.') } }}><RotateCcw size={15} /> Сбросить</button></div></div>
      {notice && <div className="editor-notice" role="status"><FileJson size={18} />{notice}<button onClick={() => setNotice('')} aria-label="Закрыть уведомление"><X size={15} /></button></div>}
      <div className="editor-model-list">{models.map(model => <article key={model.id}><ModelLogo model={model} /><div><span>{model.company} • {model.accessLabel}</span><h3>{model.name}</h3><small>{model.id}</small></div><strong>{editorialScore(model, defaultWeights)}<small>/100</small></strong><button className="outline-button" onClick={() => openEditor(model)}><Edit3 size={15} /> Изменить</button><button className="icon-button delete-model" onClick={() => removeModel(model)} aria-label={`Удалить ${model.name}`}><Trash2 size={17} /></button></article>)}</div>
      <button className="add-model-row" onClick={() => openEditor()}><Plus size={20} /> Добавить новую модель без кода</button>
    </section>

    {draft && <section className="model-editor" ref={editorRef} aria-labelledby="model-editor-title">
      <div className="model-editor-header"><div><p className="kicker">{editingOriginalId ? 'Редактирование' : 'Новая карточка'}</p><h2 id="model-editor-title">{draft.name || 'Новая модель'}</h2></div><button className="icon-button" onClick={() => setDraft(null)} aria-label="Закрыть редактор"><X size={20} /></button></div>
      <div className="editor-form">
        <fieldset><legend>Идентификация и доступ</legend><div className="form-grid">{([
          ['id', 'Уникальный ID'], ['company', 'Компания'], ['name', 'Полное название'], ['shortName', 'Короткое название'], ['accessLabel', 'Тип доступа'], ['plan', 'Тариф / стек'], ['price', 'Цена текстом'], ['context', 'Контекст'], ['fileLimit', 'Лимит файлов'], ['bestFor', 'Лучше всего для'],
        ] as [keyof AIModel, string][]).map(([key, label]) => <label key={key}><span>{label}</span><input value={String(draft[key] ?? '')} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>)}<label><span>Доступ</span><select value={draft.access} onChange={event => setDraft({ ...draft, access: event.target.value as AIModel['access'] })}><option value="subscription">Подписка</option><option value="free-api">Бесплатно / API</option><option value="regional">Региональный</option></select></label><label><span>Цена, число или пусто</span><input type="number" min="0" step="0.01" value={draft.monthlyPrice ?? ''} onChange={event => setDraft({ ...draft, monthlyPrice: event.target.value === '' ? null : Number(event.target.value) })} /></label></div><label><span>Квоты и условия</span><textarea value={draft.quota} onChange={event => setDraft({ ...draft, quota: event.target.value })} /></label></fieldset>
        <fieldset><legend>Семь критериев • 0–10</legend><div className="score-editor-grid">{scoreMeta.map(item => <label key={item.key}><span>{item.short}<output>{draft.scores[item.key].toFixed(1)}</output></span><input type="range" min="0" max="10" step="0.1" value={draft.scores[item.key]} onChange={event => setDraft({ ...draft, scores: { ...draft.scores, [item.key]: Number(event.target.value) } })} /></label>)}</div><p className="score-preview">Текущий базовый балл: <strong>{editorialScore(draft, defaultWeights)}/100</strong></p></fieldset>
        <fieldset><legend>Game-dev • 0–10</legend><div className="form-grid three">{(['unreal', 'unity', 'godot'] as const).map(key => <label key={key}><span>{key}</span><input type="number" min="0" max="10" step="0.1" value={draft.engines[key]} onChange={event => setDraft({ ...draft, engines: { ...draft.engines, [key]: Number(event.target.value) } })} /></label>)}</div></fieldset>
        <fieldset><legend>Модальности • 0 нет • 1 экосистема • 2 прямой ввод</legend><div className="form-grid modality-editor">{modalityMeta.map(([key, label]) => <label key={key}><span>{label}</span><select value={draft.modalities[key]} onChange={event => setDraft({ ...draft, modalities: { ...draft.modalities, [key]: Number(event.target.value) } })}><option value="0">0 — нет</option><option value="1">1 — экосистема</option><option value="2">2 — прямой ввод</option></select></label>)}</div></fieldset>
        <fieldset><legend>Локальный запуск и API</legend><div className="form-grid three"><label><span>Локальный уровень</span><select value={draft.localTier} onChange={event => setDraft({ ...draft, localTier: Number(event.target.value) as AIModel['localTier'] })}><option value="0">0 — только облако</option><option value="1">1 — анонсировано</option><option value="2">2 — серверный self-host</option><option value="3">3 — меньшая альтернатива</option></select></label><label><span>Локальная метка</span><input value={draft.localLabel} onChange={event => setDraft({ ...draft, localLabel: event.target.value })} /></label><label><span>Доказательность</span><select value={draft.evidence} onChange={event => setDraft({ ...draft, evidence: event.target.value as AIModel['evidence'] })}><option value="high">Сильная</option><option value="medium">Средняя</option><option value="limited">Мало данных</option></select></label><label><span>API input, $/1M</span><input type="number" min="0" step="0.01" value={draft.api?.input ?? ''} onChange={event => setDraft({ ...draft, api: event.target.value === '' ? null : { input: Number(event.target.value), output: draft.api?.output ?? 0, note: draft.api?.note } })} /></label><label><span>API output, $/1M</span><input type="number" min="0" step="0.01" value={draft.api?.output ?? ''} onChange={event => setDraft({ ...draft, api: event.target.value === '' ? null : { input: draft.api?.input ?? 0, output: Number(event.target.value), note: draft.api?.note } })} /></label><label><span>AA index или пусто</span><input type="number" min="0" step="0.1" value={draft.aa ?? ''} onChange={event => setDraft({ ...draft, aa: event.target.value === '' ? null : Number(event.target.value) })} /></label></div><label><span>О локальном запуске</span><textarea value={draft.localDetail} onChange={event => setDraft({ ...draft, localDetail: event.target.value })} /></label></fieldset>
        <fieldset><legend>Редакционный вывод и источники</legend><label><span>Общий вывод</span><textarea value={draft.verdict} onChange={event => setDraft({ ...draft, verdict: event.target.value })} /></label><div className="form-grid"><label><span>Сильные стороны • каждая с новой строки</span><textarea value={draft.strengths.join('\n')} onChange={event => setDraft({ ...draft, strengths: event.target.value.split('\n').filter(Boolean) })} /></label><label><span>Ограничения • каждое с новой строки</span><textarea value={draft.limitations.join('\n')} onChange={event => setDraft({ ...draft, limitations: event.target.value.split('\n').filter(Boolean) })} /></label></div><label><span>Источники • Название | https://… • каждый с новой строки</span><textarea className="sources-textarea" value={draft.sources.map(source => `${source.label} | ${source.url}`).join('\n')} onChange={event => setDraft({ ...draft, sources: event.target.value.split('\n').filter(line => line.includes('|')).map(line => { const [label, ...rest] = line.split('|'); return { label: label.trim(), url: rest.join('|').trim() } }) })} /></label></fieldset>
      </div>
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <div className="editor-savebar"><button className="primary-link" onClick={saveModel}><Check size={18} /> Сохранить и пересчитать</button><button className="outline-button" onClick={() => setDraft(null)}>Отмена</button></div>
    </section>}

    <section className="feed-schema section"><div><p className="kicker">Для внешнего канала</p><h2>Один JSON — весь сайт</h2><p>Экспорт создаёт готовый пример со schemaVersion, verifiedAt и models. Опубликуйте его по постоянному HTTPS URL. Сервер должен разрешать запрос с домена сайта (CORS), иначе браузер сохранит текущие данные и покажет ошибку.</p></div><pre>{`{
  "schemaVersion": 1,
  "verifiedAt": "2026-12-12T12:00:00.000Z",
  "models": [ /* полные карточки AIModel */ ]
}`}</pre></section>
  </>
}
