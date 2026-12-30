import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { showToast } from '../lib/toast'
import './AgentSetupDialog.css'

type AgentId = 'claude' | 'codex' | 'antigravity'

interface AgentGuide {
  id: AgentId
  name: string
  steps: readonly string[]
  prompt: (mcpUrl: string) => string
}

const AGENTS: readonly AgentGuide[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    steps: [
      'Откройте Claude Code в терминале.',
      'Скопируйте промпт ниже и отправьте его агенту — он добавит MCP-сервер Universe.',
      'Введите /mcp, выберите universe и подтвердите доступ в браузере.'
    ],
    prompt: (mcpUrl) =>
      `Подключи ко мне MCP-сервер Universe.\nВыполни в терминале команду:\nclaude mcp add --transport http --client-id claude universe ${mcpUrl}\n\nПосле этого подскажи мне выполнить /mcp и выбрать universe для авторизации в браузере. Когда я подтвержу вход, проверь подключение через list_space_pages.`
  },
  {
    id: 'codex',
    name: 'Codex',
    steps: [
      'Откройте Codex в терминале.',
      'Скопируйте промпт ниже и отправьте его агенту — он подключит сервер и запустит вход.',
      'Подтвердите доступ в открывшемся окне браузера.'
    ],
    prompt: (mcpUrl) =>
      `Подключи ко мне MCP-сервер Universe.\nВыполни в терминале:\n1. codex mcp add universe --url ${mcpUrl} --oauth-client-id codex\n2. codex mcp login universe --scopes manage:universe\n\nОткроется браузер для подтверждения доступа. После входа проверь подключение, вызвав list_space_pages.`
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    steps: [
      'Откройте Antigravity в терминале (agy) или приложении.',
      'Скопируйте промпт ниже и отправьте его агенту — он добавит MCP-сервер universe в конфиг.',
      'Подтвердите доступ в браузере и перезапустите сессию, если потребуется.'
    ],
    prompt: (mcpUrl) =>
      `Подключи ко мне MCP-сервер Universe по Streamable HTTP:\n- Имя сервера: universe\n- URL: ${mcpUrl}\n- Авторизация: OAuth (client_id: "antigravity", scope: "manage:universe")\n\nДобавь его в конфигурацию MCP Antigravity, запусти авторизацию в браузере и после подтверждения проверь подключение через list_space_pages.`
  }
]

function resolveMcpUrl() {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return 'https://universe.shrek-labs.dev/mcp'
  }
  return `${window.location.origin}/mcp`
}

export function AgentSetupDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const leadId = useId()
  const [selected, setSelected] = useState<AgentId>('claude')

  const mcpUrl = resolveMcpUrl()
  const agent = AGENTS.find((item) => item.id === selected) ?? AGENTS[0]!
  const promptText = agent.prompt(mcpUrl)

  useLayoutEffect(() => {
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const element = dialog.current
    element?.showModal()
    copyButton.current?.focus({ preventScroll: true })
    return () => {
      if (element?.open) element.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const handleCancel = (event: Event) => {
      event.preventDefault()
      if (element.open) element.close()
      onClose()
    }
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target === element) {
        if (element.open) element.close()
        onClose()
      }
    }
    element.addEventListener('cancel', handleCancel)
    element.addEventListener('click', handleBackdropClick)
    return () => {
      element.removeEventListener('cancel', handleCancel)
      element.removeEventListener('click', handleBackdropClick)
    }
  }, [onClose])

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(promptText)
      showToast(`Промпт для ${agent.name} скопирован`)
    } catch {
      showToast('Не удалось скопировать — выделите текст вручную', {
        tone: 'error'
      })
    }
  }

  return (
    <dialog
      ref={dialog}
      className='agent-setup-dialog'
      aria-labelledby={titleId}
      aria-describedby={leadId}
    >
      <div className='agent-setup-body'>
        <header className='agent-setup-head'>
          <h2 id={titleId}>Как подключить агента</h2>
          <button
            type='button'
            className='agent-setup-close'
            aria-label='Закрыть'
            onClick={onClose}
          >
            <svg viewBox='0 0 256 256' aria-hidden='true'>
              <path
                d='M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z'
                fill='currentColor'
              />
            </svg>
          </button>
        </header>

        <p id={leadId} className='agent-setup-lead'>
          Выберите агента, скопируйте промпт и вставьте его в терминал. Доступ
          всегда можно отозвать в Настройках.
        </p>

        <div className='chips agent-setup-tabs'>
          {AGENTS.map((item) => (
            <button
              key={item.id}
              type='button'
              className='chip'
              aria-pressed={item.id === selected}
              onClick={() => setSelected(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>

        <ol className='agent-setup-steps'>
          {agent.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>

        <div className='agent-setup-prompt'>
          <div className='agent-setup-prompt-head'>
            <span>Промпт для {agent.name}</span>
          </div>
          <pre>{promptText}</pre>
        </div>

        <div className='agent-setup-actions'>
          <button
            ref={copyButton}
            type='button'
            className='agent-setup-btn agent-setup-primary'
            onClick={() => void copyPrompt()}
          >
            <svg viewBox='0 0 16 16' aria-hidden='true'>
              <rect x='5.5' y='5.5' width='8' height='8' rx='1.5' />
              <path d='M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5' />
            </svg>
            Скопировать промпт
          </button>
          <button type='button' className='agent-setup-btn' onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </dialog>
  )
}
