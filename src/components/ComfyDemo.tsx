import { useEffect, useMemo, useState } from 'react'
import { Check, CirclePlay, RotateCcw, WandSparkles, X } from 'lucide-react'

type PortType = 'MODEL' | 'CLIP' | 'VAE' | 'CONDITIONING' | 'LATENT' | 'IMAGE'
interface Port { id: string; label: string; type: PortType }
interface NodeSpec { id: string; title: string; subtitle: string; x: number; y: number; inputs: Port[]; outputs: Port[] }
interface Connection { id: string; fromNode: string; fromPort: string; toNode: string; toPort: string; type: PortType }
interface Pending { node: string; port: string; type: PortType }

const nodes: NodeSpec[] = [
  { id: 'checkpoint', title: 'Load Checkpoint', subtitle: 'ckpt_name.safetensors', x: 28, y: 80, inputs: [], outputs: [{ id: 'model', label: 'MODEL', type: 'MODEL' }, { id: 'clip', label: 'CLIP', type: 'CLIP' }, { id: 'vae', label: 'VAE', type: 'VAE' }] },
  { id: 'positive', title: 'CLIP Text Encode', subtitle: 'positive prompt', x: 248, y: 18, inputs: [{ id: 'clip', label: 'clip', type: 'CLIP' }], outputs: [{ id: 'conditioning', label: 'CONDITIONING', type: 'CONDITIONING' }] },
  { id: 'negative', title: 'CLIP Text Encode', subtitle: 'negative prompt', x: 248, y: 190, inputs: [{ id: 'clip', label: 'clip', type: 'CLIP' }], outputs: [{ id: 'conditioning', label: 'CONDITIONING', type: 'CONDITIONING' }] },
  { id: 'empty', title: 'Empty Latent Image', subtitle: '512 × 512 • batch 1', x: 248, y: 362, inputs: [], outputs: [{ id: 'latent', label: 'LATENT', type: 'LATENT' }] },
  { id: 'sampler', title: 'KSampler', subtitle: 'euler • normal • seed 42', x: 478, y: 105, inputs: [{ id: 'model', label: 'model', type: 'MODEL' }, { id: 'positive', label: 'positive', type: 'CONDITIONING' }, { id: 'negative', label: 'negative', type: 'CONDITIONING' }, { id: 'latent', label: 'latent_image', type: 'LATENT' }], outputs: [{ id: 'latent', label: 'LATENT', type: 'LATENT' }] },
  { id: 'decode', title: 'VAE Decode', subtitle: 'latent → pixels', x: 710, y: 36, inputs: [{ id: 'samples', label: 'samples', type: 'LATENT' }, { id: 'vae', label: 'vae', type: 'VAE' }], outputs: [{ id: 'image', label: 'IMAGE', type: 'IMAGE' }] },
  { id: 'save', title: 'Save Image', subtitle: 'filename_prefix', x: 710, y: 300, inputs: [{ id: 'images', label: 'images', type: 'IMAGE' }], outputs: [] },
]
const executionOrder = ['checkpoint', 'positive', 'negative', 'empty', 'sampler', 'decode', 'save']
const autoConnections: Connection[] = [
  { id: 'c1', fromNode: 'checkpoint', fromPort: 'model', toNode: 'sampler', toPort: 'model', type: 'MODEL' },
  { id: 'c2', fromNode: 'checkpoint', fromPort: 'clip', toNode: 'positive', toPort: 'clip', type: 'CLIP' },
  { id: 'c3', fromNode: 'checkpoint', fromPort: 'clip', toNode: 'negative', toPort: 'clip', type: 'CLIP' },
  { id: 'c4', fromNode: 'positive', fromPort: 'conditioning', toNode: 'sampler', toPort: 'positive', type: 'CONDITIONING' },
  { id: 'c5', fromNode: 'negative', fromPort: 'conditioning', toNode: 'sampler', toPort: 'negative', type: 'CONDITIONING' },
  { id: 'c6', fromNode: 'empty', fromPort: 'latent', toNode: 'sampler', toPort: 'latent', type: 'LATENT' },
  { id: 'c7', fromNode: 'sampler', fromPort: 'latent', toNode: 'decode', toPort: 'samples', type: 'LATENT' },
  { id: 'c8', fromNode: 'checkpoint', fromPort: 'vae', toNode: 'decode', toPort: 'vae', type: 'VAE' },
  { id: 'c9', fromNode: 'decode', fromPort: 'image', toNode: 'save', toPort: 'images', type: 'IMAGE' },
]
const nodeById = (id: string) => nodes.find(node => node.id === id)!
const portPosition = (nodeId: string, portId: string, output: boolean) => {
  const node = nodeById(nodeId)
  const ports = output ? node.outputs : node.inputs
  const index = ports.findIndex(port => port.id === portId)
  return { x: node.x + (output ? 184 : 0), y: node.y + 66 + index * 44 }
}

export function ComfyDemo() {
  const [connections, setConnections] = useState<Connection[]>([])
  const [pending, setPending] = useState<Pending | null>(null)
  const [message, setMessage] = useState('Нажмите на выход ноды, затем на совместимый вход другой ноды.')
  const [prompt, setPrompt] = useState('a quiet snowy observatory, editorial illustration')
  const [steps, setSteps] = useState(24)
  const [executionIndex, setExecutionIndex] = useState(-1)
  const isRunning = executionIndex >= 0 && executionIndex < executionOrder.length
  const isDone = executionIndex === executionOrder.length
  const runningNode = isRunning ? executionOrder[executionIndex] : null
  const statusMessage = isDone ? 'Граф выполнен: топология корректна. Изображение не генерировалось — это симуляция.' : isRunning ? `Выполняется: ${nodeById(executionOrder[executionIndex]).title}. Симуляция без генерации изображения.` : message

  const missing = useMemo(() => nodes.flatMap(node => node.inputs.filter(input => !connections.some(link => link.toNode === node.id && link.toPort === input.id)).map(input => `${node.title}: ${input.label}`)), [connections])

  useEffect(() => {
    if (executionIndex < 0 || executionIndex >= executionOrder.length) return
    const timer = window.setTimeout(() => setExecutionIndex(index => index + 1), 520)
    return () => window.clearTimeout(timer)
  }, [executionIndex])

  const chooseOutput = (node: NodeSpec, port: Port) => {
    if (isRunning) return
    setPending({ node: node.id, port: port.id, type: port.type })
    setMessage(`Выбран выход ${port.type}. Теперь выберите вход того же типа.`)
  }
  const chooseInput = (node: NodeSpec, port: Port) => {
    if (!pending || isRunning) { setMessage('Сначала выберите выход с правой стороны ноды.'); return }
    if (pending.type !== port.type) { setMessage(`Несовместимые типы: ${pending.type} → ${port.type}. Связь не создана.`); return }
    if (pending.node === node.id) { setMessage('В этой учебной топологии ноду нельзя соединить с самой собой.'); return }
    const next = connections.filter(link => !(link.toNode === node.id && link.toPort === port.id))
    next.push({ id: `c-${pending.node}.${pending.port}-${node.id}.${port.id}`, fromNode: pending.node, fromPort: pending.port, toNode: node.id, toPort: port.id, type: port.type })
    setConnections(next); setPending(null); setExecutionIndex(-1); setMessage(`Связь ${port.type} создана. Осталось обязательных входов: ${nodes.flatMap(item => item.inputs).length - new Set(next.map(link => `${link.toNode}.${link.toPort}`)).size}.`)
  }
  const reset = () => { setConnections([]); setPending(null); setExecutionIndex(-1); setMessage('Граф очищен. Соедините выход и вход одного типа или используйте автоподключение.') }
  const autoWire = () => { setConnections(autoConnections); setPending(null); setExecutionIndex(-1); setMessage('Все 9 связей созданы. Можно запустить проверку графа.') }
  const run = () => {
    if (missing.length) { setMessage(`Граф не готов. Не подключено: ${missing.join(', ')}.`); return }
    setExecutionIndex(0); setMessage(`Запуск симуляции: ${steps} шагов sampler, prompt «${prompt.slice(0, 48)}${prompt.length > 48 ? '…' : ''}».`)
  }

  return <div className="comfy-demo">
    <div className="demo-disclosure"><CirclePlay size={21} /><p><strong>Учебная симуляция, не нейросетевая генерация.</strong> Тренажёр проверяет типы и полноту связей, затем показывает порядок выполнения нод.</p></div>
    <div className="demo-toolbar"><button className="outline-button" onClick={autoWire} disabled={isRunning}><WandSparkles size={16} /> Автоподключить</button><button className="outline-button" onClick={reset} disabled={isRunning}><RotateCcw size={16} /> Сбросить</button><button className="primary-link" onClick={run} disabled={isRunning}><CirclePlay size={17} /> {isRunning ? 'Выполняется…' : isDone ? 'Запустить снова' : 'Проверить и запустить'}</button></div>
    <div className="node-canvas-scroll" tabIndex={0} aria-label="Поле графа. На узком экране прокручивается горизонтально.">
      <div className="node-canvas">
        <svg className="connection-layer" width="930" height="520" aria-hidden="true">
          {connections.map(link => { const from = portPosition(link.fromNode, link.fromPort, true); const to = portPosition(link.toNode, link.toPort, false); const bend = Math.max(45, Math.abs(to.x - from.x) * .42); return <path key={link.id} className={`wire wire-${link.type.toLowerCase()}`} d={`M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`} /> })}
        </svg>
        {nodes.map(node => {
          const portCount = Math.max(node.inputs.length, node.outputs.length)
          const done = executionIndex > executionOrder.indexOf(node.id) && executionOrder.includes(node.id)
          return <article key={node.id} className={`graph-node ${runningNode === node.id ? 'running' : ''} ${done ? 'done' : ''}`} style={{ left: node.x, top: node.y, minHeight: Math.max(120, 76 + portCount * 44) }}>
            <header><strong>{node.title}</strong>{done && <Check size={15} />}</header><small>{node.subtitle}</small>
            <div className="node-inputs">{node.inputs.map((port, index) => <button key={port.id} style={{ top: 52 + index * 44 }} onClick={() => chooseInput(node, port)} disabled={isRunning} aria-label={`Вход ${port.label}, тип ${port.type}, нода ${node.title}`}><i className={`port port-${port.type.toLowerCase()}`} /><span>{port.label}</span></button>)}</div>
            <div className="node-outputs">{node.outputs.map((port, index) => <button key={port.id} className={pending?.node === node.id && pending.port === port.id ? 'pending' : ''} style={{ top: 52 + index * 44 }} onClick={() => chooseOutput(node, port)} disabled={isRunning} aria-label={`Выход ${port.label}, тип ${port.type}, нода ${node.title}`}><span>{port.label}</span><i className={`port port-${port.type.toLowerCase()}`} /></button>)}</div>
          </article>
        })}
      </div>
    </div>
    <div className="demo-status" aria-live="polite"><span className={missing.length ? 'status-dot warning' : 'status-dot'} />{statusMessage}</div>
    <div className="demo-bottom">
      <div className="demo-parameters"><label><span>Положительный prompt</span><textarea value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={240} disabled={isRunning} /></label><label><span>Steps <output>{steps}</output></span><input type="range" min="1" max="50" value={steps} onChange={event => setSteps(Number(event.target.value))} disabled={isRunning} /></label></div>
      <div className="connection-inspector"><span className="mini-label">Связи • {connections.length}/9</span>{connections.length ? <ul>{connections.map(link => <li key={link.id}><span>{nodeById(link.fromNode).title} → {nodeById(link.toNode).title}<small>{link.type}</small></span><button onClick={() => { setConnections(current => current.filter(item => item.id !== link.id)); setExecutionIndex(-1) }} disabled={isRunning} aria-label={`Удалить связь ${nodeById(link.fromNode).title} и ${nodeById(link.toNode).title}`}><X size={14} /></button></li>)}</ul> : <p>Пока пусто. Начните с MODEL у Load Checkpoint.</p>}</div>
    </div>
    <div className="execution-track" aria-label="Порядок выполнения">{executionOrder.map((id, index) => <span key={id} className={index < executionIndex ? 'done' : index === executionIndex ? 'active' : ''}>{index < executionIndex ? <Check size={13} /> : index + 1}{nodeById(id).title}</span>)}</div>
  </div>
}
