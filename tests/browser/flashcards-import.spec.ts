import { expect, test } from '@playwright/test'
import { addSessionCookie } from './flashcards-fixture.js'

test.beforeEach(async ({ context }) => {
  await addSessionCookie(context)
})

test('Flashcards can copy an AI prompt and import cards from pasted JSON', async ({
  page,
  context
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/flashcards/')

  const deckName = 'ИИ-импорт-тест'
  const createdIds: number[] = []
  try {
    await page.getByRole('button', { name: 'Импорт из ИИ' }).click()
    const dialog = page.getByRole('dialog', { name: 'Импорт карточек из ИИ' })
    await expect(dialog).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true)

    await dialog.getByRole('button', { name: 'Скопировать промпт' }).click()
    await expect(dialog.getByText('Промпт скопирован')).toBeVisible()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toBe(await dialog.locator('pre').textContent())
    expect(copied).toContain('валидный JSON-массив')
    expect(copied).toContain('"front"')

    const textarea = dialog.getByLabel('Ответ ИИ (JSON)')
    const submit = dialog.getByRole('button', { name: 'Создать карточки' })
    await expect(submit).toBeDisabled()

    await textarea.fill('not valid json')
    await expect(dialog.locator('[aria-live=polite]')).toContainText(
      'Не удалось разобрать JSON'
    )
    await expect(submit).toBeDisabled()

    const aiResponse = [
      '```json',
      JSON.stringify([
        {
          deck: deckName,
          front: 'el gato',
          back: 'кот',
          accent: 'teal',
          pronunciation: 'эль гато',
          hint: 'домашнее животное',
          examples: [
            {
              text: 'El gato duerme.',
              highlight: 'gato',
              translation: 'Кот спит.'
            }
          ],
          note: 'Мужской род.'
        },
        {
          deck: deckName,
          front: 'el perro',
          back: 'собака'
        }
      ]),
      '```'
    ].join('\n')

    await textarea.fill(aiResponse)
    await expect(dialog.getByText(/Готово к импорту: 2 карточки/)).toBeVisible()
    await expect(submit).toBeEnabled()
    await submit.click()

    await expect(dialog).toBeHidden()
    await expect(page.getByText('Добавлены 2 карточки.')).toBeVisible()
    await expect(page.getByRole('heading', { name: deckName })).toBeVisible()

    // Re-importing the same JSON skips duplicates cleanly.
    await page.getByRole('button', { name: 'Импорт из ИИ' }).click()
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Ответ ИИ (JSON)').fill(aiResponse)
    await dialog.getByRole('button', { name: 'Создать карточки' }).click()
    await expect(dialog).toBeHidden()
    await expect(
      page.getByText('Все карточки из списка уже есть в колодах.')
    ).toBeVisible()

    // Open the imported deck and verify a created card is ready to study.
    await page
      .getByRole('button', { name: `Начать занятие «${deckName}»` })
      .click()
    await expect(page.getByRole('heading', { name: 'el gato' })).toBeVisible()
    await page.getByRole('button', { name: /Показать ответ/ }).click()
    await expect(page.getByText('кот', { exact: true })).toBeVisible()
  } finally {
    const listed = await page.evaluate(async (deck) => {
      const session = await fetch('/api/login/session', {
        cache: 'no-store',
        credentials: 'same-origin'
      }).then((r) => r.json())
      const headers: Record<string, string> = session?.context
        ? { 'X-Universe-Session': session.context }
        : {}
      const pageData = await fetch(
        `/api/v1/flashcards?deck=${encodeURIComponent(deck)}&limit=30`,
        { headers, credentials: 'same-origin' }
      ).then((r) => r.json())
      const ids: number[] = (pageData?.items ?? []).map(
        (item: { id: number }) => item.id
      )
      for (const id of ids) {
        await fetch(`/api/v1/flashcards/${id}`, {
          method: 'DELETE',
          headers,
          credentials: 'same-origin'
        })
      }
      return ids
    }, deckName)
    createdIds.push(...listed)
  }
  expect(createdIds).toHaveLength(2)
})
