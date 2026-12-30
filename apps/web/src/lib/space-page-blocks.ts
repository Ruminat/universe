import { isCardColor, type CardColor } from './card-appearance'

export const SPACE_WIDGET_KEYS = [
  'documents',
  'billing',
  'travel',
  'phrasebook',
  'medicine',
  'catalog',
  'politics',
  'naming'
] as const

export type SpaceWidgetKey = (typeof SPACE_WIDGET_KEYS)[number]

const WIDGET_KEY_SET = new Set<string>(SPACE_WIDGET_KEYS)
const SPACE_BLOCK_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/
const ICON_NAME = /^[a-z0-9-]{1,64}$/

export function isSpaceWidgetKey(value: unknown): value is SpaceWidgetKey {
  return typeof value === 'string' && WIDGET_KEY_SET.has(value)
}

export type SpaceMarkdownBlock = {
  id: string
  type: 'markdown'
  title?: string
  summary?: string
  color?: CardColor
  icon?: string
  open?: boolean
  markdown: string
}

export type SpaceWidgetBlock = {
  id: string
  type: 'widget'
  widget: SpaceWidgetKey
  title?: string
  props?: Record<string, unknown>
}

export type SpaceGroupBlock = {
  id: string
  type: 'group'
  title: string
  description?: string
}

export type SpacePageBlock =
  SpaceMarkdownBlock | SpaceWidgetBlock | SpaceGroupBlock

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseSpacePageBlock(
  raw: unknown
): { ok: true; block: SpacePageBlock } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'ожидается JSON-объект блока.' }
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!SPACE_BLOCK_ID.test(id)) {
    return {
      ok: false,
      error:
        'некорректный «id» блока (допустимы a-z, 0-9, дефис и подчёркивание, до 80 символов).'
    }
  }

  if (raw.type === 'group') {
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    if (!title) {
      return { ok: false, error: `блок «${id}»: не указан заголовок группы.` }
    }
    const description =
      typeof raw.description === 'string' ? raw.description.trim() : ''
    return {
      ok: true,
      block: {
        id,
        type: 'group',
        title,
        ...(description ? { description } : {})
      }
    }
  }

  if (raw.type === 'widget') {
    if (!isSpaceWidgetKey(raw.widget)) {
      const label = typeof raw.widget === 'string' ? raw.widget : ''
      return {
        ok: false,
        error: `блок «${id}»: неизвестный виджет (${label}).`
      }
    }
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    if (raw.props !== undefined && raw.props !== null && !isRecord(raw.props)) {
      return {
        ok: false,
        error: `блок «${id}»: поле «props» должно быть JSON-объектом.`
      }
    }
    return {
      ok: true,
      block: {
        id,
        type: 'widget',
        widget: raw.widget,
        ...(title ? { title } : {}),
        ...(isRecord(raw.props) && Object.keys(raw.props).length > 0
          ? { props: raw.props }
          : {})
      }
    }
  }

  if (raw.type === 'markdown') {
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    const summary = typeof raw.summary === 'string' ? raw.summary.trim() : ''
    const markdown = typeof raw.markdown === 'string' ? raw.markdown : ''
    if (!title && !markdown.trim()) {
      return {
        ok: false,
        error: `блок «${id}»: укажите «markdown» или «title».`
      }
    }
    let color: CardColor | undefined
    if (raw.color !== undefined && raw.color !== null && raw.color !== '') {
      if (!isCardColor(raw.color)) {
        const label = typeof raw.color === 'string' ? raw.color : ''
        return {
          ok: false,
          error: `блок «${id}»: недопустимый цвет «${label}».`
        }
      }
      color = raw.color
    }
    let icon: string | undefined
    if (raw.icon !== undefined && raw.icon !== null && raw.icon !== '') {
      if (typeof raw.icon !== 'string' || !ICON_NAME.test(raw.icon.trim())) {
        return {
          ok: false,
          error: `блок «${id}»: некорректное имя иконки.`
        }
      }
      icon = raw.icon.trim()
    }
    let open: boolean | undefined
    if (raw.open !== undefined && raw.open !== null) {
      if (typeof raw.open !== 'boolean') {
        return {
          ok: false,
          error: `блок «${id}»: поле «open» должно быть boolean.`
        }
      }
      open = raw.open
    }
    return {
      ok: true,
      block: {
        id,
        type: 'markdown',
        ...(title ? { title } : {}),
        ...(summary ? { summary } : {}),
        ...(color ? { color } : {}),
        ...(icon ? { icon } : {}),
        ...(open !== undefined ? { open } : {}),
        markdown
      }
    }
  }

  const typeLabel = typeof raw.type === 'string' ? raw.type : ''
  return {
    ok: false,
    error: `блок «${id}»: неизвестный тип «${typeLabel}».`
  }
}

export function parseSpacePageBlocks(
  raw: unknown,
  maxBlocks = 100
): { ok: true; blocks: SpacePageBlock[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'поле «blocks» должно быть массивом.' }
  }
  if (raw.length > maxBlocks) {
    return {
      ok: false,
      error: `в «blocks» можно указать не больше ${maxBlocks} блоков.`
    }
  }
  const blocks: SpacePageBlock[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const parsed = parseSpacePageBlock(raw[i])
    if (!parsed.ok) return parsed
    if (seen.has(parsed.block.id)) {
      return {
        ok: false,
        error: `повторяющийся идентификатор блока «${parsed.block.id}».`
      }
    }
    seen.add(parsed.block.id)
    blocks.push(parsed.block)
  }
  return { ok: true, blocks }
}
