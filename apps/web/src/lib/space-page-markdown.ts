import { parseTravelGroups, type TravelGroup } from './space-travel'

type SpaceSubsection = {
  id: string
  title: string
  body: string
}

export type SpaceSection = {
  group?: { firstId: string; markdown: string }
  id: string
  title: string
  lead: string
  subsections: SpaceSubsection[]
}

type ParsedSpaceContent = {
  intro: string
  outro?: string
  sections: SpaceSection[]
  travelGroups?: TravelGroup[]
}

function cleanHeading(raw: string) {
  return raw.replace(/[ \t]+#+[ \t]*$/, '').trim()
}

function slugPart(value: string, fallback: string, maxLength = 24) {
  const cleaned = value
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '')
  return cleaned || fallback
}

function uniqueFoldId(base: string, used: Set<string>) {
  if (!used.has(base)) {
    used.add(base)
    return base
  }
  let suffix = 2
  while (used.has(`${base}-${suffix}`)) suffix++
  const id = `${base}-${suffix}`
  used.add(id)
  return id
}

export function parseSpaceMarkdown(
  pageId: string,
  content: string
): ParsedSpaceContent {
  const lines = content.split(/\r?\n/)
  const introLines: string[] = []
  let groupLines: string[] | undefined
  const rawSections: {
    groupIntro?: string
    title: string
    leadLines: string[]
    subsections: { title: string; bodyLines: string[] }[]
  }[] = []

  let fenceChar: '`' | '~' | null = null
  let fenceLength = 0
  let travelFence: string[] | undefined
  let travelGroups: TravelGroup[] | undefined

  const appendLine = (line: string) => {
    if (groupLines) {
      groupLines.push(line)
      return
    }
    const currentSection = rawSections[rawSections.length - 1]
    if (!currentSection) {
      introLines.push(line)
      return
    }
    const currentSubsection =
      currentSection.subsections[currentSection.subsections.length - 1]
    if (currentSubsection) currentSubsection.bodyLines.push(line)
    else currentSection.leadLines.push(line)
  }

  for (const line of lines) {
    if (fenceChar !== null) {
      const closeFence = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (
        closeFence &&
        closeFence[0] === fenceChar &&
        closeFence.length >= fenceLength
      ) {
        fenceChar = null
        fenceLength = 0
        if (travelFence) {
          travelGroups = parseTravelGroups(travelFence.slice(1).join('\n'))
          if (!travelGroups) {
            travelFence.forEach(appendLine)
            appendLine(line)
          }
          travelFence = undefined
          continue
        }
      }
      if (travelFence) travelFence.push(line)
      else appendLine(line)
      continue
    }

    const openMatch = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    const openFence = openMatch?.[1]
    const openInfo = openMatch?.[2] ?? ''
    if (openFence) {
      const char = openFence[0] as '`' | '~'
      if (!(char === '`' && openInfo.includes('`'))) {
        fenceChar = char
        fenceLength = openFence.length
        if (!travelGroups && openInfo.trim() === 'universe-trips')
          travelFence = [line]
        else appendLine(line)
        continue
      }
    }

    // Текст от # до следующей карточки остаётся виден и при свёрнутых карточках.
    if (/^#[ \t]+\S/.test(line)) {
      groupLines ??= []
      groupLines.push(line)
      continue
    }

    const h2Raw = /^##[ \t]+(.+)$/.exec(line)?.[1]
    if (h2Raw) {
      const title = cleanHeading(h2Raw)
      if (title) {
        rawSections.push({
          title,
          leadLines: [],
          subsections: [],
          ...(groupLines && { groupIntro: groupLines.join('\n').trim() })
        })
        groupLines = undefined
        continue
      }
    }

    const currentSection = rawSections[rawSections.length - 1]
    if (currentSection && !groupLines) {
      const h3Raw = /^###[ \t]+(.+)$/.exec(line)?.[1]
      if (h3Raw) {
        const title = cleanHeading(h3Raw)
        if (title) {
          currentSection.subsections.push({ title, bodyLines: [] })
          continue
        }
      }
    }

    appendLine(line)
  }

  travelFence?.forEach(appendLine)

  const safePageId = slugPart(pageId, 'page', 80)
  const usedIds = new Set<string>()

  let group: SpaceSection['group']
  const sections: SpaceSection[] = rawSections.map((section, sectionIndex) => {
    const sectionSlug = slugPart(section.title, `s${sectionIndex + 1}`)
    const sectionId = uniqueFoldId(`page:${safePageId}:${sectionSlug}`, usedIds)
    if (section.groupIntro)
      group = { firstId: sectionId, markdown: section.groupIntro }
    const subsections: SpaceSubsection[] = section.subsections.map(
      (sub, subIndex) => {
        const subSlug = slugPart(sub.title, `sub${subIndex + 1}`)
        const subId = uniqueFoldId(`${sectionId}:${subSlug}`, usedIds)
        return {
          id: subId,
          title: sub.title,
          body: sub.bodyLines.join('\n').trim()
        }
      }
    )
    return {
      id: sectionId,
      ...(group && { group }),
      title: section.title,
      lead: section.leadLines.join('\n').trim(),
      subsections
    }
  })

  if (groupLines && !sections.length) introLines.push(groupLines.join('\n'))
  return {
    intro: introLines.join('\n').trim(),
    ...(groupLines &&
      sections.length && { outro: groupLines.join('\n').trim() }),
    sections,
    ...(travelGroups && { travelGroups })
  }
}
