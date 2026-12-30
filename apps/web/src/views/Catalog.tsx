import CopyButton from '../components/CopyButton'
import Fold from '../components/Fold'
import type { CatalogContent } from '../lib/content-types'
import { catalogFoldKey } from '../lib/fold-state'
import './Catalog.css'

export default function Catalog({ catalog }: { catalog: CatalogContent[] }) {
  return (
    <div className='widget-catalog widget-scope'>
      {catalog
        .filter(({ entries }) => entries.length > 0)
        .map(({ id: group, title, entries }) => (
          <section key={group} className='catalog-group'>
            <h2>{title}</h2>
            {entries.map(({ id, title, summary, specs = [], note, source }) => (
              <Fold
                key={id}
                id={catalogFoldKey(group, id)}
                legacyId={`catalog.${id}`}
                title={title}
                summary={summary}
                open
                actions={
                  <CopyButton
                    text={`${title}\n\n${specs.map(({ label, value }) => `- ${label}: ${value}`).join('\n')}`}
                    label={`Скопировать все характеристики — ${title}`}
                  />
                }
              >
                <dl className='specs'>
                  {specs.map(({ label, value }) => (
                    <div key={label} data-search-item=''>
                      <dt>{label}</dt>
                      <dd>
                        <span>{value}</span>
                        <CopyButton
                          text={value}
                          label={`Скопировать — ${label}`}
                        />
                      </dd>
                    </div>
                  ))}
                </dl>
                {(note || source) && (
                  <p className='footnote'>
                    {note}
                    {note && source ? ' ' : null}
                    {source && <a href={source.url}>{source.label}</a>}
                  </p>
                )}
              </Fold>
            ))}
          </section>
        ))}
    </div>
  )
}
