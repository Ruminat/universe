import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { origin, otherSession, setSessionCookie } from './mobile-fixture.js'

test.use({ timezoneId: 'UTC' })

test.skip(
  process.env.UNIVERSE_FLASHCARD_ACTIVITY !== '*',
  'Needs the Flashcards activity feature enabled on the synthetic API'
)

test('Flashcards confirms a day and forecasts a real review without changing the schedule during practice', async ({
  context,
  page
}) => {
  await setSessionCookie(context, otherSession)
  const session = await context.request.get('/api/login/session')
  await expect(session).toBeOK()
  const account: { context: string } = await session.json()
  const headers = { Origin: origin, 'X-Universe-Session': account.context }
  const deck = `Дневник · ${randomUUID()}`
  const card = { deck, front: 'la finestra', back: 'окно' }
  const query = new URLSearchParams({ deck })
  const imported = await context.request.post('/api/v1/flashcards/import', {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { cards: [card] }
  })
  await expect(imported).toBeOK()
  expect(await imported.json()).toEqual({ created: 1, skipped: 0 })
  const catalog = await context.request.get(`/api/v1/flashcards?${query}`, {
    headers
  })
  await expect(catalog).toBeOK()
  const listed: { items: { id: number }[] } = await catalog.json()
  expect(listed.items).toHaveLength(1)
  const [saved] = listed.items
  if (!saved) throw new Error('Imported card is missing from the catalog')

  async function schedule() {
    const study = await context.request.get(
      `/api/v1/flashcards/study?${query}&mode=practice&limit=1`,
      { headers }
    )
    await expect(study).toBeOK()
    const data: {
      decks: { deck: string; nextDueAt?: string }[]
      items: { id: number; revision: number }[]
    } = await study.json()
    return {
      dueAt: data.decks.find((item) => item.deck === deck)?.nextDueAt,
      revision: data.items.find((item) => item.id === saved.id)?.revision
    }
  }

  try {
    await page.goto('/flashcards/')
    const diary = page.getByRole('region', { name: 'Дневник занятий' })
    await expect(diary.getByText('Один ответ — и день засчитан.')).toBeVisible()
    await expect(
      diary.getByRole('button', { name: 'Начать учёт' })
    ).toHaveCount(0)
    await expect(diary.getByLabel('Часовой пояс')).toHaveCount(0)
    await diary.getByText('История', { exact: true }).click()
    await expect(
      diary.getByRole('heading', { name: 'Последние 28 дней' })
    ).toBeVisible()
    await expect(diary.getByText('Достижений пока нет.')).toBeVisible()

    await page.getByRole('button', { name: `Начать занятие «${deck}»` }).click()
    await expect(page.getByRole('heading', { name: card.front })).toBeVisible()
    await page.getByRole('button', { name: /^Помню/ }).click()
    await expect(page.getByText('Первое занятие в дневнике')).toBeVisible()
    await expect(page.getByText('Завтра вернётся 1 карточка')).toBeVisible()
    const planned = await schedule()
    expect(planned.revision).toBe(1)
    expect(planned.dueAt).toBeTruthy()

    await page.getByRole('button', { name: 'К колодам' }).click()
    await expect(
      diary.getByText(/^1 день подрядСегодня засчитано/)
    ).toBeVisible()
    await expect(
      diary.getByRole('button', {
        name: 'Засчитано · 1 ответ · 1 разная карточка'
      })
    ).toBeVisible()

    await page.getByRole('button', { name: 'Настройки', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Настройки' })
    const zone = settings.getByLabel('Часовой пояс')
    await expect(zone).toHaveValue('UTC')
    await zone.fill('Africa/Abidjan')
    await settings
      .getByRole('button', { name: 'Сохранить', exact: true })
      .click()
    await expect(settings.getByText('Часовой пояс сохранён.')).toBeVisible()
    await settings.getByRole('button', { name: 'Закрыть настройки' }).click()
    await expect(
      diary.getByText(/^1 день подрядСегодня засчитано/)
    ).toBeVisible()

    await page
      .getByRole('button', { name: `Открыть тренировку «${deck}»` })
      .click()
    await expect(page.getByRole('heading', { name: card.front })).toBeVisible()
    await page.getByRole('button', { name: /^Не помню/ }).click()
    await page.getByRole('button', { name: 'К колодам' }).click()
    await expect(
      diary.getByRole('button', {
        name: 'Засчитано · 2 ответа · 1 разная карточка'
      })
    ).toBeVisible()
    expect(await schedule()).toEqual(planned)
  } finally {
    const cleanup = await context.request.delete(
      `/api/v1/flashcards/${saved.id}`,
      { headers }
    )
    await expect(cleanup).toBeOK()
  }
})
