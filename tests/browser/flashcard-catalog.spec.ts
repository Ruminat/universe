import { expect, test } from '@playwright/test'
import { deferred } from './deferred.js'

test('Deleting an open catalog card advances across pages', async ({
  page,
  context
}) => {
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  const deck = 'Каталог'
  const first = { id: 1, deck, front: 'Первое слово', back: 'Первый ответ' }
  const second = { id: 2, deck, front: 'Второе слово', back: 'Второй ответ' }
  let cards = [first, second]
  const emptyDeckRead = deferred()
  await page.route('**/api/v1/flashcards/study?*', async (route) => {
    if (!cards.length) await emptyDeckRead.promise
    const counts = { total: cards.length, due: 0, newCount: cards.length }
    return route.fulfill({
      json: {
        ...counts,
        now: '2026-12-12T10:00:00Z',
        items: [],
        decks: cards.length ? [{ deck, ...counts }] : []
      }
    })
  })
  await page.route(/\/api\/v1\/flashcards(?:\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams
    expect(query.get('deck')).toBe(deck)
    if (query.has('after')) expect(query.get('after')).toBe(String(first.id))
    return route.fulfill({
      json: {
        items: cards.slice(0, 1),
        nextAfter: cards.length > 1 ? first.id : undefined
      }
    })
  })
  await page.route(/\/api\/v1\/flashcards\/\d+$/, (route) => {
    expect(route.request().method()).toBe('DELETE')
    expect(route.request().url()).toMatch(new RegExp(`/${cards[0]?.id}$`))
    cards = cards.slice(1)
    return route.fulfill({ status: 204 })
  })

  await page.goto('/flashcards/')
  await expect(page.getByText('Изучено 0 из 2', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: `Все карточки «${deck}»` }).click()
  await page.getByText(first.front, { exact: true }).click()
  await page.getByRole('button', { name: 'Удалить карточку' }).click()
  await page.keyboard.press('Enter')
  await expect(page.getByText(first.front, { exact: true })).toHaveCount(0)
  await expect(
    page.locator('summary').filter({ hasText: second.front })
  ).toBeFocused()
  const answer = page
    .locator('.flashcard-catalog-answer')
    .getByText(second.back, { exact: true })
  await expect(answer).toBeVisible()
  await expect(page.getByText('Карточек в списке 1')).toBeVisible()
  await answer.click()
  await page.keyboard.press('d')
  await expect(
    page.getByRole('dialog', { name: 'Удалить карточку?' })
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Карточек пока нет.')).toBeVisible()
  const decksHeading = page.getByRole('heading', {
    name: 'Колоды',
    exact: true
  })
  try {
    await page.getByRole('button', { name: 'К колодам' }).click()
    await expect(decksHeading).toBeFocused()
  } finally {
    emptyDeckRead.resolve()
  }
  await expect(
    page.getByRole('heading', { name: 'Карточек пока нет' })
  ).toBeVisible()
  await expect(decksHeading).toBeFocused()
})

test('Browse and search studied cards with keyboard and pagination', async ({
  page,
  context
}) => {
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  const deck = 'Повторённые слова'
  const first = {
    id: 5,
    deck,
    front: 'Вопрос из колоды',
    back: 'Ёж и ёлка.\n' + 'Очень длинный ответ. '.repeat(20).trimEnd()
  }
  const second = { id: 9, deck, front: 'Другой вопрос', back: 'Ёж и лес' }
  const counts = { total: 2, due: 0, newCount: 0 }
  await page.route('**/api/v1/flashcards/study?*', (route) =>
    route.fulfill({
      json: {
        ...counts,
        now: '2026-12-12T10:00:00Z',
        items: [],
        decks: [{ deck, ...counts }]
      }
    })
  )

  let firstPageFailure = true
  await page.route(/\/api\/v1\/flashcards(?:\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams
    expect(route.request().method()).toBe('GET')
    expect(query.get('deck')).toBe(deck)
    if (firstPageFailure) {
      firstPageFailure = false
      return route.fulfill({ status: 503 })
    }
    if (query.get('q') === 'нет совпадений')
      return route.fulfill({ json: { items: [] } })
    if (query.has('q')) {
      expect(query.get('q')).toBe('ёж')
    }
    return route.fulfill({
      json: query.has('after')
        ? { items: [second] }
        : { items: [first], nextAfter: first.id }
    })
  })

  await page.goto('/flashcards/')
  const catalog = page.getByRole('link', { name: `Все карточки «${deck}»` })
  await expect(page.getByText('Изучено 2 из 2', { exact: true })).toBeVisible()
  await catalog.click()
  await expect(
    page.getByRole('heading', { name: 'Все карточки' })
  ).toBeFocused()
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Не удалось загрузить карточки.' })
  ).toBeVisible()
  const retry = page.getByRole('button', { name: 'Повторить загрузку' })
  await retry.focus()
  await page.keyboard.press('Enter')
  const firstCard = page.locator('summary').filter({ hasText: first.front })
  const preview = firstCard.getByText(first.back, { exact: true })
  const answers = page.locator('.flashcard-catalog-answer')
  await expect(firstCard).toBeFocused()
  await expect(preview).toBeVisible()
  await expect(preview).toHaveCSS('text-overflow', 'ellipsis')
  await expect(preview).toHaveCSS('white-space', 'nowrap')
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await preview.evaluate((el) => el.scrollWidth)).toBeGreaterThan(
      await preview.evaluate((el) => el.clientWidth)
    )
    expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBe(
      width
    )
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('Enter')
  await expect(preview).toBeHidden()
  await expect(answers.getByText(first.back, { exact: true })).toBeVisible()

  await expect(page.getByRole('combobox', { name: 'Колода' })).toHaveValue(deck)
  const search = page.getByRole('searchbox', {
    name: 'Поиск по вопросу и ответу'
  })
  await search.fill('ёж')
  await expect(firstCard).toBeVisible()
  await expect(search).toBeFocused()
  await expect(preview).toBeVisible()
  await expect(page.getByText('Загружено карточек 1')).toBeVisible()
  const more = page.getByRole('button', { name: 'Показать ещё' })
  await more.focus()
  await page.keyboard.press('Enter')
  const secondCard = page.locator('summary').filter({ hasText: second.front })
  await expect(secondCard).toBeFocused()
  await expect(page.getByText('Найдено карточек 2')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(answers.getByText(second.back, { exact: true })).toBeVisible()

  await search.fill('нет совпадений')
  await expect(page.getByText('По запросу ничего не найдено.')).toBeVisible()
  await expect(secondCard).toBeHidden()
  await page.getByRole('button', { name: 'К колодам' }).click()
  await expect(catalog).toBeFocused()
  await expect(page.getByText('Всё повторено')).toBeVisible()
})

test('Each deck has a direct catalog link that survives reopening', async ({
  page,
  context
}) => {
  await context.addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  const first = {
    id: 1,
    deck: 'Русский / 中文 & 100% + #',
    front: 'Первая изученная карточка',
    back: 'Первый ответ'
  }
  const second = {
    id: 2,
    deck: 'Другая колода',
    front: 'Вторая изученная карточка',
    back: 'Второй ответ'
  }
  const cards = [first, second]
  const counts = { total: 1, due: 0, newCount: 0 }
  await context.route('**/api/v1/flashcards/study?*', (route) =>
    route.fulfill({
      json: {
        ...counts,
        total: cards.length,
        now: '2026-12-12T10:00:00Z',
        items: [],
        decks: cards.map(({ deck }) => ({ deck, ...counts }))
      }
    })
  )
  await context.route(/\/api\/v1\/flashcards(?:\?|$)/, (route) => {
    const deck = new URL(route.request().url()).searchParams.get('deck')
    return route.fulfill({
      json: { items: deck ? cards.filter((card) => card.deck === deck) : cards }
    })
  })

  await page.goto('/flashcards/')
  const firstLink = page.getByRole('link', {
    name: `Все карточки «${first.deck}»`
  })
  const secondLink = page.getByRole('link', {
    name: `Все карточки «${second.deck}»`
  })
  await expect(page.getByRole('button', { name: 'Все карточки' })).toHaveCount(
    0
  )
  const firstURL = new URL((await firstLink.getAttribute('href'))!, page.url())
  const secondURL = new URL(
    (await secondLink.getAttribute('href'))!,
    page.url()
  )
  expect(firstURL.searchParams.get('deck')).toBe(first.deck)
  expect(secondURL.searchParams.get('deck')).toBe(second.deck)

  await firstLink.click()
  await expect(page).toHaveURL(firstURL.href)
  await expect(page.getByText(first.front)).toBeVisible()
  await expect(page.getByText(second.front)).toHaveCount(0)
  await page.goBack()
  await expect(firstLink).toBeFocused()
  await page.goForward()
  await expect(page.getByText(first.front)).toBeVisible()
  await page.getByRole('combobox', { name: 'Колода' }).selectOption(second.deck)
  await expect(page).toHaveURL(secondURL.href)
  await page.goBack()
  await expect(firstLink).toBeFocused()
  await page.goForward()
  await expect(page.getByText(second.front)).toBeVisible()

  const tab = await context.newPage()
  await tab.goto(secondURL.href)
  await expect(tab.getByText(second.front)).toBeVisible()
  await expect(tab.getByText(first.front)).toHaveCount(0)
  await tab.reload()
  await expect(tab.getByRole('combobox', { name: 'Колода' })).toHaveValue(
    second.deck
  )
  await expect(tab.getByText(second.front)).toBeVisible()
  const deckFilter = tab.getByRole('combobox', { name: 'Колода' })
  await deckFilter.selectOption(first.deck)
  await expect(tab).toHaveURL(firstURL.href)
  await expect(tab.getByText(first.front)).toBeVisible()
  await tab.reload()
  await expect(deckFilter).toHaveValue(first.deck)
  await expect(tab.getByText(second.front)).toHaveCount(0)

  await deckFilter.selectOption('')
  await expect(tab).toHaveURL(new URL('/flashcards/?deck=', secondURL).href)
  await expect(tab.getByText(second.front)).toBeVisible()
  await tab.reload()
  await expect(deckFilter).toHaveValue('')
  await expect(tab.getByText(first.front)).toBeVisible()
  await tab.getByRole('button', { name: 'К колодам' }).click()
  await expect(tab).toHaveURL(new URL('/flashcards/', secondURL).href)
})
