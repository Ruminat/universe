import { loginDestination, readResult, report } from './account-session.js'

function renderGrantRow(grantTemplate, grant, busy, onRevoke, options) {
  const row = grantTemplate.content.firstElementChild.cloneNode(true)
  const fullAccess = grant.scope === 'manage:universe'
  const read = grant.scope === 'read:universe'
  const travel = grant.scope === 'read:travel'
  const term =
    fullAccess || travel || read
      ? 'До отключения'
      : 'До ' +
        new Date(grant.expiresAt * 1000).toLocaleString('ru', {
          dateStyle: 'long',
          timeStyle: 'short'
        })
  row.querySelector('strong').textContent = fullAccess
    ? 'Все разделы Universe'
    : travel
      ? 'ChatGPT · Чтение поездок'
      : read
        ? 'ChatGPT · Чтение всех разделов'
        : 'Разбор документов'
  row.querySelector('.grant-term').textContent = term
  const button = row.querySelector('button')
  button.disabled = busy
  button.setAttribute(
    'aria-label',
    fullAccess
      ? 'Отключить доступ ко всем разделам'
      : travel
        ? 'Отключить ChatGPT от поездок'
        : read
          ? 'Отключить ChatGPT от всех разделов'
          : 'Отключить доступ к разбору документов · ' + term
  )
  button.addEventListener(
    'click',
    () =>
      onRevoke(
        '/api/v1/agents/' + encodeURIComponent(grant.id),
        'Доступ отключён.'
      ),
    options
  )
  return row
}

function probeAndroidDownload(root, signal) {
  const download = root.querySelector('#app-download')
  const link = download.querySelector('a')
  void fetch(link.href, {
    method: 'HEAD',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])
  })
    .then((response) => {
      if (
        !signal.aborted &&
        response.ok &&
        response.headers
          .get('Content-Type')
          ?.split(';')[0]
          .trim()
          .toLowerCase() === 'application/vnd.android.package-archive'
      )
        download.hidden = false
    })
    .catch(() => {})
}

export function mountSettings(
  root,
  account,
  request,
  onLogout,
  signal,
  onBusyChange
) {
  const status = root.querySelector('#status')
  const options = { signal }
  let busy = false
  const session = root.querySelector('#session')
  const accountEmail = root.querySelector('#account-email')
  const returnLink = session.querySelector('.settings-back')
  const codex = root.querySelector('#codex-connections')
  const codexStatus = root.querySelector('#codex-status')
  const retryConnections = root.querySelector('#retry-connections')
  const grantList = root.querySelector('#codex-grants')
  const grantTemplate = root.querySelector('#codex-grant')
  const revokeAll = root.querySelector('#revoke-all-connections')
  const codexHeading = root.querySelector('#codex-heading')
  let loadingConnections = false

  function setBusy(value) {
    busy = value
    onBusyChange?.(value)
    for (const button of session.querySelectorAll('button')) {
      if (button !== retryConnections)
        button.disabled = value || button.dataset.unavailable === 'true'
    }
    const inviteEmail = session.querySelector('#invite-email')
    if (inviteEmail) inviteEmail.readOnly = value
  }

  async function run(section, action, message, busyButton) {
    if (busy || signal.aborted) return
    if (busyButton) {
      // Keep a wrapped result's space until this action has its own result.
      section.style.minHeight = section.getBoundingClientRect().height + 'px'
      busyButton.setAttribute('aria-busy', 'true')
    }
    setBusy(true)
    if (status.parentElement !== section) section.append(status)
    status.textContent = message
    try {
      await action(status)
    } catch (error) {
      if (!signal.aborted) status.textContent = report(error)
    } finally {
      if (busyButton) {
        section.style.removeProperty('min-height')
        busyButton.removeAttribute('aria-busy')
      }
      if (!signal.aborted) setBusy(false)
    }
  }

  const call = async (path, init) => {
    const response = await request(path, {
      ...init,
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)])
    })
    const result = await readResult(response)
    signal.throwIfAborted()
    return result
  }

  async function connections() {
    if (loadingConnections || signal.aborted) return
    loadingConnections = true
    codexStatus.textContent = 'Загружаем подключения…'
    retryConnections.hidden = true
    revokeAll.hidden = true
    grantList.replaceChildren()
    let grants
    try {
      grants = await call('/api/v1/oauth/connections')
      if (!Array.isArray(grants)) throw new Error('Invalid connection list')
    } catch {
      if (signal.aborted) return
      codexStatus.textContent = 'Не удалось загрузить подключения.'
      retryConnections.hidden = false
      return
    } finally {
      loadingConnections = false
    }
    codexStatus.textContent = grants.length ? '' : 'Нет активных подключений.'
    for (const grant of grants) {
      grantList.append(
        renderGrantRow(grantTemplate, grant, busy, revokeConnection, options)
      )
    }
    revokeAll.hidden = grants.length < 2
  }

  function revokeConnection(path, message) {
    codexHeading.focus({ preventScroll: true })
    void run(
      codex,
      async () => {
        await call(path, { method: 'DELETE' })
        status.textContent = message
        await connections()
      },
      'Отключаем доступ…'
    )
  }

  revokeAll.addEventListener(
    'click',
    () =>
      revokeConnection(
        '/api/v1/oauth/connections',
        'Все подключения MCP отключены.'
      ),
    options
  )
  retryConnections.addEventListener(
    'click',
    () => {
      codexHeading.focus({ preventScroll: true })
      void connections()
    },
    options
  )

  if (account.email) {
    accountEmail.textContent = account.email
    accountEmail.hidden = false
  }
  returnLink.href = loginDestination(location.hash, location.origin).href
  session.hidden = false

  if (account.admin) {
    const admin = session.querySelector('#admin-settings')
    admin.hidden = false
    void import('./admin.js')
      .then(({ mountAdminSettings }) => {
        if (!signal.aborted)
          mountAdminSettings(
            admin,
            account.canInvite,
            call,
            run,
            () => busy,
            signal
          )
      })
      .catch(() => {
        if (!signal.aborted)
          admin.querySelector('[data-admin-status]').textContent =
            'Не удалось открыть управление доступом. Обновите страницу.'
      })
  }

  if (!account.userId || account.legacyOwner) probeAndroidDownload(root, signal)

  for (const action of ['logout', 'logout-all']) {
    root
      .querySelector('#' + action)
      .addEventListener(
        'click',
        (event) =>
          void run(
            event.currentTarget.closest('section'),
            () => onLogout(action),
            'Завершаем сеанс…'
          ),
        options
      )
  }

  if (account.userId) {
    codex.hidden = false
    void connections()
  }
}
