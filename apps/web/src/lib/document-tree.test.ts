import { expect, it } from 'vitest'
import { docTree } from './document-tree'

it('keeps root files visible next to folders and removes duplicate links', () => {
  const files = ['Первый.pdf', 'Архив/Второй.pdf', 'Копия.pdf'].map((path) => ({
    path,
    size: 42,
    modified: '2025-05-01'
  }))
  const links = new Map([['Копия.pdf', { duplicateOf: 'Первый.pdf' }]])
  const { tops, total } = docTree(files, new Map(), links)
  expect(total).toEqual(2)
  expect(tops.map(({ name }) => name)).toEqual(['Архив', 'Без папки'])
  expect(
    tops.flatMap(({ children }) => children.map(({ name }) => name))
  ).toEqual(['Второй.pdf', 'Первый.pdf'])
})

it('ignores leading and repeated slashes when building folders', () => {
  const files = ['/Корень.pdf', 'Архив//Вложенный.pdf'].map((path) => ({
    path,
    size: 42,
    modified: '2025-05-01'
  }))
  const { tops, total } = docTree(files, new Map(), new Map())
  expect(total).toEqual(2)
  expect(tops.map(({ name }) => name)).toEqual(['Архив', 'Без папки'])
})
