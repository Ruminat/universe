export type Raw = {
  path: string
  size: number
  modified: string
  sigs?: string[]
  same?: string[]
}
export type Meta = {
  title?: string
  gist?: string | undefined
  date?: string | null
  series?: string | null
}
// Ссылка: просто URL или { path: новый путь на Google Drive, url }.
// path: null + duplicateOf — копия удалена с Drive, на сайте её нет (подписи переходят к оригиналу).
export type Link =
  string | { path?: string | null; url?: string | null; duplicateOf?: string }

export type Kind =
  'pdf' | 'image' | 'sheet' | 'doc' | 'archive' | 'xml' | 'cad' | 'file'

export type DocFile = {
  type: 'file'
  src: string // исходный путь, ключ во всех data-файлах
  path: string // где файл лежит сейчас (новый путь, если файл уже переложен)
  name: string
  title: string
  gist?: string | undefined
  date?: string | undefined
  size: number
  kind: Kind
  url?: string | undefined
  sigs: { src: string; url?: string | undefined }[]
  same: string[]
}

export type DocGroup = {
  type: 'folder' | 'series'
  name: string
  key: string
  children: DocNode[]
  count: number
  from?: string | undefined
  to?: string | undefined
}

export type DocNode = DocFile | DocGroup

const linkOf = (
  l: Link | null | undefined
): {
  path?: string | undefined
  url?: string | undefined
  duplicateOf?: string | undefined
} => {
  if (!l) return {}
  return typeof l === 'string'
    ? { url: l }
    : {
        path: l.path ?? undefined,
        url: l.url ?? undefined,
        duplicateOf: l.duplicateOf
      }
}

const KINDS: Record<string, Kind> = {
  pdf: 'pdf',
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  heic: 'image',
  xlsx: 'sheet',
  xls: 'sheet',
  csv: 'sheet',
  docx: 'doc',
  doc: 'doc',
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  xml: 'xml',
  dwg: 'cad'
}

const ext = (p: string) =>
  p.includes('.') ? p.split('.').pop()!.toLowerCase() : ''
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)

function toFile(
  r: Raw,
  metaOf: (key: string) => Meta,
  lookup: (key: string) => ReturnType<typeof linkOf>
): DocFile {
  const m = metaOf(r.path)
  const l = lookup(r.path)
  const path = l.path ?? r.path
  return {
    type: 'file',
    src: r.path,
    path,
    name: base(path),
    // Файл уже переложен и назван по правилам — показываем имя как на Drive
    title:
      (l.path ? base(path).replace(/\.[^.]+$/, '') : m.title) ||
      base(path).replace(/\.[^.]+$/, ''),
    gist: m.gist || undefined,
    date: m.date || undefined,
    size: r.size,
    kind: KINDS[ext(r.path)] ?? 'file',
    url: l.url,
    sigs: (r.sigs ?? [])
      .filter((s) => !lookup(s).duplicateOf)
      .map((s) => ({ src: s, url: lookup(s).url })),
    same: (r.same ?? [])
      .filter((s) => !lookup(s).duplicateOf)
      .map((s) => lookup(s).path ?? s)
  }
}

// Даты сравниваются как строки: '2025' < '2025-03' < '2025-03-14'
const newestFirst = (a?: string, b?: string) =>
  a && b ? b.localeCompare(a) : a ? -1 : b ? 1 : 0

function finish(g: DocGroup, metaOf: (key: string) => Meta): DocGroup {
  for (const c of g.children) if (c.type !== 'file') finish(c, metaOf)

  // Серии: 3+ файла одной папки с одинаковой пометкой series сворачиваются в одну строку
  const bySeries = new Map<string, DocFile[]>()
  for (const c of g.children) {
    const s = c.type === 'file' ? metaOf(c.src).series : null
    if (s) bySeries.set(s, [...(bySeries.get(s) ?? []), c as DocFile])
  }
  for (const [name, files] of bySeries) {
    // Серия из всей папки — та же папка, лишний уровень не нужен
    if (
      files.length < 3 ||
      files.length === g.children.filter((c) => c.type === 'file').length
    )
      continue
    const series: DocGroup = {
      type: 'series',
      name,
      key: `${g.key}/${name}`,
      children: files,
      count: 0
    }
    g.children = [
      ...g.children.filter((c) => !files.includes(c as DocFile)),
      series
    ]
  }

  const dates: string[] = []
  g.count = 0
  for (const c of g.children) {
    if (c.type === 'file') {
      g.count++
      if (c.date) dates.push(c.date)
    } else {
      if (c.type === 'series')
        c.children.sort(
          (a, b) =>
            newestFirst((a as DocFile).date, (b as DocFile).date) ||
            a.name.localeCompare(b.name, 'ru', { numeric: true })
        )
      if (c.type === 'series') {
        c.count = c.children.length
        const ds = c.children
          .map((f) => (f as DocFile).date)
          .filter(Boolean) as string[]
        c.from = ds.sort()[0]
        c.to = ds[ds.length - 1]
      }
      g.count += c.count
      if (c.from) dates.push(c.from)
      if (c.to) dates.push(c.to)
    }
  }
  dates.sort()
  g.from = dates[0]
  g.to = dates[dates.length - 1]

  // Папки сверху (свежие первыми), потом серии и файлы — новые сверху, без даты в конце
  const rank = (n: DocNode) => (n.type === 'folder' ? 0 : 1)
  const dateOf = (n: DocNode) => (n.type === 'file' ? n.date : n.to)
  const label = (n: DocNode) => (n.type === 'file' ? n.title : n.name)
  g.children.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      newestFirst(dateOf(a), dateOf(b)) ||
      label(a).localeCompare(label(b), 'ru', { numeric: true })
  )
  return g
}

export interface DocumentContent {
  manifest: Raw
  metadata: Meta | null
  link: Link | null
  canonicalKey: string
  signatures: { legacyKey: string; canonicalKey: string; link: Link | null }[]
}

export function docTree(
  manifest: Raw[],
  meta: ReadonlyMap<string, Meta>,
  links: ReadonlyMap<string, Link>
): { tops: DocGroup[]; total: number; linked: number } {
  const metaOf = (path: string) => meta.get(path) ?? {}
  const lookup = (path: string) => linkOf(links.get(path))
  // Где оригинал удалённой копии (копия могла ссылаться на другую копию)
  function originalOf(p: string): string {
    const seen = new Set<string>()
    let cur = p
    while (lookup(cur).duplicateOf && !seen.has(cur)) {
      seen.add(cur)
      cur = lookup(cur).duplicateOf!
    }
    return cur
  }

  const removed = (p: string) => !!lookup(p).duplicateOf
  const root: DocGroup = {
    type: 'folder',
    name: '',
    key: '',
    children: [],
    count: 0
  }
  const all = manifest.map((file) => toFile(file, metaOf, lookup))
  const bySrc = new Map(all.map((f) => [f.src, f]))
  const files = all.filter((f) => !removed(f.src))

  // Подписи удалённой копии, которые остались на Drive, — к оригиналу
  for (const r of manifest) {
    if (!removed(r.path)) continue
    const target = bySrc.get(originalOf(r.path))
    for (const s of r.sigs ?? []) {
      if (target && !lookup(s).duplicateOf && lookup(s).path)
        target.sigs.push({ src: s, url: lookup(s).url })
    }
  }
  for (const f of files)
    f.sigs.sort((a, b) =>
      (lookup(a.src).path ?? a.src).localeCompare(
        lookup(b.src).path ?? b.src,
        'ru',
        { numeric: true }
      )
    )

  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean)
    if (parts.length === 0) continue
    if (parts.length === 1) parts.unshift('Без папки')
    let node = root
    for (const part of parts.slice(0, -1)) {
      let next = node.children.find(
        (c): c is DocGroup => c.type === 'folder' && c.name === part
      )
      if (!next) {
        next = {
          type: 'folder',
          name: part,
          key: `${node.key}/${part}`,
          children: [],
          count: 0
        }
        node.children.push(next)
      }
      node = next
    }
    node.children.push(f)
  }

  finish(root, metaOf)
  const tops = root.children.filter((c): c is DocGroup => c.type === 'folder')
  return {
    tops,
    total: files.length,
    linked: files.filter((f) => f.url).length
  }
}

export function documentTree(documents: DocumentContent[]) {
  const metadata = new Map<string, Meta>()
  const links = new Map<string, Link>()
  for (const document of documents) {
    const { manifest, link, metadata: meta, signatures } = document
    if (meta) metadata.set(manifest.path, meta)
    if (link) links.set(manifest.path, link)
    for (const signature of signatures)
      if (signature.link) links.set(signature.legacyKey, signature.link)
  }
  return docTree(
    documents.map(({ manifest }) => manifest),
    metadata,
    links
  )
}
