// Список секретов: группы как сворачиваемые папки, секреты строками
import { useEffect, useId, useRef, useState } from 'react'
import {
  Button,
  Disclosure,
  DisclosurePanel,
  Heading
} from 'react-aria-components'
import type { Field, Group, Node, Secret } from '../../lib/vault'
import { parsePhone } from '../../lib/phone'
import * as Tree from '../../lib/vault-tree'
import { Icon, IconButton } from './ui'

type Props = {
  items: Node[]
  folded: Set<string>
  onFold: (id: string, closed: boolean) => void
  onAdd: (groupId: string) => void
  onEdit: (s: Secret) => void
  onDelete: (s: Secret) => void
  onCopy: (text: string) => Promise<boolean>
}

function useCopyFeedback(onCopy: Props['onCopy']) {
  const [copied, setCopied] = useState<string | null>(null)
  const attempt = useRef(0)
  const timer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      attempt.current++
      window.clearTimeout(timer.current)
    },
    []
  )

  async function copy(id: string, text: string) {
    const current = ++attempt.current
    window.clearTimeout(timer.current)
    setCopied(null)
    if (!(await onCopy(text)) || current !== attempt.current) return
    setCopied(id)
    timer.current = window.setTimeout(() => setCopied(null), 1500)
  }

  return (id: string, text: string) => ({
    'data-copied': copied === id || undefined,
    onPress: () => void copy(id, text)
  })
}

type RowProps = Omit<Props, 'onCopy'> & {
  copyButton: ReturnType<typeof useCopyFeedback>
  depth: number
}

export function List({ onCopy, ...p }: Props) {
  const copyButton = useCopyFeedback(onCopy)
  return (
    <ul className='items'>
      {p.items.map((n) => (
        <Row key={n.id} node={n} depth={0} copyButton={copyButton} {...p} />
      ))}
    </ul>
  )
}

function Row(p: RowProps & { node: Node }) {
  return Tree.isGroup(p.node) ? (
    <GroupRow {...p} group={p.node} />
  ) : (
    <SecretRow {...p} secret={p.node} />
  )
}

function GroupRow(p: RowProps & { group: Group }) {
  const { group: g } = p
  return (
    <li className='grp'>
      <Disclosure
        isExpanded={!p.folded.has(g.id)}
        onExpandedChange={(open) => p.onFold(g.id, !open)}
      >
        <div className='grp-row'>
          <Heading level={3} className='grp-h'>
            <Button slot='trigger' className='grp-head'>
              <Icon name='chev' className='chev' />
              <Icon name='folder' className='folder' />
              <span className='grp-name'>{g.name}</span>
              <span className='grp-count'>{Tree.countSecrets(g.items)}</span>
            </Button>
          </Heading>
          <IconButton
            icon='plus'
            label={`Добавить в группу «${g.name}»`}
            tip='Добавить в эту группу'
            className='grp-add'
            onPress={() => p.onAdd(g.id)}
          />
        </div>
        <DisclosurePanel>
          <ul className='items sub'>
            {g.items.map((n) => (
              <Row key={n.id} {...p} node={n} depth={p.depth + 1} />
            ))}
            {!g.items.length && <li className='none'>Пусто</li>}
          </ul>
        </DisclosurePanel>
      </Disclosure>
    </li>
  )
}

// Подробности и показанные значения живут только в состоянии строки: при закрытии сейфа список
// размонтируется, и всё раскрытое закрывается само
function SecretRow(p: RowProps & { secret: Secret }) {
  const { secret: it } = p
  const [shown, setShown] = useState(false)
  const [open, setOpen] = useState(false)
  const [shownFields, setShownFields] = useState<Set<string>>(new Set())
  const phone = it.type === 'phone' ? parsePhone(it.value) : null
  const fields: Field[] = [
    ...(phone
      ? [
          { id: 'phone-digits', name: 'Без плюса', value: phone.digits },
          { id: 'phone-national', name: 'Без кода', value: phone.national }
        ]
      : []),
    ...(it.fields ?? [])
  ]
  // Поля могли удалить, пока подробности были открыты
  const isOpen = open && fields.length > 0
  const panelId = useId()
  const toggleField = (id: string) =>
    setShownFields((s) =>
      s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])
    )
  return (
    // --lvl: значения во вложенных группах на одной вертикали с верхними
    <li
      className={`item${isOpen ? ' open' : ''}`}
      data-secret={it.id}
      style={{ '--lvl': p.depth } as React.CSSProperties}
    >
      {fields.length ? (
        <Button
          className='name name-btn'
          aria-label={`${it.name}, полей: ${fields.length}`}
          aria-expanded={isOpen}
          {...(isOpen ? { 'aria-controls': panelId } : {})}
          onPress={() => {
            setOpen(!isOpen)
            setShownFields(new Set())
          }}
        >
          <span>{it.name}</span>
          <span className='fld-count'>{fields.length}</span>
          <Icon name='chev' className='chev' />
        </Button>
      ) : (
        <span className='name'>{it.name}</span>
      )}
      {phone ? (
        <span className='value'>{phone.full}</span>
      ) : it.value ? (
        <span className={`value${shown ? '' : ' masked'}`}>
          {shown ? it.value : '••••••••'}
        </span>
      ) : (
        <span className='value' />
      )}
      <span className='acts'>
        {phone ? (
          <IconButton
            icon='copy'
            label={`Скопировать номер целиком ${phone.full}`}
            {...p.copyButton(panelId, phone.full)}
          />
        ) : it.value ? (
          <>
            <IconButton
              icon={shown ? 'hide' : 'show'}
              label={shown ? 'Скрыть' : 'Показать'}
              onPress={() => setShown(!shown)}
            />
            <IconButton
              icon='copy'
              label='Скопировать'
              {...p.copyButton(panelId, it.value)}
            />
          </>
        ) : (
          <>
            <span className='gap' />
            <span className='gap' />
          </>
        )}
        <IconButton
          icon='edit'
          label='Изменить'
          data-act='edit'
          onPress={() => p.onEdit(it)}
        />
        <IconButton
          icon='del'
          label='Удалить'
          danger
          onPress={() => p.onDelete(it)}
        />
      </span>
      {isOpen && (
        <ul className='flds' id={panelId} aria-label={`Поля: ${it.name}`}>
          {fields.map((f) => (
            <FieldRow
              key={f.id}
              field={f}
              shown={!f.hidden || shownFields.has(f.id)}
              onToggle={() => toggleField(f.id)}
              copyButton={p.copyButton}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

function FieldRow({
  field: f,
  shown,
  onToggle,
  copyButton
}: {
  field: Field
  shown: boolean
  onToggle: () => void
  copyButton: RowProps['copyButton']
}) {
  const id = useId()
  return (
    <li className='fld'>
      <span className='fld-name'>{f.name}</span>
      <span className={`value${shown ? '' : ' masked'}`}>
        {shown ? f.value : '••••••••'}
      </span>
      <span className='acts'>
        {f.hidden ? (
          <IconButton
            icon={shown ? 'hide' : 'show'}
            label={`${shown ? 'Скрыть' : 'Показать'}: ${f.name}`}
            tip={shown ? 'Скрыть' : 'Показать'}
            onPress={onToggle}
          />
        ) : (
          <span className='gap' />
        )}
        <IconButton
          icon='copy'
          label={`Скопировать: ${f.name}`}
          tip='Скопировать'
          {...copyButton(id, f.value)}
        />
      </span>
    </li>
  )
}
