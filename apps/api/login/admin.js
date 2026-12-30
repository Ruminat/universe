const allowlistPath = '/api/v1/admin/allowlist'
const accessRequestsPath = '/api/v1/admin/access-requests'
const accessRequestsLimit = 10
const requestBody = (method, email) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email })
})

function formatRequestMeta(entry) {
  const source = entry.provider === 'google' ? 'Google' : 'Почта'
  const date = new Date(entry.requestedAt * 1000).toLocaleString('ru', {
    dateStyle: 'medium',
    timeStyle: 'short'
  })
  return source + ' · ' + date
}

export function mountAdminSettings(
  section,
  canInvite,
  call,
  run,
  isBusy,
  signal
) {
  const status = section.querySelector('[data-admin-status]')
  const options = { signal }
  const template = document.createElement('template')
  template.innerHTML = `
    <div class="admin-invitations">
      <form class="settings-panel" id="invite-form" hidden>
        <label for="invite-email">Почта нового пользователя</label>
        <input id="invite-email" type="email" placeholder="name@example.com" maxlength="254" required>
        <button type="submit">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="9" cy="8" r="3"></circle>
            <path d="M3 20v-2a6 6 0 0 1 12 0v2m1-10h6m-3-3v6"></path>
          </svg>
          Разрешить вход
        </button>
      </form>
      <div id="access-requests-section" hidden>
        <h3 id="access-requests-heading" tabindex="-1">Запросы доступа</h3>
        <div class="settings-panel access-requests-panel">
          <div class="access-requests-toolbar">
            <label class="sr-only" for="access-requests-search">Поиск по почте</label>
            <input id="access-requests-search" type="search" placeholder="Поиск по почте" maxlength="254" autocomplete="off">
          </div>
          <p class="access-requests-status" data-requests-status role="status"></p>
          <button class="settings-row" type="button" data-requests-retry hidden>Повторить загрузку запросов</button>
          <ul id="access-requests-list" aria-labelledby="access-requests-heading" role="list" hidden></ul>
          <div class="access-requests-pager" data-requests-pager hidden>
            <span class="grant-term" data-requests-summary></span>
            <div class="access-requests-pager-buttons">
              <button type="button" data-requests-prev>Назад</button>
              <button type="button" data-requests-next>Дальше</button>
            </div>
          </div>
        </div>
      </div>
      <div>
        <h3 id="allowlist-heading" tabindex="-1">Белый список</h3>
        <ul class="settings-panel" id="login-allowlist" aria-labelledby="allowlist-heading" role="list" hidden></ul>
        <button class="settings-row" type="button" data-allowlist-retry hidden>Повторить загрузку списка</button>
      </div>
    </div>`
  status.before(template.content)
  const feedbackSlot = document.createElement('div')
  feedbackSlot.className = 'admin-feedback'
  status.after(feedbackSlot)
  const form = section.querySelector('#invite-form')
  const email = section.querySelector('#invite-email')
  const list = section.querySelector('#login-allowlist')
  const heading = section.querySelector('#allowlist-heading')
  const retry = section.querySelector('[data-allowlist-retry]')
  let listRevision = 0
  form.hidden = !canInvite
  email.readOnly = isBusy()
  form.querySelector('button').disabled = isBusy()

  let rows = new Map()
  function createRow(entry) {
    const row = document.createElement('li')
    row.className = 'grant-row login-access-row'
    const details = document.createElement('div')
    details.className = 'grant-details'
    const address = document.createElement('strong')
    address.textContent = entry.email
    const state = document.createElement('span')
    state.className = 'grant-term'
    state.textContent =
      entry.expiresAt === null
        ? 'Доступ активирован'
        : 'Приглашение до ' +
          new Date(entry.expiresAt * 1000).toLocaleString('ru')
    details.append(address, state)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = 'Удалить'
    remove.title = remove.textContent
    remove.setAttribute('aria-label', 'Удалить из белого списка ' + entry.email)
    remove.disabled = isBusy()
    remove.addEventListener(
      'click',
      () => {
        if (
          entry.expiresAt === null &&
          !window.confirm(
            'Закрыть доступ для ' + entry.email + ' и завершить все сеансы?'
          )
        )
          return
        heading.focus({ preventScroll: true })
        void run(
          feedbackSlot,
          async (feedback) => {
            await call(allowlistPath, requestBody('DELETE', entry.email))
            await loadAllowlist(entry.email)
            feedback.textContent = 'Адрес удалён из белого списка.'
          },
          'Удаляем адрес…',
          remove
        )
      },
      options
    )
    row.append(details, remove)
    return row
  }

  function renderAllowlist(entries) {
    const updated = new Map()
    for (const entry of entries) {
      const existing = rows.get(entry.email)
      if (existing && existing.expiresAt === entry.expiresAt) {
        updated.set(entry.email, existing)
      } else {
        updated.set(entry.email, {
          expiresAt: entry.expiresAt,
          row: createRow(entry)
        })
      }
    }
    for (const [entryEmail, existing] of rows) {
      if (updated.get(entryEmail) !== existing) existing.row.remove()
    }
    rows = updated
    let next = list.firstElementChild
    for (const { row } of rows.values()) {
      if (row === next) next = next.nextElementSibling
      else list.insertBefore(row, next)
    }
    list.hidden = !rows.size
    status.textContent = rows.size ? '' : 'Белый список пуст.'
  }

  async function loadAllowlist(deletedEmail) {
    const revision = ++listRevision
    list.setAttribute('aria-busy', 'true')
    try {
      const entries = await call(allowlistPath)
      if (revision !== listRevision) return
      renderAllowlist(entries)
      retry.hidden = true
      return true
    } catch {
      if (signal.aborted || revision !== listRevision) return
      // The deletion already succeeded, even if refreshing the other rows failed.
      rows.get(deletedEmail)?.row.remove()
      rows.delete(deletedEmail)
      list.hidden = !rows.size
      status.textContent = 'Не удалось загрузить белый список.'
      retry.hidden = false
    } finally {
      if (revision === listRevision) list.removeAttribute('aria-busy')
    }
  }

  const refreshRequests = canInvite
    ? mountAccessRequests(
        section,
        feedbackSlot,
        call,
        run,
        isBusy,
        loadAllowlist,
        signal
      )
    : undefined

  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault()
      void run(
        feedbackSlot,
        async (feedback) => {
          const result = await call(
            '/api/login/invite',
            requestBody('POST', email.value)
          )
          const [refreshed] = await Promise.all([
            loadAllowlist(),
            refreshRequests?.()
          ])
          form.reset()
          // The expiry is also shown in the refreshed row.
          feedback.textContent = refreshed
            ? 'Вход разрешён. Передай ссылку на вход.'
            : 'Вход разрешён до ' +
              new Date(result.expires).toLocaleString('ru') +
              '. Передай ссылку на вход.'
        },
        'Отправляем приглашение…',
        form.querySelector('button')
      )
    },
    options
  )
  retry.addEventListener(
    'click',
    () => {
      if (list.hasAttribute('aria-busy')) return
      heading.focus({ preventScroll: true })
      status.textContent = 'Загружаем белый список…'
      void loadAllowlist()
    },
    options
  )
  status.textContent = 'Загружаем белый список…'
  void loadAllowlist()
}

function mountAccessRequests(
  section,
  feedbackSlot,
  call,
  run,
  isBusy,
  loadAllowlist,
  signal
) {
  const options = { signal }
  const container = section.querySelector('#access-requests-section')
  const heading = section.querySelector('#access-requests-heading')
  const search = section.querySelector('#access-requests-search')
  const status = section.querySelector('[data-requests-status]')
  const retry = section.querySelector('[data-requests-retry]')
  const list = section.querySelector('#access-requests-list')
  const pager = section.querySelector('[data-requests-pager]')
  const summary = section.querySelector('[data-requests-summary]')
  const prev = section.querySelector('[data-requests-prev]')
  const next = section.querySelector('[data-requests-next]')
  container.hidden = false

  let offset = 0
  let query = ''
  let revision = 0
  let searchTimer

  function updatePager(page) {
    if (!page.total) {
      pager.hidden = true
      return
    }
    const start = page.offset + 1
    const end = page.offset + page.items.length
    summary.textContent = start + '–' + end + ' из ' + page.total
    const prevUnavailable = page.offset === 0
    const nextUnavailable = !page.hasMore
    prev.dataset.unavailable = String(prevUnavailable)
    next.dataset.unavailable = String(nextUnavailable)
    prev.disabled = isBusy() || prevUnavailable
    next.disabled = isBusy() || nextUnavailable
    pager.hidden = false
  }

  function createRequestRow(entry) {
    const row = document.createElement('li')
    row.className = 'grant-row access-request-row'
    const details = document.createElement('div')
    details.className = 'grant-details'
    const address = document.createElement('strong')
    address.textContent = entry.email
    const meta = document.createElement('span')
    meta.className = 'grant-term'
    meta.textContent = formatRequestMeta(entry)
    details.append(address, meta)

    const actions = document.createElement('div')
    actions.className = 'access-request-actions'

    const allow = document.createElement('button')
    allow.type = 'button'
    allow.className = 'access-request-allow'
    allow.textContent = 'Разрешить'
    allow.setAttribute('aria-label', 'Разрешить вход для ' + entry.email)
    allow.disabled = isBusy()
    allow.addEventListener(
      'click',
      () => {
        heading.focus({ preventScroll: true })
        void run(
          feedbackSlot,
          async (feedback) => {
            await call('/api/login/invite', requestBody('POST', entry.email))
            await Promise.all([loadRequests(), loadAllowlist()])
            feedback.textContent = 'Вход разрешён для ' + entry.email + '.'
          },
          'Разрешаем вход…',
          allow
        )
      },
      options
    )

    const dismiss = document.createElement('button')
    dismiss.type = 'button'
    dismiss.textContent = 'Отклонить'
    dismiss.setAttribute('aria-label', 'Отклонить запрос ' + entry.email)
    dismiss.disabled = isBusy()
    dismiss.addEventListener(
      'click',
      () => {
        heading.focus({ preventScroll: true })
        void run(
          feedbackSlot,
          async (feedback) => {
            await call(accessRequestsPath, requestBody('DELETE', entry.email))
            await loadRequests()
            feedback.textContent = 'Запрос отклонён.'
          },
          'Отклоняем запрос…',
          dismiss
        )
      },
      options
    )

    actions.append(allow, dismiss)
    row.append(details, actions)
    return row
  }

  async function loadRequests() {
    const current = ++revision
    list.setAttribute('aria-busy', 'true')
    const params = new URLSearchParams({
      limit: String(accessRequestsLimit),
      offset: String(offset)
    })
    if (query) params.set('q', query)
    try {
      const page = await call(accessRequestsPath + '?' + params.toString())
      if (signal.aborted || current !== revision) return
      if (page.items.length === 0 && offset > 0 && page.total > 0) {
        offset = Math.max(0, offset - accessRequestsLimit)
        return loadRequests()
      }
      list.replaceChildren(...page.items.map(createRequestRow))
      list.hidden = page.items.length === 0
      status.textContent = page.items.length
        ? ''
        : query
          ? 'По запросу ничего не найдено.'
          : 'Запросов доступа нет.'
      retry.hidden = true
      updatePager(page)
      return true
    } catch {
      if (signal.aborted || current !== revision) return
      list.hidden = true
      pager.hidden = true
      status.textContent = 'Не удалось загрузить запросы доступа.'
      retry.hidden = false
    } finally {
      if (current === revision) list.removeAttribute('aria-busy')
    }
  }

  function applySearch() {
    window.clearTimeout(searchTimer)
    const nextQuery = search.value.trim()
    if (nextQuery === query && offset === 0) return
    query = nextQuery
    offset = 0
    void loadRequests()
  }

  search.addEventListener(
    'input',
    () => {
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(applySearch, 250)
    },
    options
  )
  search.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      applySearch()
    },
    options
  )
  prev.addEventListener(
    'click',
    () => {
      if (offset === 0 || list.hasAttribute('aria-busy')) return
      offset = Math.max(0, offset - accessRequestsLimit)
      void loadRequests()
    },
    options
  )
  next.addEventListener(
    'click',
    () => {
      if (next.dataset.unavailable === 'true' || list.hasAttribute('aria-busy'))
        return
      offset += accessRequestsLimit
      void loadRequests()
    },
    options
  )
  retry.addEventListener(
    'click',
    () => {
      if (list.hasAttribute('aria-busy')) return
      heading.focus({ preventScroll: true })
      status.textContent = 'Загружаем запросы доступа…'
      void loadRequests()
    },
    options
  )
  signal.addEventListener('abort', () => window.clearTimeout(searchTimer), {
    once: true
  })

  status.textContent = 'Загружаем запросы доступа…'
  void loadRequests()
  return loadRequests
}
