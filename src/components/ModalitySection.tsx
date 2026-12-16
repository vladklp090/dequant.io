import { Box, FileText, Image, Layers3 } from 'lucide-react'
import { SectionHeading } from './SectionHeading'
import { useCatalog } from '../context/CatalogContext'

const columns = [
  { key: 'imageIn', label: 'Изображения', group: 'Вход' },
  { key: 'videoIn', label: 'Видео', group: 'Вход' },
  { key: 'audioIn', label: 'Аудио', group: 'Вход' },
  { key: 'files', label: 'PDF / файлы', group: 'Вход' },
  { key: 'imageOut', label: 'Изображения', group: 'Выход' },
  { key: 'videoOut', label: 'Видео', group: 'Выход' },
  { key: 'worldOut', label: '3D / world', group: 'Выход' },
] as const

function ModalityCell({ value }: { value: number }) {
  return <td><span className={`modality-value level-${value}`} aria-label={value === 2 ? 'Нативно у модели или стека' : value === 1 ? 'Через отдельный продукт' : 'Не подтверждено'}>{value === 2 ? '●' : value === 1 ? '◐' : '—'}</span></td>
}

export function ModalitySection() {
  const { models } = useCatalog()
  return (
    <section className="section" id="modalities">
      <SectionHeading index="04" eyebrow="Вход ≠ выход • модель ≠ экосистема" title="Карта мультимодальности" description="Понимает видео — не значит генерирует видео. Создаёт Three.js-код — не значит возвращает GLB. Отдельные медиапродукты отмечены полузакрашенной точкой." />
      <div className="modality-legend"><span><i className="level-2">●</i> Нативно у модели / стека</span><span><i className="level-1">◐</i> Отдельный продукт экосистемы</span><span><i>—</i> Не подтверждено</span></div>
      <div className="horizontal-scroll" tabIndex={0} aria-label="Таблица модальностей, доступна горизонтальная прокрутка">
        <table className="modality-table">
          <thead><tr><th rowSpan={2}>Модель</th><th colSpan={4}>Понимание / вход</th><th colSpan={3}>Генерация / выход</th></tr><tr>{columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
          <tbody>{models.map(model => <tr key={model.id}><th><span>{model.company}</span><strong>{model.shortName}</strong></th>{columns.map(column => <ModalityCell key={column.key} value={model.modalities[column.key]} />)}</tr>)}</tbody>
        </table>
      </div>
      <div className="concept-grid">
        <article><FileText size={22} /><h3>Документ — это не только файл</h3><p>Важны PDF-vision, OCR, таблицы, ссылки на страницы и частота загрузок. Контекст API не равен контексту чата; 40 МБ файла не равно числу загрузок в неделю.</p></article>
        <article><Layers3 size={22} /><h3>Продукт усиливает модель</h3><p>Sora, Nano Banana, Alice Art или MiniMax video — отдельные компоненты. Их выход нельзя представлять как нативный токен-выход текстовой flagship-модели.</p></article>
        <article><Box size={22} /><h3>Прямой 3D-выход почти не встречается</h3><p>Большинство участников создают код, сцену или shader. World output у Google отмечен только как отдельная plan-specific возможность, а не универсальный GLB-экспорт.</p></article>
      </div>
      <div className="image-note"><Image size={18} /><p><strong>Доказательный статус важнее числа иконок.</strong> Если производитель заявляет workflow, но независимого теста нет, карточка получает более низкую evidence confidence, а не фиктивную «победу».</p></div>
    </section>
  )
}
