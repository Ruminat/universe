import { lazy } from 'react'
import type * as V from '../../lib/vault'

export type VaultView =
  'loading' | 'error' | 'setup' | 'import' | 'locked' | 'open' | 'key'

export type VaultPanel =
  | { kind: 'edit'; secret: V.Secret | null; group: string | null }
  | { kind: 'delete'; secret: V.Secret }
  | { kind: 'repin' }
  | null

// Формы, редактор групп и экран ключа нужны не при каждом заходе — грузятся отдельно, когда понадобятся
export const loadForms = () => import('./Forms')
export const loadEditor = () => import('./GroupEditor')
export const loadDialog = () => import('./SecretDialog')
export const loadKey = () => import('./KeyView')

export const SecretDialog = lazy(() =>
  loadDialog().then((m) => ({ default: m.SecretDialog }))
)
export const RepinForm = lazy(() =>
  loadForms().then((m) => ({ default: m.RepinForm }))
)
export const SetupForm = lazy(() =>
  loadForms().then((m) => ({ default: m.SetupForm }))
)
export const ImportForm = lazy(() =>
  loadForms().then((m) => ({ default: m.ImportForm }))
)
export const GroupEditor = lazy(() =>
  loadEditor().then((m) => ({ default: m.GroupEditor }))
)
export const KeyView = lazy(loadKey)

// Экран из отдельного куска показываем, когда кусок уже загружен: иначе фокусу не на что встать
export const viewLoaders: Partial<Record<VaultView, () => Promise<unknown>>> = {
  setup: loadForms,
  import: loadForms,
  key: loadKey
}
