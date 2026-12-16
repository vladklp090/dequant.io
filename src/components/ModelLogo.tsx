import type { AIModel } from '../data/models'

const logoByModelId: Record<string, string> = {
  'openai-astra': 'openai',
  'google-neon': 'gemini',
  'anthropic-fable': 'claude',
  'xai-grok': 'grok',
  'kimi-k31': 'kimi',
  'deepseek-v41': 'deepseek',
  'qwen4-max': 'qwen',
  'mistral-large4': 'mistral',
  'glm-54': 'zhipu',
  'perplexity-sonar': 'perplexity',
  'yandex-alice': 'yandex',
  'sber-gigachat4': 'sber',
  'bytedance-seed21': 'doubao',
  'meta-wonder': 'meta',
  'minimax-m4': 'minimax',
}

function RobotFallback() {
  return <svg className="model-logo-robot" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M24 8v5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="24" cy="6" r="2.4" fill="currentColor" />
    <rect x="8" y="13" width="32" height="26" rx="9" stroke="currentColor" strokeWidth="2.4" />
    <circle cx="17" cy="23" r="2.9" fill="currentColor" />
    <circle cx="31" cy="23" r="2.9" fill="currentColor" />
    <rect x="13" y="29.5" width="22" height="6.5" rx="2.4" stroke="currentColor" strokeWidth="2" />
    <path d="M18.5 29.8v6M24 29.8v6M29.5 29.8v6" stroke="currentColor" strokeWidth="1.5" />
  </svg>
}

export function ModelLogo({ model, className = '' }: { model: Pick<AIModel, 'id' | 'company'>; className?: string }) {
  const logo = logoByModelId[model.id]
  return (
    <span className={`model-logo ${className}`} aria-hidden="true">
      {logo ? <img
        src={`${import.meta.env.BASE_URL}logos/${logo}.svg`}
        alt=""
        width="48"
        height="48"
        loading="lazy"
        decoding="async"
      /> : <span className="model-logo-fallback"><RobotFallback /></span>}
    </span>
  )
}
