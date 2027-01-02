import { expect, test, type Page } from '@playwright/test'

const deck = 'Финал'

type ActivityFixture = {
  releaseReview?: Promise<void>
  reward?: 'volume' | 'firstFinish'
  conflict?: boolean
  answeredYesterday?: boolean
}

async function start(page: Page, total: number, activity?: ActivityFixture) {
  await page.context().addCookies([
    {
      name: '__Host-universe',
      value: 'universe-browser-fixture-session',
      url: 'https://localhost:14321',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict'
    }
  ])
  const cards = Array.from({ length: total }, (_, index) => ({
    id: index + 1,
    deck,
    revision: 0,
    front: `Вопрос ${index + 1}`,
    back: `Ответ ${index + 1}`,
    rememberSeconds: 86400,
    againSeconds: 60
  }))
  let items = cards
  let confirmedRound: string | undefined
  await page.route('**/api/v1/flashcards/study?*', (route) => {
    const counts = { total, due: items.length, newCount: items.length }
    const selected = new URL(route.request().url()).searchParams.has('deck')
    return route.fulfill({
      json: {
        ...counts,
        ...(activity && { activity: { started: true } }),
        now: new Date().toISOString(),
        decks: [{ ...counts, deck }],
        items: selected ? items : []
      }
    })
  })
  await page.route('**/api/v1/flashcards/*/review', (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').at(-2))
    const { rating, revision } = route.request().postDataJSON() as {
      rating: string
      revision: number
    }
    const card = cards.find((item) => item.id === id)
    items = items.filter((item) => item.id !== id)
    if (rating === 'undo' && card)
      items = [...items, { ...card, revision: revision + 1 }]
    return route.fulfill({ json: { revision: revision + 1 } })
  })
  await page.route('**/api/v1/flashcards/reviews', async (route) => {
    const reviews: {
      key: string
      id: number
      revision: number
      rating: string
      round?: string
    }[] = route.request().postDataJSON().reviews
    await activity?.releaseReview
    return route.fulfill({
      json: reviews.map(({ key, id, revision, rating, round }) => {
        const card = cards.find((item) => item.id === id)
        if (rating === 'undo' && card) {
          items = [...items, { ...card, revision: revision + 1 }]
          confirmedRound = undefined
        } else {
          items = items.filter((item) => item.id !== id)
          if (activity?.conflict)
            return { key, status: 'conflict', revision: revision + 1 }
          confirmedRound = round
        }
        return { key, status: 'saved', revision: revision + 1 }
      })
    })
  })
  if (activity) {
    await page.route(/\/api\/v1\/flashcards\/activity(?:\?|$)/, (route) => {
      const requestedRound = new URL(route.request().url()).searchParams.get(
        'round'
      )
      const accepted = Number(confirmedRound !== undefined)
      const date = '2027-01-28'
      const todayAnswers =
        activity.reward === 'volume' ? 4 + accepted : accepted
      const yesterdayAnswers = Number(activity.answeredYesterday === true)
      const streak =
        activity.reward === 'volume' ? 6 : accepted + yesterdayAnswers
      const achievements = accepted
        ? [
            activity.reward === 'volume'
              ? { id: 'volume.5', kind: 'volume', threshold: 5, date }
              : {
                  id: 'first.finish',
                  kind: 'firstFinish',
                  threshold: null,
                  date
                }
          ]
        : []
      return route.fulfill({
        json: {
          started: true,
          revision: 1,
          serverNow: `${date}T12:00:00Z`,
          localDate: date,
          nextDayAt: '2027-01-29T00:00:00Z',
          timeZone: 'UTC',
          trackingSince: '2027-01-01T00:00:00Z',
          currentStreak: streak,
          bestStreak: streak,
          bestDay: todayAnswers
            ? { date, unique: todayAnswers }
            : yesterdayAnswers
              ? { date: '2027-01-27', unique: yesterdayAnswers }
              : null,
          lifetimeUnique: todayAnswers + yesterdayAnswers,
          dueTomorrow: activity.conflict ? 0 : 12,
          days: Array.from({ length: 28 }, (_, index) => ({
            date: `2027-01-${String(index + 1).padStart(2, '0')}`,
            tracked: true,
            answers:
              index === 27 ? todayAnswers : index === 26 ? yesterdayAnswers : 0,
            unique:
              index === 27 ? todayAnswers : index === 26 ? yesterdayAnswers : 0,
            practice: 0,
            datedBySync: 0
          })),
          achievements,
          next: {
            streak: activity.reward === 'volume' ? 7 : accepted ? 2 : 1,
            volume: 5,
            total: 100
          },
          round:
            confirmedRound && confirmedRound === requestedRound
              ? {
                  id: confirmedRound,
                  accepted,
                  complete: true,
                  datedBySync: 0,
                  achievements
                }
              : null
        }
      })
    })
  }
  await page.goto('/flashcards/')
  await page.getByRole('button', { name: /Начать занятие/ }).click()
}

async function answer(page: Page, id: number, key: 'ArrowLeft' | 'ArrowRight') {
  await expect(
    page.locator('.flashcard').getByText(`Вопрос ${id}`)
  ).toBeVisible()
  await page.keyboard.press(key)
}

test('A streak grows with remembered cards and follows undo', async ({
  page
}) => {
  await start(page, 5)
  const cheer = page.locator('.study-cheer')
  for (const id of [1, 2, 3]) await answer(page, id, 'ArrowRight')
  await expect(cheer).toHaveText('Помню подряд · 3')
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(cheer).toHaveCount(0)
  await expect(page.getByRole('progressbar')).toHaveJSProperty('value', 2)
})

test('the first confirmed reward updates a zero-percent finish without replaying confetti', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let release = () => {}
  const pendingReview = new Promise<void>((resolve) => {
    release = resolve
  })
  await start(page, 1, { releaseReview: pendingReview })
  try {
    await answer(page, 1, 'ArrowLeft')
    const confetti = page.locator('.study-confetti')
    const finish = page.locator('.study-finish')
    const back = finish.getByRole('button', { name: 'К колодам' })
    await expect(
      finish.getByText('Ответы на устройстве', { exact: false })
    ).toBeVisible()
    await expect(finish.getByText('Первое занятие в дневнике')).toHaveCount(0)
    await expect(finish.getByText('Вы дошли до конца!')).toBeVisible()
    await expect(finish.getByText('0 из 1')).toBeVisible()
    await expect(back).toBeFocused()
    await expect(confetti).toHaveCount(1)
    await expect(confetti).toHaveCount(0)
    release()
    await expect(finish.getByText('Первое занятие в дневнике')).toBeVisible()
    await expect(finish.getByText('Завтра вернутся 12 карточек')).toBeVisible()
    await expect(back).toBeFocused()
    await expect(confetti).toHaveCount(0)
  } finally {
    release()
  }
})

test('A reward earned after undo is only shown once on the same date', async ({
  page
}) => {
  await start(page, 1, { reward: 'volume' })
  await answer(page, 1, 'ArrowLeft')
  const finish = page.locator('.study-finish')
  await expect(finish.getByText('5 карточек за день')).toBeVisible()
  await expect(
    finish.getByText('Сегодня засчитано · 6 дней подряд')
  ).toBeVisible()
  await expect(
    finish.getByText('Ещё день — и целая неделя подряд!')
  ).toBeVisible()
  await finish.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(page.getByRole('button', { name: /^Не помню/ })).toBeEnabled()
  await page.getByRole('button', { name: 'Колоды', exact: true }).click()
  await page.getByRole('button', { name: /Начать занятие/ }).click()
  await answer(page, 1, 'ArrowLeft')
  await expect(finish.getByText('Завтра вернутся 12 карточек')).toBeVisible()
  await expect(finish.getByText('5 карточек за день')).toHaveCount(0)
})

test('Undoing the only answer cannot replay the round confetti', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await start(page, 1)
  await answer(page, 1, 'ArrowLeft')
  const confetti = page.locator('.study-confetti')
  await expect(confetti).toHaveCount(1)
  await page.getByRole('button', { name: 'Отменить оценку' }).click()
  await expect(confetti).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Не помню/ })).toBeEnabled()
  await answer(page, 1, 'ArrowLeft')
  await expect(
    page.getByRole('heading', { name: 'Занятие завершено' })
  ).toBeVisible()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
  await expect(confetti).toHaveCount(0)
})

for (const answeredYesterday of [false, true]) {
  test(`A conflicted answer cannot imply that today counted (${answeredYesterday ? 'answered' : 'no answers'} yesterday)`, async ({
    page
  }) => {
    await start(page, 1, { conflict: true, answeredYesterday })
    await answer(page, 1, 'ArrowLeft')
    const finish = page.locator('.study-finish')
    await expect(
      finish.getByText('В следующий раз начните с одного ответа')
    ).toBeVisible()
    await expect(finish.getByText(/чтобы продлить серию/)).toHaveCount(0)
    await expect(finish.getByText(/Ещё день — и/)).toHaveCount(0)
    await expect(
      finish.getByText('Сегодня засчитано', { exact: false })
    ).toHaveCount(0)
  })
}

test('Finishing a session celebrates, shows its results and cleans up', async ({
  page
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await start(page, 6)
  await answer(page, 1, 'ArrowLeft')
  for (const id of [2, 3, 4, 5]) await answer(page, id, 'ArrowRight')
  await expect(page.locator('.study-cheer')).toHaveText('Помню подряд · 4')
  await page.screenshot({ path: testInfo.outputPath('streak.png') })
  await answer(page, 6, 'ArrowRight')

  const confetti = page.locator('.study-confetti')
  await expect(page.getByRole('button', { name: 'К колодам' })).toBeFocused()
  await expect(confetti).toHaveCount(1)
  await expect(confetti).toHaveCSS('pointer-events', 'none')
  await page.screenshot({ path: testInfo.outputPath('finish.png') })
  const finish = page.locator('.study-finish')
  await expect(finish.getByText('Ого, почти всё вспомнили!')).toBeVisible()
  await expect(finish.getByText('5 из 6')).toBeVisible()
  await expect(finish.getByText('83%')).toBeHidden()
  await finish.getByText('Подробности занятия').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.study-finish-stats')).toHaveText(
    'Ответов за занятие6Помню83%Помню подряд5'
  )
  await expect(finish.getByText('83%')).toBeVisible()
  await expect(confetti).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('finish-rest.png') })
})

test('A perfect finish highlights the result and confirmed reward on mobile', async ({
  page
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page, 3, { reward: 'firstFinish' })
  for (const id of [1, 2, 3]) await answer(page, id, 'ArrowRight')
  const finish = page.locator('.study-finish')
  await expect(finish.getByText('Вот это раунд!')).toBeVisible()
  await expect(finish.getByText('3 из 3')).toBeVisible()
  await expect(
    finish.getByRole('list', { name: 'Новые достижения' })
  ).toHaveText('Первое занятие в дневнике')
  await expect(finish.getByText('Завтра вернутся 12 карточек')).toBeVisible()
  await expect(finish.getByText('100%')).toBeHidden()
  await expect(page.locator('.study-confetti')).toHaveCount(0)
  const hearts = finish.locator('.study-finish-heart')
  await expect(hearts).toHaveCount(2)
  await expect(hearts.first()).toBeHidden()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('finish-perfect.png') })
})
