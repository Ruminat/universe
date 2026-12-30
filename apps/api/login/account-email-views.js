import {
  canResumeDelivery,
  deliveryWaitSeconds
} from './account-email-delivery.js'

export function queryEmailCodeElements(root) {
  const emailForm = root.querySelector('#email-form')
  const heading = root.querySelector('#page-title')
  return {
    root,
    emailForm,
    codeForm: root.querySelector('#code-form'),
    inviteRequired: root.querySelector('#invite-required'),
    inviteRequiredText: root.querySelector('#invite-required-text'),
    inviteRequiredEmail: root.querySelector('#invite-required-email'),
    inviteChangeEmail: root.querySelector('#invite-change-email'),
    googleLogin: root.querySelector('#google-login'),
    googleLoginButton: root.querySelector('#google-login-button'),
    email: root.querySelector('#email'),
    code: root.querySelector('#code'),
    again: root.querySelector('#again'),
    change: root.querySelector('#change-email'),
    retryConfirmation: root.querySelector('#retry-confirmation'),
    submit: emailForm.querySelector('button'),
    status: root.querySelector('#status'),
    heading,
    emailTitle: heading.textContent,
    description: root.querySelector('#login-description')
  }
}

export function createSessionLoader() {
  const indicator = document.createElement('span')
  indicator.className = 'session-loader'
  const label = document.createElement('span')
  label.className = 'session-loader-label'
  label.textContent = 'Проверяем сессию'
  indicator.append(label)
  return indicator
}

export function syncEmailCodeControls(
  ui,
  {
    step,
    busy,
    isLocalAdmin,
    delivery,
    recoveringDelivery,
    hasConfirmation,
    now
  }
) {
  const wait = deliveryWaitSeconds(delivery, now)
  const canResume = step === 'email' && canResumeDelivery(delivery, now)
  ui.submit.textContent =
    step === 'sending'
      ? 'Отправляем код…'
      : canResume
        ? 'Ввести код из письма'
        : 'Получить код'
  if (isLocalAdmin) ui.submit.textContent = busy ? 'Входим…' : 'Войти'
  ui.submit.disabled = busy || (wait > 0 && !canResume)
  ui.email.readOnly = busy
  ui.code.readOnly = busy || recoveringDelivery
  ui.change.disabled = busy
  ui.again.disabled = busy || wait > 0
  ui.retryConfirmation.disabled = busy
  ui.retryConfirmation.hidden = !hasConfirmation
  ui.again.textContent =
    step === 'resending'
      ? 'Отправляем код…'
      : wait
        ? 'Новый код через ' + wait + ' с'
        : recoveringDelivery
          ? 'Повторить запрос кода'
          : 'Отправить новый код'
  const untilExpiry =
    delivery?.expiresAt === undefined
      ? undefined
      : Math.max(0, delivery.expiresAt - now)
  if (step === 'code' && untilExpiry === 0 && !ui.status.textContent)
    ui.status.textContent = 'Срок действия кода истёк. Запросите новый код.'
  return { wait, untilExpiry }
}

export function showCodeView(ui, recipient) {
  ui.code.value = ''
  ui.code.removeAttribute('aria-invalid')
  ui.emailForm.hidden = true
  ui.codeForm.hidden = false
  if (ui.inviteRequired) ui.inviteRequired.hidden = true
  ui.code.after(ui.status)
  ui.heading.textContent = 'Код из письма'
  ui.description.hidden = true
  ui.root.querySelector('#recipient').textContent =
    'Введите 6 цифр из письма для ' + recipient
}

export function showInviteRequiredView(ui, requestedEmail) {
  ui.code.value = ''
  ui.emailForm.hidden = true
  ui.codeForm.hidden = true
  if (!ui.inviteRequired) return
  ui.heading.textContent = 'Доступ по приглашению'
  ui.description.hidden = true
  if (requestedEmail) {
    ui.inviteRequiredEmail.textContent = requestedEmail
    ui.inviteRequiredText.replaceChildren(
      'Вход в Universe открыт по приглашению. Запрос доступа для ',
      ui.inviteRequiredEmail,
      ' отправлен администратору.'
    )
  } else {
    ui.inviteRequiredEmail.textContent = ''
    ui.inviteRequiredText.textContent =
      'Вход в Universe открыт по приглашению. Запрос доступа отправлен администратору.'
  }
  ui.inviteRequired.hidden = false
  ui.status.textContent = ''
  ui.inviteChangeEmail.focus()
}

export function showEmailFormView(ui) {
  ui.code.value = ''
  ui.emailForm.hidden = false
  ui.codeForm.hidden = true
  if (ui.inviteRequired) ui.inviteRequired.hidden = true
  ui.emailForm.append(ui.status)
  ui.heading.textContent = ui.emailTitle
  ui.description.hidden = false
  ui.status.textContent = ''
}
