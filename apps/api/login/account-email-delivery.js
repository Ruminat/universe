const emailDeliveryKey = 'universe:email-delivery'

const googleErrorMessages = {
  cancelled: 'Вход через Google отменён.',
  no_access: 'Для этой почты доступ к Universe не открыт.',
  unverified_email: 'Почта в аккаунте Google не подтверждена.',
  session_limit: 'Слишком много сессий. Выйдите на другом устройстве.',
  state: 'Сеанс входа через Google истёк. Попробуйте ещё раз.',
  failed: 'Не удалось войти через Google. Попробуйте ещё раз.'
}

export function emailKey(value) {
  return value.replace(/@.*$/, (domain) => domain.toLowerCase())
}

export function isSameRecipient(session, recipient) {
  return (
    typeof session.email === 'string' &&
    (session.legacyOwner || !session.userId
      ? session.email.toLowerCase() === recipient.toLowerCase()
      : emailKey(session.email) === emailKey(recipient))
  )
}

export function isActiveDelivery(delivery, now = Date.now()) {
  return Boolean(
    delivery?.challenge &&
    (delivery.expiresAt === undefined || delivery.expiresAt > now)
  )
}

export function canResumeDelivery(delivery, now = Date.now()) {
  return Boolean(
    delivery?.rememberUntil > now && isActiveDelivery(delivery, now)
  )
}

export function deliveryWaitSeconds(delivery, now = Date.now()) {
  return Math.max(0, Math.ceil(((delivery?.resendAt ?? 0) - now) / 1000))
}

export function deliveryFromResponse(result, now = Date.now()) {
  return {
    challenge: result.challenge,
    resendAt: Number.isFinite(result.resendAfterSeconds)
      ? now + result.resendAfterSeconds * 1000
      : undefined,
    expiresAt: Number.isFinite(result.expiresInSeconds)
      ? now + result.expiresInSeconds * 1000
      : undefined,
    rememberUntil: now + 10 * 60_000
  }
}

export async function emailRequestFailure(response) {
  const delay = Number(response.headers.get('Retry-After'))
  const retryAt = delay > 0 ? Date.now() + delay * 1000 : undefined
  const isText = response.headers.get('Content-Type')?.startsWith('text/plain')
  const isDeliveryFailure = response.headers.has('X-Universe-Email-Delivery')
  if (isText && isDeliveryFailure)
    return { message: (await response.text()).trim(), retryAt, uncertain: true }

  if (response.status >= 500)
    return {
      message: 'Сервер временно недоступен. Повторите запрос кода.',
      retryAt,
      uncertain: true
    }
  const message =
    response.status === 429
      ? 'Подождите перед повторной отправкой.'
      : isText
        ? (await response.text()).trim()
        : ''
  return {
    message: message || 'Не удалось запросить код. Попробуйте ещё раз.',
    retryAt,
    uncertain: false
  }
}

export function rememberedEmailDelivery() {
  try {
    const delivery = JSON.parse(sessionStorage.getItem(emailDeliveryKey))
    const rememberUntil = delivery?.rememberUntil ?? delivery?.expiresAt
    if (
      typeof delivery?.recipient === 'string' &&
      Number.isFinite(rememberUntil) &&
      rememberUntil > Date.now() &&
      (delivery.recovering || typeof delivery.challenge === 'string')
    )
      return { ...delivery, rememberUntil }
  } catch {}
  rememberEmailDelivery()
}

export function rememberEmailDelivery(delivery) {
  try {
    if (delivery)
      sessionStorage.setItem(emailDeliveryKey, JSON.stringify(delivery))
    else sessionStorage.removeItem(emailDeliveryKey)
  } catch {}
}

export function consumeGoogleError() {
  const hash = location.hash
  if (!hash) return undefined
  const params = new URLSearchParams(hash.slice(1))
  const code = params.get('google-error')
  if (!code) return undefined
  params.delete('google-error')
  const rest = params.toString()
  history.replaceState(
    null,
    '',
    location.pathname + location.search + (rest ? '#' + rest : '')
  )
  return googleErrorMessages[code] || googleErrorMessages.failed
}

export function consumeInviteRequired() {
  const hash = location.hash
  if (!hash) return undefined
  const params = new URLSearchParams(hash.slice(1))
  if (params.get('invite-required') !== '1') return undefined
  const email = params.get('email') || ''
  params.delete('invite-required')
  params.delete('email')
  const rest = params.toString()
  history.replaceState(
    null,
    '',
    location.pathname + location.search + (rest ? '#' + rest : '')
  )
  return { email }
}
