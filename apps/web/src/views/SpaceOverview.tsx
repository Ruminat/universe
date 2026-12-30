import { Suspense, lazy, useState } from 'react'
import Fold from '../components/Fold'
import { accountStorageKey } from '../lib/private-api'
import { showToast } from '../lib/toast'
import './SpacePage.css'

const AgentSetupDialog = lazy(() =>
  import('../components/AgentSetupDialog').then((mod) => ({
    default: mod.AgentSetupDialog
  }))
)

const ONBOARDING_DISMISSED_KEY = 'universe:onboarding-dismissed'

const capabilities = [
  {
    title: 'Страницы и карточки',
    points: [
      'Сворачиваемые блоки и вложенные подразделы на любой странице',
      'Для каждой карточки можно выбрать иконку и цвет'
    ],
    icon: 'M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V96H40V56ZM40,200V112H216v88Z'
  },
  {
    title: 'Настройка через ИИ-чат',
    points: [
      'Скопируйте промпт и вставьте JSON-ответ ИИ',
      'Создание, обновление и структура за один шаг'
    ],
    icon: 'M197.58,129.06,146,110l-19-51.62a15.92,15.92,0,0,0-29.88,0L78,110l-51.62,19a15.92,15.92,0,0,0,0,29.88L78,178l19,51.62a15.92,15.92,0,0,0,29.88,0L146,178l51.62-19a15.92,15.92,0,0,0,0-29.88ZM137,164.22a8,8,0,0,0-4.74,4.74L112,223.85,91.78,169A8,8,0,0,0,87,164.22L32.15,144,87,123.78A8,8,0,0,0,91.78,119L112,64.15,132.22,119a8,8,0,0,0,4.74,4.74L191.85,144ZM144,40a8,8,0,0,1,8-8h16V16a8,8,0,0,1,16,0V32h16a8,8,0,0,1,0,16H184V64a8,8,0,0,1-16,0V48H152A8,8,0,0,1,144,40ZM248,88a8,8,0,0,1-8,8h-8v8a8,8,0,0,1-16,0V96h-8a8,8,0,0,1,0-16h8V72a8,8,0,0,1,16,0v8h8A8,8,0,0,1,248,88Z'
  },
  {
    title: 'ИИ-агенты (MCP)',
    points: [
      'Подключите Claude Code, Codex или Antigravity',
      'Агент сам читает и дополняет ваши страницы'
    ],
    icon: 'M208,144a15.78,15.78,0,0,1-10.42,14.94l-51.65,19-19,51.61a15.92,15.92,0,0,1-29.88,0L78,178l-51.62-19a15.92,15.92,0,0,1,0-29.88l51.65-19,19-51.61a15.92,15.92,0,0,1,29.88,0l19,51.65,51.61,19A15.78,15.78,0,0,1,208,144ZM152,48h16V64a8,8,0,0,0,16,0V48h16a8,8,0,0,0,0-16H184V16a8,8,0,0,0-16,0V32H152a8,8,0,0,0,0,16Zm88,32h-8V72a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0V96h8a8,8,0,0,0,0-16Z'
  },
  {
    title: 'Flashcards',
    points: [
      'Интервальное повторение языков и терминов',
      'Импорт новых колод через ИИ-чат'
    ],
    icon: 'M184,72H40A16,16,0,0,0,24,88V200a16,16,0,0,0,16,16H184a16,16,0,0,0,16-16V88A16,16,0,0,0,184,72Zm0,128H40V88H184V200ZM232,56V176a8,8,0,0,1-16,0V56H64a8,8,0,0,1,0-16H216A16,16,0,0,1,232,56Z'
  }
] as const

function isOnboardingDismissed() {
  const key = accountStorageKey(ONBOARDING_DISMISSED_KEY)
  if (!key) return false
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function dismissOnboarding() {
  const key = accountStorageKey(ONBOARDING_DISMISSED_KEY)
  if (!key) return
  try {
    localStorage.setItem(key, '1')
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export function OnboardingCard({
  hasFlashcards = false,
  onCreateFlashcards
}: {
  hasFlashcards?: boolean
  onCreateFlashcards?: (() => Promise<void>) | undefined
}) {
  const [dismissed, setDismissed] = useState(isOnboardingDismissed)
  const [creating, setCreating] = useState(false)
  const [agentGuideOpen, setAgentGuideOpen] = useState(false)

  if (dismissed) return null

  async function handleCreateFlashcards() {
    if (!onCreateFlashcards || creating) return
    setCreating(true)
    try {
      await onCreateFlashcards()
    } catch {
      setCreating(false)
      showToast('Не удалось создать страницу Flashcards', { tone: 'error' })
    }
  }

  return (
    <div className='space-onboarding-slot' data-onboarding-slot>
      <Fold
        id='space.onboarding'
        title='Что умеет Universe'
        summary='Страницы, ИИ-чат, MCP и карточки'
        color='orange'
        open={true}
        actions={
          <button
            type='button'
            className='fold-dismiss'
            aria-label='Удалить карточку знакомства'
            title='Удалить карточку'
            onClick={() => {
              dismissOnboarding()
              setDismissed(true)
              showToast('Карточка скрыта')
            }}
          >
            <svg viewBox='0 0 256 256' aria-hidden='true'>
              <path
                d='M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z'
                fill='currentColor'
              />
            </svg>
          </button>
        }
      >
        <div className='space-onboarding-grid'>
          {capabilities.map((item) => (
            <div key={item.title} className='space-onboarding-card'>
              <div className='space-onboarding-card-head'>
                <svg viewBox='0 0 256 256' aria-hidden='true'>
                  <path d={item.icon} fill='currentColor' />
                </svg>
                <h3>{item.title}</h3>
              </div>
              <ul className='space-onboarding-list'>
                {item.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className='space-onboarding-footer'>
          <div className='space-action-row'>
            <button
              type='button'
              className='space-empty-action'
              onClick={() =>
                document.dispatchEvent(new Event('universe:open-ai-setup'))
              }
            >
              Добавить страницы
            </button>
            <button
              type='button'
              className='space-action-secondary'
              onClick={() => setAgentGuideOpen(true)}
            >
              Как подключить агента
            </button>
            {!hasFlashcards && onCreateFlashcards && (
              <button
                type='button'
                className='space-action-secondary'
                disabled={creating}
                onClick={() => void handleCreateFlashcards()}
              >
                {creating ? 'Создаём…' : 'Добавить Flashcards'}
              </button>
            )}
          </div>
        </div>
      </Fold>
      {agentGuideOpen && (
        <Suspense fallback={null}>
          <AgentSetupDialog onClose={() => setAgentGuideOpen(false)} />
        </Suspense>
      )}
    </div>
  )
}

export default function SpaceOverview({
  hasFlashcards = false,
  onCreateFlashcards
}: {
  hasFlashcards?: boolean
  onCreateFlashcards?: (() => Promise<void>) | undefined
}) {
  return (
    <OnboardingCard
      hasFlashcards={hasFlashcards}
      onCreateFlashcards={onCreateFlashcards}
    />
  )
}
