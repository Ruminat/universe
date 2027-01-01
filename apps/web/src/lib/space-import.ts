import { PrivateAPIError, requestPrivate } from './private-api'
import {
  parseSpacePageBlocks,
  SPACE_WIDGET_KEYS,
  type SpacePageBlock
} from './space-page-blocks'

const SPACE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/
const SPACE_ICON_PATTERN = /^[a-z0-9-]{1,64}$/
const MAX_TITLE_CHARS = 120
const MAX_DESCRIPTION_CHARS = 300
const MAX_CONTENT_BYTES = 192 * 1024
const MAX_ITEMS_PER_LIST = 100

const utf8 = new TextEncoder()

export type SpaceImportSection = {
  id?: string
  title: string
  sortOrder?: number
}

export type SpaceImportPage = {
  id?: string
  sectionId?: string
  title: string
  description?: string
  icon?: string
  sortOrder?: number
  content?: string
  blocks?: SpacePageBlock[]
}

export type SpaceImportPlan = {
  sections: SpaceImportSection[]
  pages: SpaceImportPage[]
  deletePages: string[]
  deleteSections: string[]
}

export type SpaceImportParseResult =
  { ok: true; plan: SpaceImportPlan } | { ok: false; error: string }

export type SpaceImportApplyResult = {
  sectionsSaved: number
  pagesSaved: number
  pagesDeleted: number
  sectionsDeleted: number
  createdPageIds: string[]
  updatedPageIds: string[]
  firstPageId?: string
}

export type SpaceImportProgress = {
  savedSections: Set<number>
  savedPages: Set<number>
  deletedPages: Set<string>
  deletedSections: Set<string>
  createdPageIds: string[]
  updatedPageIds: string[]
  firstPageId?: string
}

export function createSpaceImportProgress(): SpaceImportProgress {
  return {
    savedSections: new Set(),
    savedPages: new Set(),
    deletedPages: new Set(),
    deletedSections: new Set(),
    createdPageIds: [],
    updatedPageIds: []
  }
}

export class SpaceImportPartialError extends Error {
  readonly applied: SpaceImportApplyResult
  override readonly cause: unknown

  constructor(applied: SpaceImportApplyResult, cause: unknown) {
    super('Импорт выполнен частично')
    this.applied = applied
    this.cause = cause
  }
}

export type SpaceImportNavigation = {
  sections: readonly { id: string; title: string }[]
  pages: readonly {
    id: string
    sectionId?: string
    title: string
    description?: string
    icon?: string
  }[]
}

function byteLength(value: string) {
  return utf8.encode(value).length
}

function charLength(value: string) {
  return Array.from(value).length
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function extractJson(raw: string) {
  const trimmed = raw.trim()
  const wholeFence = /^```(?:json)?\s*\r?\n([\s\S]*)\r?\n```$/i.exec(trimmed)
  if (wholeFence) return wholeFence[1]!.trim()
  const embeddedFence = /```(?:json)?\s*\r?\n([\s\S]*)\r?\n```/i.exec(trimmed)
  if (embeddedFence) return embeddedFence[1]!.trim()
  return trimmed
}

function readOptionalId(
  record: Record<string, unknown>,
  key: string,
  prefix: string,
  allowEmpty = false
): { ok: true; value?: string } | { ok: false; error: string } {
  const raw = record[key]
  if (raw === undefined || raw === null) return { ok: true }
  if (typeof raw !== 'string') {
    return { ok: false, error: `${prefix}: поле «${key}» должно быть строкой.` }
  }
  const value = raw.trim()
  if (!value) {
    return allowEmpty ? { ok: true, value: '' } : { ok: true }
  }
  if (!SPACE_ID_PATTERN.test(value)) {
    return {
      ok: false,
      error: `${prefix}: некорректный «${key}» (${value}). Допустимы строчные латинские буквы, цифры, дефис и подчёркивание (до 80 символов).`
    }
  }
  return { ok: true, value }
}

function readRequiredTitle(
  record: Record<string, unknown>,
  prefix: string
): { ok: true; value: string } | { ok: false; error: string } {
  const raw = record.title
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      error: `${prefix}: не заполнено обязательное поле «title».`
    }
  }
  const value = raw.trim()
  if (charLength(value) > MAX_TITLE_CHARS) {
    return {
      ok: false,
      error: `${prefix}: поле «title» длиннее ${MAX_TITLE_CHARS} символов.`
    }
  }
  return { ok: true, value }
}

function readOptionalSortOrder(
  record: Record<string, unknown>,
  prefix: string
): { ok: true; value?: number } | { ok: false; error: string } {
  const raw = record.sortOrder
  if (raw === undefined || raw === null) return { ok: true }
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return {
      ok: false,
      error: `${prefix}: поле «sortOrder» должно быть целым числом.`
    }
  }
  return { ok: true, value: raw }
}

function parseSections(
  raw: unknown
): { ok: true; value: SpaceImportSection[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Поле «sections» должно быть массивом.' }
  }
  if (raw.length > MAX_ITEMS_PER_LIST) {
    return {
      ok: false,
      error: `В «sections» можно указать не больше ${MAX_ITEMS_PER_LIST} разделов.`
    }
  }

  const sections: SpaceImportSection[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const prefix = `Раздел ${i + 1}`
    if (!isRecord(item)) {
      return { ok: false, error: `${prefix}: ожидается JSON-объект.` }
    }
    const id = readOptionalId(item, 'id', prefix)
    if (!id.ok) return id
    if (id.value !== undefined) {
      if (seenIds.has(id.value)) {
        return {
          ok: false,
          error: `${prefix}: повторяющийся идентификатор раздела «${id.value}».`
        }
      }
      seenIds.add(id.value)
    }
    const title = readRequiredTitle(item, prefix)
    if (!title.ok) return title
    const sortOrder = readOptionalSortOrder(item, prefix)
    if (!sortOrder.ok) return sortOrder

    const section: SpaceImportSection = { title: title.value }
    if (id.value !== undefined) section.id = id.value
    if (sortOrder.value !== undefined) section.sortOrder = sortOrder.value
    sections.push(section)
  }
  return { ok: true, value: sections }
}

function parsePages(
  raw: unknown
): { ok: true; value: SpaceImportPage[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Поле «pages» должно быть массивом.' }
  }
  if (raw.length > MAX_ITEMS_PER_LIST) {
    return {
      ok: false,
      error: `В «pages» можно указать не больше ${MAX_ITEMS_PER_LIST} страниц.`
    }
  }

  const pages: SpaceImportPage[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    const prefix = `Страница ${i + 1}`
    if (!isRecord(item)) {
      return { ok: false, error: `${prefix}: ожидается JSON-объект.` }
    }
    const id = readOptionalId(item, 'id', prefix)
    if (!id.ok) return id
    if (id.value !== undefined) {
      if (seenIds.has(id.value)) {
        return {
          ok: false,
          error: `${prefix}: повторяющийся идентификатор страницы «${id.value}».`
        }
      }
      seenIds.add(id.value)
    }
    const sectionId = readOptionalId(item, 'sectionId', prefix, true)
    if (!sectionId.ok) return sectionId
    const title = readRequiredTitle(item, prefix)
    if (!title.ok) return title
    const sortOrder = readOptionalSortOrder(item, prefix)
    if (!sortOrder.ok) return sortOrder

    let description: string | undefined
    if (item.description !== undefined && item.description !== null) {
      if (typeof item.description !== 'string') {
        return {
          ok: false,
          error: `${prefix}: поле «description» должно быть строкой.`
        }
      }
      description = item.description.trim()
      if (charLength(description) > MAX_DESCRIPTION_CHARS) {
        return {
          ok: false,
          error: `${prefix}: поле «description» длиннее ${MAX_DESCRIPTION_CHARS} символов.`
        }
      }
    }

    let icon: string | undefined
    if (item.icon !== undefined && item.icon !== null) {
      if (typeof item.icon !== 'string') {
        return {
          ok: false,
          error: `${prefix}: поле «icon» должно быть строкой.`
        }
      }
      const trimmedIcon = item.icon.trim()
      if (trimmedIcon && !SPACE_ICON_PATTERN.test(trimmedIcon)) {
        return {
          ok: false,
          error: `${prefix}: некорректное имя иконки «${trimmedIcon}». Используйте имя Phosphor в kebab-case (a-z, 0-9, дефис, до 64 символов).`
        }
      }
      icon = trimmedIcon
    }

    let content: string | undefined
    if (item.content !== undefined && item.content !== null) {
      if (typeof item.content !== 'string') {
        return {
          ok: false,
          error: `${prefix}: поле «content» должно быть строкой.`
        }
      }
      if (byteLength(item.content) > MAX_CONTENT_BYTES) {
        return {
          ok: false,
          error: `${prefix}: содержимое «content» превышает 192 КиБ.`
        }
      }
      content = item.content
    }

    let blocks: SpacePageBlock[] | undefined
    if (item.blocks !== undefined && item.blocks !== null) {
      const parsedBlocks = parseSpacePageBlocks(item.blocks)
      if (!parsedBlocks.ok) {
        return { ok: false, error: `${prefix}: ${parsedBlocks.error}` }
      }
      if (byteLength(JSON.stringify(parsedBlocks.blocks)) > MAX_CONTENT_BYTES) {
        return {
          ok: false,
          error: `${prefix}: содержимое «blocks» превышает 192 КиБ.`
        }
      }
      blocks = parsedBlocks.blocks
    }

    const page: SpaceImportPage = { title: title.value }
    if (id.value !== undefined) page.id = id.value
    if (sectionId.value !== undefined) page.sectionId = sectionId.value
    if (description !== undefined) page.description = description
    if (icon !== undefined) page.icon = icon
    if (sortOrder.value !== undefined) page.sortOrder = sortOrder.value
    if (content !== undefined) page.content = content
    if (blocks !== undefined) page.blocks = blocks
    pages.push(page)
  }
  return { ok: true, value: pages }
}

function parseDeleteIds(
  raw: unknown,
  key: 'deletePages' | 'deleteSections'
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: `Поле «${key}» должно быть массивом.` }
  }
  if (raw.length > MAX_ITEMS_PER_LIST) {
    return {
      ok: false,
      error: `В «${key}» можно указать не больше ${MAX_ITEMS_PER_LIST} идентификаторов.`
    }
  }

  const ids: string[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (typeof item !== 'string' || !SPACE_ID_PATTERN.test(item.trim())) {
      return {
        ok: false,
        error: `Поле «${key}», элемент ${i + 1}: ожидается корректный идентификатор (a-z, 0-9, -, _).`
      }
    }
    const id = item.trim()
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return { ok: true, value: ids }
}

export function parseSpaceImport(raw: string): SpaceImportParseResult {
  const source = extractJson(raw)
  if (!source) return { ok: false, error: 'Вставьте JSON-ответ от ИИ.' }

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return {
      ok: false,
      error: 'Не удалось разобрать JSON. Скопируйте блок кода из ответа ИИ.'
    }
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      error:
        'Ожидается JSON-объект с полями «sections», «pages», «deletePages» или «deleteSections».'
    }
  }

  const sections = parseSections(parsed.sections)
  if (!sections.ok) return sections
  const pages = parsePages(parsed.pages)
  if (!pages.ok) return pages
  const deletePages = parseDeleteIds(parsed.deletePages, 'deletePages')
  if (!deletePages.ok) return deletePages
  const deleteSections = parseDeleteIds(parsed.deleteSections, 'deleteSections')
  if (!deleteSections.ok) return deleteSections

  const deletePageSet = new Set(deletePages.value)
  for (const page of pages.value) {
    if (page.id && deletePageSet.has(page.id)) {
      return {
        ok: false,
        error: `Конфликт в плане: страница «${page.id}» указана и в «pages», и в «deletePages».`
      }
    }
  }
  const deleteSectionSet = new Set(deleteSections.value)
  for (const section of sections.value) {
    if (section.id && deleteSectionSet.has(section.id)) {
      return {
        ok: false,
        error: `Конфликт в плане: раздел «${section.id}» указан и в «sections», и в «deleteSections».`
      }
    }
  }
  for (const page of pages.value) {
    if (page.sectionId && deleteSectionSet.has(page.sectionId)) {
      return {
        ok: false,
        error: `Конфликт в плане: страница «${page.title}» ссылается на удаляемый раздел «${page.sectionId}».`
      }
    }
  }

  if (
    sections.value.length === 0 &&
    pages.value.length === 0 &&
    deletePages.value.length === 0 &&
    deleteSections.value.length === 0
  ) {
    return {
      ok: false,
      error:
        'План пуст: добавьте хотя бы один раздел, страницу или идентификатор для удаления.'
    }
  }

  return {
    ok: true,
    plan: {
      sections: sections.value,
      pages: pages.value,
      deletePages: deletePages.value,
      deleteSections: deleteSections.value
    }
  }
}

export function buildSpaceImportPrompt(
  navigation?: SpaceImportNavigation
): string {
  const existingSections = navigation?.sections ?? []
  const existingPages = navigation?.pages ?? []
  let currentBlock = ''
  if (existingSections.length > 0 || existingPages.length > 0) {
    const snapshot = {
      sections: existingSections.map((section) => ({
        id: section.id,
        title: section.title
      })),
      pages: existingPages.map((page) => ({
        id: page.id,
        ...(page.sectionId ? { sectionId: page.sectionId } : {}),
        title: page.title,
        ...(page.description ? { description: page.description } : {}),
        ...(page.icon ? { icon: page.icon } : {})
      }))
    }
    currentBlock = `Текущие разделы и страницы пользователя:
${JSON.stringify(snapshot, null, 2)}

Если нужно обновить существующий раздел или страницу, укажи тот же "id". Если нужно удалить — добавь "id" в "deletePages" или "deleteSections".

`
  }

  return `Помоги настроить разделы и страницы в моём пространстве Universe.
Верни ТОЛЬКО один JSON-объект внутри блока кода с меткой json. Не добавляй комментарии и текст за пределами блока.

Схема объекта (все 4 ключа необязательны, но хотя бы один должен быть непустым):
- "sections": массив разделов { "id"?: "slug", "title": "Название раздела", "sortOrder"?: 0 }.
- "pages": массив страниц { "id"?: "slug", "sectionId"?: "slug", "title": "Название страницы", "description"?: "Короткое описание", "icon"?: "phosphor-name", "sortOrder"?: 0, "content"?: "Markdown", "blocks"?: PageBlock[] }.
- "deletePages": массив "id" страниц, которые нужно удалить.
- "deleteSections": массив "id" разделов, которые нужно удалить.

Правила:
- "id" и "sectionId": только строчные латинские буквы, цифры, дефис и подчёркивание (a-z0-9_-), начинаются с буквы или цифры, до 80 символов.
- "icon" у страницы: имя иконки из Phosphor Icons в kebab-case без префикса "ph-" и суффикса веса (например, "house", "heartbeat", "airplane", "cooking-pot", "book-open", "wallet", "briefcase", "wrench"); пустая строка "" сбрасывает иконку на стандартную. Подбирай для каждой страницы подходящую по смыслу иконку, чтобы страницы визуально различались в навигации.
- Для богатых страниц используй массив "blocks" из блоков трёх типов:
  - { "id": "slug", "type": "widget", "widget": "${SPACE_WIDGET_KEYS.join('" | "')}", "title"?: "...", "props"?: { ... } } — подключает интерактивный виджет Universe.
  - { "id": "slug", "type": "markdown", "title"?: "...", "summary"?: "...", "color"?: "blue|teal|green|yellow|orange|red|purple|lightblue|plain", "icon"?: "phosphor-name", "open"?: false, "markdown": "..." } — карточка-заметка (если "title" задан) или открытый текст.
  - { "id": "slug", "type": "group", "title": "Название группы", "description"?: "..." } — разделитель секций.
- Для простых текстовых страниц можно использовать "content" (Markdown: "#" группа, "##" карточка, "###" вложенная карточка).
- Все новые разделы из "sections" создаются раньше страниц, поэтому их "id" можно сразу указывать в "sectionId".

${currentBlock}Пример ответа:
\`\`\`json
{
  "sections": [
    { "id": "life", "title": "Быт", "sortOrder": 0 }
  ],
  "pages": [
    {
      "id": "home",
      "sectionId": "life",
      "title": "Дом",
      "description": "Полезные заметки по квартире",
      "icon": "house",
      "sortOrder": 0,
      "content": "## Коммунальные\\n\\nПередавать показания до 25 числа.\\n\\n### Счётчики\\n\\n- Вода\\n- Электричество"
    }
  ]
}
\`\`\`

Задача и пожелания: `
}

async function readSavedPage(
  response: Response
): Promise<{ id?: string; created?: boolean }> {
  try {
    const data: unknown = await response.json()
    if (!isRecord(data)) return {}
    return {
      ...(typeof data.id === 'string' && data.id ? { id: data.id } : {}),
      ...(typeof data.created === 'boolean' ? { created: data.created } : {})
    }
  } catch {
    return {}
  }
}

export async function applySpaceImport(
  plan: SpaceImportPlan,
  signal: AbortSignal,
  progress: SpaceImportProgress = createSpaceImportProgress()
): Promise<SpaceImportApplyResult> {
  const jsonHeaders = { 'Content-Type': 'application/json' }

  const snapshot = (): SpaceImportApplyResult => ({
    sectionsSaved: progress.savedSections.size,
    pagesSaved: progress.savedPages.size,
    pagesDeleted: progress.deletedPages.size,
    sectionsDeleted: progress.deletedSections.size,
    createdPageIds: [...progress.createdPageIds],
    updatedPageIds: [...progress.updatedPageIds],
    ...(progress.firstPageId !== undefined
      ? { firstPageId: progress.firstPageId }
      : {})
  })

  const totalApplied = () =>
    progress.savedSections.size +
    progress.savedPages.size +
    progress.deletedPages.size +
    progress.deletedSections.size

  try {
    for (let i = 0; i < plan.sections.length; i++) {
      if (progress.savedSections.has(i)) continue
      const section = plan.sections[i]!
      const path = section.id
        ? `/api/v1/sections/${encodeURIComponent(section.id)}`
        : '/api/v1/sections'
      const method = section.id ? 'PUT' : 'POST'
      const body: Record<string, unknown> = { title: section.title }
      if (section.id !== undefined) body.id = section.id
      if (section.sortOrder !== undefined) body.sortOrder = section.sortOrder
      await requestPrivate(path, {
        method,
        headers: jsonHeaders,
        body: JSON.stringify(body),
        signal
      })
      progress.savedSections.add(i)
    }

    for (let i = 0; i < plan.pages.length; i++) {
      if (progress.savedPages.has(i)) continue
      const page = plan.pages[i]!
      const path = page.id
        ? `/api/v1/pages/${encodeURIComponent(page.id)}`
        : '/api/v1/pages'
      const method = page.id ? 'PUT' : 'POST'
      const body: Record<string, unknown> = { title: page.title }
      if (page.id !== undefined) body.id = page.id
      if (page.sectionId !== undefined) body.sectionId = page.sectionId
      if (page.description !== undefined) body.description = page.description
      if (page.icon !== undefined) body.icon = page.icon
      if (page.content !== undefined) body.content = page.content
      if (page.blocks !== undefined) body.blocks = page.blocks
      if (page.sortOrder !== undefined) body.sortOrder = page.sortOrder
      const response = await requestPrivate(path, {
        method,
        headers: jsonHeaders,
        body: JSON.stringify(body),
        signal
      })
      const saved = await readSavedPage(response)
      const savedId = saved.id ?? page.id
      if (savedId) {
        if (saved.created === true) {
          progress.createdPageIds.push(savedId)
          if (!progress.firstPageId) progress.firstPageId = savedId
        } else progress.updatedPageIds.push(savedId)
      }
      progress.savedPages.add(i)
    }

    for (const id of plan.deletePages) {
      if (progress.deletedPages.has(id)) continue
      try {
        await requestPrivate(`/api/v1/pages/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          signal
        })
        progress.deletedPages.add(id)
      } catch (error) {
        if (error instanceof PrivateAPIError && error.status === 404) {
          progress.deletedPages.add(id)
          continue
        }
        throw error
      }
    }

    for (const id of plan.deleteSections) {
      if (progress.deletedSections.has(id)) continue
      try {
        await requestPrivate(`/api/v1/sections/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          signal
        })
        progress.deletedSections.add(id)
      } catch (error) {
        if (error instanceof PrivateAPIError && error.status === 404) {
          progress.deletedSections.add(id)
          continue
        }
        throw error
      }
    }
  } catch (error) {
    if (totalApplied() > 0) {
      throw new SpaceImportPartialError(snapshot(), error)
    }
    throw error
  }

  return snapshot()
}
