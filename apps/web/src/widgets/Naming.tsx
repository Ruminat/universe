import Fold from '../components/Fold'
import type { NamingContent } from '../lib/content-types'
import './Naming.css'

export default function Naming({ data }: { data: NamingContent }) {
  const { rules, examples } = data
  // Правила имён файлов и папок на Google Drive (по ним разобрана папка docs)
  return (
    <div className='widget-naming widget-scope'>
      <Fold
        id='naming'
        title='Имена файлов'
        summary='Как называть файлы и папки на Google Drive'
        color='teal'
      >
        <ol className='rules'>
          {rules.map((r) => (
            <li key={r.title}>
              <span className='r-title'>{r.title}</span>
              <span className='r-text'>{r.text}</span>
              <span className='r-ex'>
                {r.ex?.map((e) => (
                  <code key={e}>{e}</code>
                ))}
              </span>
            </li>
          ))}
        </ol>

        {examples.length > 0 && (
          <Fold
            id='naming.examples'
            title='Было → стало'
            summary='для примера'
            level={2}
            color='teal'
          >
            <ul className='examples'>
              {examples.map((e) => (
                <li key={e.bad}>
                  <code className='bad'>{e.bad}</code>
                  <span className='arrow' aria-label='станет'>
                    →
                  </span>
                  <code className='good'>{e.good}</code>
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </Fold>
    </div>
  )
}
