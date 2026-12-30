export const pageGroups = [
  {
    title: 'Знания и заметки',
    pages: [
      {
        href: '/flashcards/',
        label: 'Flashcards',
        description: 'Карточки для запоминания',
        icon: 'flashcards'
      }
    ]
  }
] as const

type NavigationPage = (typeof pageGroups)[number]['pages'][number]
export const pages = pageGroups.flatMap<NavigationPage>(({ pages }) => pages)
