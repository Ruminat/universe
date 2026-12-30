// Карточки для ручной проверки в `npm run dev`. Браузерные тесты их не
// получают: они начинают с пустого раздела.
import { DatabaseSync } from 'node:sqlite'

const file = process.argv[2]
if (!file) throw new Error('Укажите путь к временной базе SQLite.')

// reviewed — сколько первых карточек колоды уже изучались и ждут повторения.
const decks = [
  {
    deck: 'Английский',
    accent: 'teal',
    reviewed: 8,
    cards: [
      {
        front: 'serendipity',
        back: 'счастливая случайность',
        pronunciation: '/ˌserənˈdɪpəti/',
        hint: 'Искал одно, а нашёл другое, лучше.',
        examples: [
          {
            text: 'We met by pure serendipity.',
            highlight: 'serendipity',
            translation: 'Мы встретились по чистой случайности.'
          }
        ]
      },
      {
        front: 'to procrastinate',
        back: 'откладывать дела на потом',
        pronunciation: '/prəˈkræstɪneɪt/',
        examples: [
          {
            text: 'I procrastinate when a task feels too big.',
            highlight: 'procrastinate',
            translation: 'Я тяну время, когда задача кажется слишком большой.'
          }
        ]
      },
      {
        front: 'reluctant',
        back: 'неохотный, делающий что-то нехотя',
        pronunciation: '/rɪˈlʌktənt/'
      },
      {
        front: 'to figure out',
        back: 'разобраться, понять',
        note: 'Дополнение можно поставить в середину: figure it out.'
      },
      {
        front: 'eventually',
        back: 'в конце концов',
        hint: 'Не «эвентуально».'
      },
      { front: 'thorough', back: 'тщательный', pronunciation: '/ˈθʌrə/' },
      { front: 'to overlook', back: 'упустить из виду' },
      { front: 'cozy', back: 'уютный', pronunciation: '/ˈkoʊzi/' },
      { front: 'to take for granted', back: 'принимать как должное' },
      { front: 'subtle', back: 'едва уловимый', pronunciation: '/ˈsʌtl/' },
      { front: 'nevertheless', back: 'тем не менее' },
      { front: 'to pull off', back: 'справиться с трудным делом' }
    ]
  },
  {
    deck: 'Столицы',
    accent: 'purple',
    reviewed: 3,
    cards: [
      { front: 'Австралия', back: 'Канберра', hint: 'Не Сидней.' },
      { front: 'Канада', back: 'Оттава' },
      { front: 'Новая Зеландия', back: 'Веллингтон' },
      { front: 'Казахстан', back: 'Астана' },
      { front: 'Марокко', back: 'Рабат', hint: 'Не Касабланка.' },
      { front: 'Бразилия', back: 'Бразилиа' }
    ]
  },
  {
    deck: 'Быстрый финал',
    accent: 'yellow',
    reviewed: 0,
    cards: [
      { front: '7 × 8', back: '56' },
      { front: 'Химический символ золота', back: 'Au' },
      { front: 'Самая большая планета', back: 'Юпитер' }
    ]
  }
]

const db = new DatabaseSync(file, { timeout: 5_000 })
try {
  const owner = db
    .prepare('SELECT id FROM users WHERE legacy_owner = 1')
    .get().id
  const insertCard = db.prepare(
    'INSERT INTO flashcards(user_id, deck, front, back, details) VALUES (?, ?, ?, ?, ?)'
  )
  const insertProgress = db.prepare(
    'INSERT INTO flashcard_progress(card_id, revision, due_at, interval_days, again) VALUES (?, 1, ?, 1, 0)'
  )
  const dueAt = Date.now() - 3_600_000
  db.exec('BEGIN IMMEDIATE')
  for (const { deck, accent, reviewed, cards } of decks) {
    for (const [index, { front, back, ...details }] of cards.entries()) {
      const { lastInsertRowid } = insertCard.run(
        owner,
        deck,
        front,
        back,
        JSON.stringify({ accent, ...details })
      )
      if (index < reviewed) insertProgress.run(lastInsertRowid, dueAt + index)
    }
  }
  db.exec('COMMIT')
} finally {
  db.close()
}
