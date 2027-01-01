import {
  Fragment,
  useEffect,
  useState,
  type ComponentPropsWithoutRef
} from 'react'
import Markdown from 'react-markdown'
import Fold from '../components/Fold'
import { SafeMarkdownLink } from '../components/SafeMarkdownLink'
import {
  getCachedCardIconPath,
  loadCardIconPath
} from '../lib/card-icon-lookup'
import type { ContentSummary } from '../lib/content-cache'
import { PrivateAPIError, requestPrivate } from '../lib/private-api'
import type {
  SpaceMarkdownBlock,
  SpacePageBlock
} from '../lib/space-page-blocks'
import {
  parseSpaceMarkdown,
  type SpaceSection
} from '../lib/space-page-markdown'
import {
  documentFolderAppearance,
  documentsAppearance
} from '../widgets/document-appearance'
import SpacePageDocuments from './SpacePageDocuments'
import { SpaceWidget } from './widget-registry'
import './SpacePage.css'

export type SpacePageData = {
  id: string
  sectionId?: string
  title: string
  description?: string
  icon?: string
  content: string
  blocks?: SpacePageBlock[]
  sortOrder: number
  revision: number
  updatedAt: number
}

export async function loadSpacePage(
  id: string,
  signal: AbortSignal
): Promise<SpacePageData | null> {
  try {
    const response = await requestPrivate(`/api/v1/pages/${id}`, { signal })
    return (await response.json()) as SpacePageData
  } catch (error) {
    if (error instanceof PrivateAPIError && error.status === 404) return null
    throw error
  }
}

const markdownComponents = {
  a: SafeMarkdownLink,
  h1: ({ children }: ComponentPropsWithoutRef<'h2'>) => <h2>{children}</h2>,
  h2: ({ children }: ComponentPropsWithoutRef<'h3'>) => <h3>{children}</h3>,
  h3: ({ children }: ComponentPropsWithoutRef<'h4'>) => <h4>{children}</h4>,
  h4: ({ children }: ComponentPropsWithoutRef<'h5'>) => <h5>{children}</h5>,
  h5: ({ children }: ComponentPropsWithoutRef<'h6'>) => <h6>{children}</h6>
}

const documentMarkdownComponents = {
  ...markdownComponents,
  a: ({ href, children }: ComponentPropsWithoutRef<'a'>) => (
    <SafeMarkdownLink href={href} className='space-document-link'>
      <svg viewBox='0 0 16 16' aria-hidden='true'>
        <path d='M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 8.5h5m-5 2.5h4' />
      </svg>
      {children}
    </SafeMarkdownLink>
  )
}

function MarkdownBlock({
  content,
  documents = false
}: {
  content: string
  documents?: boolean
}) {
  return (
    <Markdown
      skipHtml
      disallowedElements={['img']}
      components={documents ? documentMarkdownComponents : markdownComponents}
    >
      {content}
    </Markdown>
  )
}

function isDocumentsSection(section: SpaceSection) {
  return section.title.toLowerCase() === 'документы'
}

function useOptionalIconPath(name: string | undefined) {
  const [loaded, setLoaded] = useState<{ name: string; d: string }>()
  const cached = getCachedCardIconPath(name)
  useEffect(() => {
    if (!name || cached) return
    let active = true
    void loadCardIconPath(name).then((d) => {
      if (active && d) setLoaded({ name, d })
    })
    return () => {
      active = false
    }
  }, [cached, name])
  if (!name) return undefined
  return cached ?? (loaded?.name === name ? loaded.d : undefined)
}

function SpaceMarkdownCard({
  pageId,
  block
}: {
  pageId: string
  block: SpaceMarkdownBlock
}) {
  const iconPath = useOptionalIconPath(block.icon)
  if (!block.title) {
    return (
      <article className='space-page-body'>
        <MarkdownBlock content={block.markdown} />
      </article>
    )
  }
  return (
    <Fold
      id={`page:${pageId}:${block.id}`}
      title={block.title}
      summary={block.summary}
      color={block.color ?? 'blue'}
      iconPath={iconPath}
      level={1}
      open={block.open ?? false}
    >
      {block.markdown.trim() && (
        <div className='space-page-markdown'>
          <MarkdownBlock content={block.markdown} />
        </div>
      )}
    </Fold>
  )
}

function SpacePageSection({
  section,
  summary
}: {
  section: SpaceSection
  summary: ContentSummary | undefined
}) {
  const isDocuments = isDocumentsSection(section)

  if (
    isDocuments &&
    !section.lead &&
    !section.subsections.length &&
    summary?.document?.count
  ) {
    return (
      <SpacePageDocuments
        id={section.id}
        title={section.title}
        summary={summary}
      />
    )
  }

  const hasBody = Boolean(section.lead || section.subsections.length > 0)

  return (
    <Fold
      id={section.id}
      title={section.title}
      level={1}
      {...(isDocuments ? documentsAppearance : { color: 'blue' })}
    >
      {hasBody && (
        <div className={isDocuments ? 'space-documents' : undefined}>
          {section.lead && (
            <div className='space-page-markdown'>
              <MarkdownBlock content={section.lead} documents={isDocuments} />
            </div>
          )}
          {section.subsections.length > 0 && (
            <div className='space-page-subsections'>
              {section.subsections.map((sub) => (
                <Fold
                  key={sub.id}
                  id={sub.id}
                  title={sub.title}
                  level={2}
                  {...(isDocuments
                    ? documentFolderAppearance(sub.title)
                    : { color: 'plain' })}
                >
                  {sub.body && (
                    <div className='space-page-markdown'>
                      <MarkdownBlock
                        content={sub.body}
                        documents={isDocuments}
                      />
                    </div>
                  )}
                </Fold>
              ))}
            </div>
          )}
        </div>
      )}
    </Fold>
  )
}

export default function SpacePage({
  page,
  summary
}: {
  page: SpacePageData
  summary?: ContentSummary | undefined
}) {
  if (page.blocks?.length) {
    return (
      <section className='space-page' data-space-page={page.id}>
        {page.description && <p className='meta'>{page.description}</p>}
        <div className='space-page-sections'>
          {page.blocks.map((block) => {
            if (block.type === 'group') {
              return (
                <header key={block.id} className='space-group-heading'>
                  <h2>{block.title}</h2>
                  {block.description && (
                    <p className='meta'>{block.description}</p>
                  )}
                </header>
              )
            }
            if (block.type === 'widget') {
              return (
                <SpaceWidget
                  key={block.id}
                  widget={block.widget}
                  summary={summary}
                  pageId={page.id}
                  blockId={block.id}
                  {...(block.title ? { title: block.title } : {})}
                  {...(block.props ? { props: block.props } : {})}
                />
              )
            }
            return (
              <SpaceMarkdownCard
                key={block.id}
                pageId={page.id}
                block={block}
              />
            )
          })}
        </div>
      </section>
    )
  }

  const body = page.content.trim()
  const parsed = body ? parseSpaceMarkdown(page.id, body) : null
  const hasMarkdown = Boolean(
    parsed?.intro || parsed?.sections.length || parsed?.outro
  )

  const nativeTravel = page.id === 'travel' && Boolean(summary?.trip?.count)
  const nativePhrasebook =
    page.id === 'travel' &&
    Boolean(summary?.supportsPhrasebook || summary?.phrasebook?.count)
  const nativeMedicine =
    page.id === 'medicine' && Boolean(summary?.medicine?.count)
  const nativeCatalog =
    page.id === 'catalog' && Boolean(summary?.catalog?.count)
  const nativeBilling =
    page.id === 'general' && Boolean(summary?.billing?.count)
  const nativeDocuments =
    page.id === 'general' &&
    Boolean(summary?.document?.count) &&
    !parsed?.sections.some(isDocumentsSection)
  const nativePolitics =
    page.id === 'random' && Boolean(summary?.politics?.count)
  const nativeNaming = page.id === 'random' && Boolean(summary?.naming?.count)

  const replaceLegacyMarkdown = nativeTravel || nativeMedicine || nativeCatalog
  const hasAnyNative =
    nativeTravel ||
    nativePhrasebook ||
    nativeMedicine ||
    nativeCatalog ||
    nativeBilling ||
    nativeDocuments ||
    nativePolitics ||
    nativeNaming

  const sectionList =
    !replaceLegacyMarkdown && parsed?.sections.length ? (
      <div className='space-page-sections'>
        {parsed.sections.map((section) => (
          <Fragment key={section.id}>
            {section.group?.firstId === section.id && (
              <header className='space-group-heading space-page-markdown'>
                <MarkdownBlock content={section.group.markdown} />
              </header>
            )}
            <SpacePageSection section={section} summary={summary} />
          </Fragment>
        ))}
      </div>
    ) : null

  return (
    <section className='space-page' data-space-page={page.id}>
      {page.description && <p className='meta'>{page.description}</p>}
      {!hasMarkdown && !hasAnyNative && (
        <div className='space-empty-state'>
          <h2>На этой странице пока нет содержимого</h2>
          <p className='meta'>Агент может дополнить её в любой момент.</p>
        </div>
      )}
      {!replaceLegacyMarkdown && parsed?.intro && (
        <article className='space-page-body'>
          <MarkdownBlock content={parsed.intro} />
        </article>
      )}
      {nativeBilling && (
        <SpaceWidget widget='billing' summary={summary} pageId={page.id} />
      )}
      {nativePhrasebook && (
        <SpaceWidget widget='phrasebook' summary={summary} pageId={page.id} />
      )}
      {nativeTravel && (
        <SpaceWidget widget='travel' summary={summary} pageId={page.id} />
      )}
      {nativeMedicine && (
        <SpaceWidget widget='medicine' summary={summary} pageId={page.id} />
      )}
      {nativeCatalog && (
        <SpaceWidget widget='catalog' summary={summary} pageId={page.id} />
      )}
      {nativePolitics && (
        <SpaceWidget widget='politics' summary={summary} pageId={page.id} />
      )}
      {nativeNaming && (
        <SpaceWidget widget='naming' summary={summary} pageId={page.id} />
      )}
      {sectionList}
      {!replaceLegacyMarkdown && parsed?.outro && (
        <article className='space-page-body'>
          <MarkdownBlock content={parsed.outro} />
        </article>
      )}
      {nativeDocuments && (
        <SpaceWidget widget='documents' summary={summary} pageId={page.id} />
      )}
    </section>
  )
}

export function SpacePageNotFound() {
  return (
    <section className='space-empty-state' data-space-not-found>
      <h2>Страница не найдена</h2>
      <p className='meta'>
        Возможно, она была удалена или адрес указан неверно.
      </p>
    </section>
  )
}
