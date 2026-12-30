import { Component, Suspense, type ReactNode } from 'react'
import { Button } from 'react-aria-components'
import type * as V from '../../lib/vault'
import type { Card, VaultAppearance } from '../../lib/vault-setup'
import * as Tree from '../../lib/vault-tree'
import DeleteConfirmation from './DeleteConfirmation'
import { List } from './List'
import { VaultPending } from './ui'
import {
  GroupEditor,
  ImportForm,
  KeyView,
  RepinForm,
  SecretDialog,
  SetupForm,
  type VaultPanel,
  type VaultView
} from './vault-views'

export default function SecretsBody({
  fold,
  view,
  unlocking,
  error,
  draft,
  appearance,
  onPreview,
  expected,
  pinSource,
  deviceOnly,
  focusTarget,
  cancel,
  say,
  onRetry,
  onCreate,
  onImport,
  data,
  panel,
  setPanel,
  notice,
  lastError,
  setDialogDirty,
  onSaveSecret,
  onRepin,
  onDeleteSecret,
  folded,
  onFold,
  onCopy,
  device,
  onCopyKey,
  onKeyDone,
  geOpen,
  onSaveGroups,
  onCloseGroups
}: {
  fold: HTMLElement | null
  view: VaultView
  unlocking: boolean
  error: string
  draft: boolean
  appearance: VaultAppearance
  onPreview: (value: VaultAppearance) => void
  expected: string | undefined
  pinSource: Card | undefined
  deviceOnly: boolean
  focusTarget: VaultView | undefined
  cancel: () => void
  say: (text: string, bad?: boolean, sticky?: boolean) => void
  onRetry: () => void
  onCreate: (
    p: string,
    separateKey: boolean,
    separatePin: boolean,
    appearance: VaultAppearance
  ) => Promise<void>
  onImport: (raw: string, expectedKey?: string) => void
  data: V.Vault | null
  panel: VaultPanel
  setPanel: (panel: VaultPanel) => void
  notice: string
  lastError: () => string
  setDialogDirty: (dirty: boolean) => void
  onSaveSecret: (
    editing: V.Secret | null,
    name: string,
    value: string,
    fields: V.Field[],
    groupId: string | null,
    phone: boolean
  ) => Promise<boolean>
  onRepin: (pin: string) => Promise<boolean>
  onDeleteSecret: (secret: V.Secret, signal: AbortSignal) => Promise<void>
  folded: Set<string>
  onFold: (id: string, closed: boolean) => void
  onCopy: (text: string, message: string) => Promise<boolean>
  device: string
  onCopyKey: () => void
  onKeyDone: () => void
  geOpen: boolean
  onSaveGroups: (items: V.Node[]) => Promise<{ ok: boolean; fresh?: V.Node[] }>
  onCloseGroups: () => void
}) {
  return (
    <>
      <LoadFailed>
        <Suspense fallback={<VaultPending fold={fold} />}>
          {(view === 'loading' ||
            (view === 'locked' && (unlocking || deviceOnly))) && (
            <VaultPending fold={fold} />
          )}
          {view === 'error' && (
            <div data-show>
              <p className='muted'>{error}</p>
              <Button onPress={onRetry}>Повторить</Button>
            </div>
          )}
          {draft && view === 'setup' && (
            <div data-show>
              <SetupForm
                say={say}
                onCreate={onCreate}
                appearance={appearance}
                onPreview={onPreview}
                expected={draft ? expected : undefined}
                pinSource={pinSource}
                onImport={onImport}
                deviceOnly={deviceOnly}
                autoFocus={focusTarget === 'setup'}
                cancel={draft ? cancel : undefined}
              />
            </div>
          )}
          {view === 'import' && (
            <div data-show>
              <ImportForm
                autoFocus={focusTarget === 'import'}
                onImport={(k) => onImport(k)}
              />
            </div>
          )}
          {view === 'open' && data && (
            <div>
              <Suspense fallback={null}>
                {panel?.kind === 'edit' && (
                  <SecretDialog
                    key={panel.secret?.id ?? `new-${panel.group}`}
                    items={data.items}
                    secret={panel.secret}
                    group={panel.group}
                    onSave={(name, value, fields, g, phone) =>
                      onSaveSecret(panel.secret, name, value, fields, g, phone)
                    }
                    notice={notice}
                    lastError={lastError}
                    onDirty={setDialogDirty}
                    onClose={() => {
                      setDialogDirty(false)
                      setPanel(null)
                    }}
                  />
                )}
                {panel?.kind === 'repin' && (
                  <RepinForm
                    say={say}
                    onSave={onRepin}
                    onCancel={() => setPanel(null)}
                  />
                )}
                {panel?.kind === 'delete' && (
                  <DeleteConfirmation
                    title={`Удалить «${panel.secret.name}»?`}
                    close={() => setPanel(null)}
                    remove={(signal) => onDeleteSecret(panel.secret, signal)}
                  />
                )}
              </Suspense>
              <List
                items={data.items}
                folded={folded}
                onFold={onFold}
                onAdd={(g) =>
                  setPanel({ kind: 'edit', secret: null, group: g })
                }
                onEdit={(s) =>
                  setPanel({
                    kind: 'edit',
                    secret: s,
                    group: Tree.find(data.items, s.id)?.parent?.id ?? null
                  })
                }
                onDelete={(s) => setPanel({ kind: 'delete', secret: s })}
                onCopy={(text) => onCopy(text, 'Скопировано')}
              />
              {!data.items.length && (
                <p className='muted'>
                  Пока пусто. Нажми «Добавить» в заголовке.
                </p>
              )}
            </div>
          )}
          {view === 'key' && (
            <KeyView
              device={device}
              autoFocus={focusTarget === 'key'}
              onCopy={onCopyKey}
              onDone={onKeyDone}
            />
          )}
        </Suspense>
      </LoadFailed>

      {geOpen && data && (
        <LoadFailed>
          <Suspense fallback={null}>
            <GroupEditor
              items={data.items}
              notice={notice}
              lastError={lastError}
              onSave={onSaveGroups}
              onClose={onCloseGroups}
            />
          </Suspense>
        </LoadFailed>
      )}
    </>
  )
}

// Кусок кода не загрузился: обычно сайт обновился, а вкладка открыта со старой версией
class LoadFailed extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div data-show>
        <p className='muted'>
          Не загрузилась часть карточки — скорее всего, сайт обновился. Обнови
          страницу.
        </p>
        <Button onPress={() => location.reload()}>Обновить</Button>
      </div>
    )
  }
}
