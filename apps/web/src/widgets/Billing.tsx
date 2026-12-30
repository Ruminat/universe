import CopyButton from '../components/CopyButton'
import Fold from '../components/Fold'
import type { BillingContent } from '../lib/content-types'
import './Billing.css'

export default function Billing({ data }: { data: BillingContent }) {
  const rows = [
    ...data.fields,
    { label: 'Одной строкой', value: data.oneLine },
    { label: 'По-русски', value: data.local }
  ]
  return (
    <div className='widget-billing widget-scope'>
      <Fold
        id='billing'
        title='Billing Address'
        summary={data.summary ?? ''}
        color='orange'
      >
        {data.note && <p className='meta'>{data.note}</p>}
        <dl className='fields'>
          {rows.map(
            (r) =>
              r.value && (
                <div key={r.label} className='field'>
                  <dt>{r.label}</dt>
                  <dd>
                    <span className='value'>{r.value}</span>
                    <CopyButton
                      text={r.value}
                      label={`Скопировать: ${r.label}`}
                    />
                  </dd>
                </div>
              )
          )}
        </dl>
        {data.source && (
          <p className='footnote'>
            <a href={data.source} target='_blank' rel='noopener'>
              Источник адреса
            </a>
          </p>
        )}
      </Fold>
    </div>
  )
}
