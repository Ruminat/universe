import {
  canResumeDelivery,
  consumeGoogleError,
  consumeInviteRequired,
  deliveryFromResponse,
  emailKey,
  emailRequestFailure,
  isActiveDelivery,
  isSameRecipient,
  rememberEmailDelivery,
  rememberedEmailDelivery
} from './account-email-delivery.js'
import {
  createSessionLoader,
  queryEmailCodeElements,
  showCodeView,
  showEmailFormView,
  showInviteRequiredView,
  syncEmailCodeControls
} from './account-email-views.js'
import {
  googleStartHref,
  isConnectionError,
  loginRequest,
  postLogin,
  readResult,
  report,
  watchTabSignIn
} from './account-session.js'

export function mountEmailCode(
  root,
  onVerified,
  signal,
  notice,
  localAdminEmail,
  googleEnabled = false
) {
  const ui = queryEmailCodeElements(root)
  if (ui.googleLogin && ui.googleLoginButton) {
    ui.googleLogin.hidden = !googleEnabled
    if (googleEnabled) ui.googleLoginButton.href = googleStartHref()
  }
  if (localAdminEmail)
    ui.description.textContent =
      'Для входа в тестовый аккаунт введите ' + localAdminEmail + '.'

  let step = 'email'
  const deliveries = new Map()
  let recipient = ''
  let timer
  let confirmation
  let recoveringDelivery = false

  const address = () =>
    ui.emailForm.hidden ? recipient : ui.email.value.trim()
  const isLocalAdmin = (value) =>
    Boolean(localAdminEmail && value.toLowerCase() === localAdminEmail)
  const deliveryKey = () => emailKey(address())
  const activeDelivery = () => {
    const delivery = deliveries.get(deliveryKey())
    return isActiveDelivery(delivery) ? delivery : undefined
  }
  const busy = () =>
    ['sending', 'resending', 'verifying', 'verified'].includes(step)

  function controls() {
    window.clearTimeout(timer)
    const { wait, untilExpiry } = syncEmailCodeControls(ui, {
      step,
      busy: busy(),
      isLocalAdmin: isLocalAdmin(address()),
      delivery: deliveries.get(deliveryKey()),
      recoveringDelivery,
      hasConfirmation: Boolean(confirmation),
      now: Date.now()
    })
    if (!signal.aborted && (wait || untilExpiry > 0))
      timer = window.setTimeout(
        controls,
        wait
          ? Math.min(1000, untilExpiry > 0 ? untilExpiry : 1000)
          : untilExpiry
      )
  }

  function showCode(targetAddress) {
    recipient = targetAddress
    step = 'code'
    confirmation = undefined
    showCodeView(ui, recipient)
    const delivery = deliveries.get(deliveryKey())
    recoveringDelivery = Boolean(delivery?.recovering)
    if (delivery) rememberEmailDelivery({ ...delivery, recipient })
    controls()
    if (recoveringDelivery) {
      if (!ui.status.textContent)
        ui.status.textContent =
          'Повторите запрос, чтобы проверить отправку кода.'
      if (!ui.again.disabled) ui.again.focus()
    } else ui.code.focus()
  }

  function restoreAfterSendFailure(
    previous,
    key,
    target,
    delivery,
    { message, retryAt, uncertain }
  ) {
    step = previous
    if (previous === 'code' && (uncertain || recoveringDelivery)) {
      const recovery = {
        recovering: true,
        resendAt: retryAt,
        rememberUntil: Date.now() + 10 * 60_000
      }
      deliveries.set(key, recovery)
      rememberEmailDelivery({ ...recovery, recipient: target })
      ui.code.value = ''
      ui.code.removeAttribute('aria-invalid')
      recoveringDelivery = true
      confirmation = undefined
    } else if (retryAt) {
      const limited = { ...delivery, resendAt: retryAt }
      deliveries.set(key, limited)
      if (previous === 'code' && limited.challenge)
        rememberEmailDelivery({ ...limited, recipient: target })
    }
    ui.status.textContent = message
    controls()
    if (previous === 'code' && recoveringDelivery && !ui.again.disabled)
      ui.again.focus()
  }

  async function send() {
    if (busy()) return
    const target = address()
    const local = isLocalAdmin(target)
    const key = deliveryKey()
    const delivery = deliveries.get(key)
    if (step === 'email' && canResumeDelivery(delivery) && !local) {
      ui.status.textContent = ''
      showCode(target)
      return
    }
    if (!local && delivery && Date.now() < delivery.resendAt) return
    const previous = step
    step = previous === 'email' ? 'sending' : 'resending'
    ui.status.textContent = local ? 'Входим…' : 'Отправляем код…'
    controls()
    try {
      const response = await postLogin(
        local ? 'preview' : 'request',
        { email: target },
        signal
      )
      if (signal.aborted) return
      if (!response.ok) {
        const failure = await emailRequestFailure(response)
        if (!signal.aborted)
          restoreAfterSendFailure(previous, key, target, delivery, failure)
        return
      }
      if (local) {
        recipient = target
        await confirmSession('accepted')
        return
      }
      const result = await response.json().catch(() => undefined)
      if (signal.aborted) return
      if (typeof result?.challenge !== 'string' || !result.challenge)
        throw new Error(
          'Не удалось подтвердить отправку. Повторите запрос кода.'
        )
      deliveries.set(key, deliveryFromResponse(result))
      ui.status.textContent = ''
      showCode(target)
    } catch (error) {
      if (!signal.aborted)
        restoreAfterSendFailure(previous, key, target, delivery, {
          message: report(error),
          uncertain: true
        })
    }
  }

  function verificationFailed(message, invalid = false) {
    step = ui.emailForm.hidden ? 'code' : 'email'
    ui.code.value = ''
    if (invalid) ui.code.setAttribute('aria-invalid', 'true')
    ui.status.textContent = message
    controls()
    const input = ui.emailForm.hidden ? ui.code : ui.email
    input.focus()
  }

  async function confirmSession(verification) {
    confirmation = undefined
    step = 'verifying'
    ui.status.replaceChildren(createSessionLoader())
    controls()
    try {
      const response = await loginRequest('session', signal)
      const session =
        response.status === 401
          ? { authenticated: false }
          : await readResult(response)
      if (signal.aborted) return
      if (typeof session?.authenticated !== 'boolean')
        throw new Error('Не удалось проверить сессию.')
      if (session.authenticated && isSameRecipient(session, recipient)) {
        step = 'verified'
        rememberEmailDelivery()
        await onVerified(session)
      } else if (session.authenticated) {
        verificationFailed(
          'В браузере уже открыт другой аккаунт Universe. Выйдите из него в другой вкладке и повторите вход.'
        )
      } else {
        verificationFailed(
          verification === 'accepted'
            ? 'Сессия не сохранилась. Проверьте, разрешены ли cookies для Universe, и запросите новый код.'
            : 'Не удалось подтвердить вход. Повторите ввод. Если код уже использован, запросите новый.'
        )
      }
    } catch {
      if (signal.aborted) return
      confirmation = verification
      verificationFailed('Не удалось проверить сессию. Повторите проверку.')
    }
  }

  async function verify() {
    if (
      step !== 'code' ||
      recoveringDelivery ||
      !/^[0-9]{6}$/.test(ui.code.value)
    )
      return
    const delivery = activeDelivery()
    if (!delivery) {
      ui.code.value = ''
      ui.status.textContent = 'Срок действия кода истёк. Запросите новый код.'
      return
    }
    confirmation = undefined
    step = 'verifying'
    ui.status.textContent = 'Проверяем код…'
    ui.code.removeAttribute('aria-invalid')
    controls()
    let response
    try {
      response = await postLogin(
        'verify',
        { challenge: delivery.challenge, code: ui.code.value },
        signal
      )
    } catch (error) {
      if (signal.aborted) return
      if (isConnectionError(error)) await confirmSession('uncertain')
      else verificationFailed(report(error))
      return
    }
    if (signal.aborted) return
    if (response.ok || response.status >= 500) {
      await confirmSession(response.ok ? 'accepted' : 'uncertain')
      return
    }
    if (
      response.status === 403 &&
      response.headers.get('Content-Type')?.includes('application/json')
    ) {
      const data = await response.json().catch(() => undefined)
      if (signal.aborted) return
      if (data?.inviteRequired) {
        deliveries.delete(deliveryKey())
        showInviteRequired(
          typeof data.email === 'string' ? data.email : recipient
        )
        return
      }
      verificationFailed('Для этой почты доступ к Universe не открыт.')
      return
    }
    try {
      await readResult(response)
    } catch (error) {
      if (!signal.aborted)
        verificationFailed(report(error), response.status === 401)
    }
  }

  function showInviteRequired(requestedEmail) {
    step = 'invite-required'
    recoveringDelivery = false
    confirmation = undefined
    rememberEmailDelivery()
    showInviteRequiredView(ui, requestedEmail)
    controls()
  }

  function showEmailForm() {
    if (busy()) return
    step = 'email'
    recoveringDelivery = false
    confirmation = undefined
    rememberEmailDelivery()
    showEmailFormView(ui)
    controls()
    ui.email.focus()
  }

  const options = { signal }
  ui.emailForm.addEventListener(
    'submit',
    (event) => {
      event.preventDefault()
      void send()
    },
    options
  )
  ui.codeForm.addEventListener(
    'submit',
    (event) => {
      event.preventDefault()
      void verify()
    },
    options
  )
  ui.code.addEventListener(
    'input',
    () => {
      if (step !== 'code' || recoveringDelivery) return
      confirmation = undefined
      ui.code.value = ui.code.value.replace(/[^0-9]/g, '')
      ui.code.removeAttribute('aria-invalid')
      ui.status.textContent = ''
      controls()
      if (ui.code.value.length > 6) {
        ui.status.textContent = 'Введите только 6 цифр кода.'
        return
      }
      void verify()
    },
    options
  )
  ui.again.addEventListener('click', () => void send(), options)
  ui.retryConfirmation.addEventListener(
    'click',
    () => {
      if (confirmation && !busy()) void confirmSession(confirmation)
    },
    options
  )
  ui.change.addEventListener('click', showEmailForm, options)
  if (ui.inviteChangeEmail)
    ui.inviteChangeEmail.addEventListener('click', showEmailForm, options)
  ui.email.addEventListener('input', controls, options)
  signal.addEventListener('abort', () => window.clearTimeout(timer), {
    once: true
  })

  watchTabSignIn(
    signal,
    () => step === 'email' && !ui.email.value.trim() && !signal.aborted,
    async (account) => {
      step = 'verified'
      controls()
      try {
        await onVerified(account, true)
      } catch {
        if (signal.aborted || step !== 'verified') return
        step = 'email'
        ui.status.textContent = 'Не удалось открыть сессию. Повторите вход.'
        controls()
      }
    }
  )

  const inviteNotice = consumeInviteRequired()
  if (inviteNotice) {
    showInviteRequired(inviteNotice.email)
    return
  }
  const restored = notice ? undefined : rememberedEmailDelivery()
  if (restored) {
    ui.email.value = restored.recipient
    deliveries.set(emailKey(restored.recipient), restored)
    showCode(restored.recipient)
    return
  }
  ui.emailForm.append(ui.status)
  ui.emailForm.hidden = false
  const googleError = consumeGoogleError()
  if (googleError) {
    ui.status.textContent = googleError
  } else if (notice) {
    ui.email.value = notice.email || ''
    ui.status.textContent =
      'Аккаунт в браузере изменился. Войдите с нужной почтой.'
  }
  controls()
  ui.email.focus()
}
