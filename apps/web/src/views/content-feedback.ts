import type { ContentState } from './content-loading'

type ContentElements = {
  accountHost: HTMLElement
  sessionPending: HTMLElement
  skeleton: HTMLElement
  feedback: HTMLElement
  illustration: HTMLImageElement
  heading: HTMLElement
  detail: HTMLElement
  announcement: HTMLElement
  retry: HTMLButtonElement
  settingsButton: HTMLButtonElement
  view: HTMLElement
}

export function queryContentElements(container: HTMLElement): ContentElements {
  return {
    accountHost: document.querySelector<HTMLElement>('[data-account-view]')!,
    sessionPending: document.querySelector<HTMLElement>(
      '[data-session-pending]'
    )!,
    skeleton: container.querySelector<HTMLElement>('[data-content-skeleton]')!,
    feedback: container.querySelector<HTMLElement>('[data-content-feedback]')!,
    illustration: container.querySelector<HTMLImageElement>(
      '[data-content-illustration]'
    )!,
    heading: container.querySelector<HTMLElement>('[data-content-heading]')!,
    detail: container.querySelector<HTMLElement>('[data-content-detail]')!,
    announcement: container.querySelector<HTMLElement>(
      '[data-content-announcement]'
    )!,
    retry: container.querySelector<HTMLButtonElement>('[data-content-retry]')!,
    settingsButton: container.querySelector<HTMLButtonElement>(
      '[data-content-settings]'
    )!,
    view: container.querySelector<HTMLElement>('[data-content-view]')!
  }
}

const failureCopy = {
  network: [
    'Соединение прервалось',
    'Проверьте подключение и попробуйте ещё раз.'
  ],
  timeout: [
    'Сервер долго не отвечает',
    'Попробуйте загрузить страницу ещё раз.'
  ],
  server: [
    'Сервис временно недоступен',
    'Попробуйте ещё раз через некоторое время.'
  ],
  'rate-limit': [
    'Слишком много запросов',
    'Подождите немного и попробуйте ещё раз.'
  ],
  unexpected: ['Не удалось открыть раздел', 'Попробуйте загрузить его ещё раз.']
} as const

type FeedbackDescription = {
  title: string
  description: string
  message: string
  showRetry: boolean
  showSettings: boolean
  busy: boolean
}

export function describeContentFeedback(
  state: ContentState,
  context: {
    hasContent: boolean
    partialContent: boolean
    actedInside: boolean
    wasBusy: boolean
  }
): FeedbackDescription {
  const { hasContent, partialContent, actedInside, wasBusy } = context
  const busy =
    state.kind === 'loading' ||
    state.kind === 'retrying' ||
    state.kind === 'paused'
  let title = ''
  let description = ''
  let message = ''
  switch (state.kind) {
    case 'loading':
      if (state.retry && (!hasContent || actedInside)) {
        title = 'Повторяем подключение'
        description = 'Проверяем, доступен ли раздел.'
      }
      if (!title && !hasContent) message = 'Открываем раздел.'
      break
    case 'paused':
      if (!hasContent) message = 'Открываем раздел.'
      break
    case 'ready':
      if (wasBusy) message = 'Раздел загружен.'
      break
    case 'retrying':
      if (!hasContent || !state.manual || actedInside) {
        title = 'Повторим подключение'
        description = state.manual
          ? 'Следующая попытка начнётся автоматически.'
          : 'Сервер попросил подождать перед новым запросом.'
      }
      break
    case 'cooldown':
      title = 'Пауза перед повтором'
      description =
        'Кнопка «Повторить» станет доступна после паузы, которую запросил сервер.'
      break
    case 'offline':
      title = 'Нет подключения к интернету'
      description = hasContent
        ? 'Показаны ранее загруженные данные. Обновим их, когда появится связь.'
        : 'Продолжим загрузку, когда появится связь.'
      break
    case 'error':
      if (hasContent) {
        title = 'Не удалось обновить данные'
        description = partialContent
          ? 'Пока доступны только некоторые карточки.'
          : 'Показаны ранее загруженные данные.'
      } else {
        const [failureTitle, failureDetail] = failureCopy[state.failure]
        title = failureTitle
        description = failureDetail
      }
      break
    case 'login':
      if (state.reason === 'access') {
        title = 'Нет доступа к разделу'
        description = 'Проверьте, что вы вошли в нужный аккаунт.'
      }
      break
  }
  const showRetry =
    state.kind === 'error' || (state.kind === 'retrying' && state.manual)
  const showSettings = state.kind === 'login' && state.reason === 'access'
  return { title, description, message, showRetry, showSettings, busy }
}

export function applyContentFeedback(
  elements: ContentElements,
  state: ContentState,
  feedbackInfo: FeedbackDescription,
  hasContent: boolean,
  actedInside: boolean
) {
  const {
    feedback,
    illustration,
    sessionPending,
    heading,
    detail,
    retry,
    settingsButton,
    view,
    announcement
  } = elements
  const { title, description, message, showRetry, showSettings } = feedbackInfo
  const hidingAction =
    (!showRetry && document.activeElement === retry) ||
    (!showSettings && document.activeElement === settingsButton)
  illustration.hidden =
    hasContent || (state.kind !== 'error' && state.kind !== 'offline')
  feedback.hidden = !title
  sessionPending.hidden = state.kind !== 'loading' || !!title
  heading.textContent = title
  detail.textContent = description
  retry.hidden = !showRetry
  settingsButton.hidden = !showSettings
  if (actedInside && (feedback.hidden || hidingAction)) {
    const target = feedback.hidden ? view.closest('main') : heading
    if (target instanceof HTMLElement) {
      target.tabIndex = -1
      target.focus({ preventScroll: true })
    }
  }
  const status = message || [title, description].filter(Boolean).join('. ')
  if (announcement.textContent !== status) announcement.textContent = status
}
