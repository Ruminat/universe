import { createHmac } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2]
const authKey = process.argv[3]
const hash = (value) =>
  createHmac('sha256', authKey).update(value).digest('hex')
const future = new Date(Date.now() + 86_400_000)
const url = 'https://example.invalid'
const date = '2042-02-03'

for (const directory of ['data', 'inline', 'server'])
  mkdirSync(join(root, directory), { recursive: true, mode: 0o700 })

function write(path, value) {
  writeFileSync(
    join(root, path),
    typeof value === 'string' ? value : JSON.stringify(value),
    { mode: 0o600 }
  )
}

write('data/billing.json', {
  summary: 'Синтетический адрес Universe',
  note: 'Данные для проверки интерфейса',
  source: url,
  fields: [
    { label: 'Address line 1', value: '18 Example Avenue' },
    { label: 'City', value: 'Кленогорск' }
  ],
  oneLine: '18 Example Avenue, Кленогорск',
  local: 'Примерный проспект, 18'
})

const examples = Array.from({ length: 52 }, (_, i) => ({
  path: `Примеры/${i === 51 ? 'Образец удостоверения' : `Макет ${i}`}.pdf`,
  size: 4096,
  modified: date
}))
const documentPath = examples.at(-1).path
const signature = 'Примеры/Образец удостоверения.pdf.sig'
const duplicate = 'Копии/Копия.pdf'
examples[51].sigs = [signature]
examples.push({ path: duplicate, size: 4096, modified: date })
write('data/docs.json', { source: 'Тестовые документы', files: examples })
write('data/docs-meta.json', {
  [documentPath]: { gist: 'Тестовая запись второй страницы API', date }
})
write('data/docs-links.json', {
  [documentPath]: { path: documentPath, url: url + '/document' },
  [signature]: { path: signature, url: url + '/signature' },
  [duplicate]: { path: null, duplicateOf: documentPath }
})

write('data/catalog.json', [
  {
    title: 'Пример категории',
    entries: [
      {
        id: 'sample',
        title: 'Полевая станция',
        summary: 'Тестовая карточка',
        specs: [{ label: 'Масса', value: '12 кг' }],
        note: 'Справка',
        source: { label: 'Источник', url }
      },
      {
        id: 'sample-two',
        title: 'Вторая полевая станция',
        summary: 'Проверка размера карточек',
        specs: [],
        note: 'Справка',
        source: { label: 'Источник', url }
      }
    ]
  },
  {
    title:
      'Категория с длинным названием, которое гарантированно не помещается в одну строку на телефоне',
    entries: [
      {
        id: 'unchanged',
        title: 'Неизменная карточка',
        summary: 'Эта запись должна остаться в кэше',
        specs: [],
        note: 'Справка',
        source: { label: 'Источник', url }
      }
    ]
  }
])
write('data/naming.json', {
  rules: [
    {
      title: 'Имя с датой',
      text: 'Сначала дата, затем название.',
      ex: ['2042-02 Макет.pdf']
    }
  ],
  examples: [{ bad: 'untitled.pdf', good: '2042-02 Макет.pdf' }]
})
write('data/politics.json', {
  label: 'Учебный профиль',
  summary: 'Для проверки разметки',
  principle: 'Условный пример',
  compass: { economic: -1, social: 3 },
  updated: date,
  sections: [
    {
      id: 'sample',
      title: 'Тестовый раздел',
      summary: 'Пример',
      color: 'teal',
      items: [{ topic: 'Город', position: 'Место для обсуждения' }]
    }
  ]
})
write('data/travel.json', [
  {
    id: 'example-city',
    title: 'Кленогорск',
    summary: 'Поездка для проверки маршрута',
    from: date,
    to: '2042-02-06',
    drive: url + '/trip',
    items: [
      {
        kind: 'train',
        date,
        from: 'Станция Рассвет',
        to: 'Кленогорск',
        dep: '08:00',
        arr: '11:45',
        toMap: url + '/station'
      },
      {
        kind: 'flight',
        date,
        from: 'Рассвет',
        to: 'Абу-Даби (AUH)',
        documents: [
          {
            label: 'Билет A',
            url: 'https://drive.google.com/file/d/test-flight-a/view'
          },
          {
            label: 'Билет B',
            url: 'https://drive.google.com/file/d/test-flight-b/view'
          }
        ]
      },
      {
        kind: 'event',
        date: '2042-02-04',
        name: 'Выставка макетов',
        city: 'Кленогорск',
        time: '16:30',
        map: url + '/exhibit'
      }
    ]
  },
  {
    id: 'example-second-city',
    title:
      'Город с названием, которое гарантированно не помещается в одну строку на телефоне',
    summary: 'Другая поездка в том же году',
    from: '2042-01-05',
    to: '2042-01-06',
    items: []
  },
  {
    id: 'example-past-city',
    title: 'Прежняя поездка',
    summary: 'Отдельная группа предыдущего года',
    from: '2041-02-03',
    to: '2041-02-06',
    items: []
  }
])

write('data/medicine.json', {
  recentCare: {
    date,
    doctor: 'Учебный специалист',
    prescription: 'Пример назначения',
    followup: ['Тестовая рекомендация']
  },
  newDriveDocuments: [
    { name: 'Учебный протокол', date, url: url + '/protocol' }
  ],
  kidney: {
    studies: [
      {
        date,
        kind: 'УЗИ',
        place: 'Учебный центр',
        size: 10,
        dims: '10 мм',
        bosniak: 'II',
        adrenal: 18,
        adrenalDims: '18 мм',
        note: 'Пример'
      }
    ],
    consults: [],
    other: []
  },
  labDates: [
    { key: '2041-11', label: 'ноя 41', lab: 'Учебная лаборатория' },
    { key: '2042-02', label: 'фев 42', lab: 'Учебная лаборатория' }
  ],
  labCategories: [{ id: 'sample', title: 'Тестовая группа' }],
  labs: [
    {
      id: 'marker',
      cat: 'sample',
      name: 'Маркер Альфа',
      unit: 'ед.',
      lo: 1,
      hi: 5,
      values: { '2041-11': 2, '2042-02': 7 }
    },
    {
      id: 'second',
      cat: 'sample',
      name: 'Маркер Бета',
      unit: 'ед.',
      hi: 9,
      values: { '2042-02': 4 }
    }
  ],
  otherTests: [],
  gi: {
    diagnoses: [{ code: 'XX', text: 'Пример диагноза' }],
    complaints: 'Учебный текст',
    stool: [{ name: 'Пример сравнения', a: '1', b: '2', bad: true }],
    stoolDates: ['2041-11-01', date],
    diet: 'Пример примечания'
  },
  allergy: {
    date,
    test: 'Синтетическая панель',
    ige: 40,
    positiveCount: 2,
    items: [
      { name: 'Растение А', molecule: 'A1', value: 15, group: 'Растения' },
      { name: 'Растение Б', molecule: 'B2', value: 3, group: 'Растения' }
    ],
    notes: ['Тестовая заметка']
  },
  meds: {
    date,
    doctor: 'Учебный специалист',
    items: [
      {
        name: 'Условный препарат',
        dose: 'Пример',
        duration: 'Неделя',
        ongoing: false
      }
    ],
    lifestyle: ['Тестовая рекомендация'],
    risks: ['Учебный пример']
  },
  thirst: {
    summary: 'Пример дневника',
    days: [
      {
        date,
        total: 1100,
        night: 100,
        entries: [
          ['08:15', 300],
          ['00:15', 100]
        ]
      }
    ]
  },
  teeth: [{ date, what: 'Учебный снимок', how: 'Пример' }],
  insurance: {
    current: {
      company: 'Пример',
      via: 'Учебный договор',
      from: date,
      to: '2043-02-03',
      city: 'Кленогорск',
      phones: [],
      covers: ['Пример покрытия'],
      accident: 'Условный текст'
    },
    previous: 'Тестовая запись'
  },
  timeline: [
    {
      date,
      topic: 'kidney',
      title: 'Учебный приём',
      place: 'Учебный центр',
      text: 'Метка для поиска истории',
      document: 'Учебный протокол',
      followup: 'recentCare'
    }
  ],
  topics: [{ id: 'kidney', title: 'УЗИ', color: 'orange' }],
  files: [{ id: 'example', folder: 'Учебный архив', items: ['Пример.pdf'] }]
})

write('inline/mock.astro', 'Synthetic archive item')
write('server/state.json', { 'travel.example-city': false })
write('server/auth.json', {
  sessions: { [hash('universe-browser-fixture-session')]: future },
  challenge: {
    id: 'browser-test-challenge',
    hash: hash('browser-test-challenge:046810'),
    expires: future,
    attempts: 0
  }
})
write('server/vault.key', '0'.repeat(64))
