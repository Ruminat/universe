import type { Page } from '@playwright/test'

export const cookie = {
  name: '__Host-universe',
  value: 'universe-browser-other-session',
  url: 'https://localhost:14321',
  secure: true,
  httpOnly: true,
  sameSite: 'Strict' as const
}

export async function cachedVaults() {
  const name = (await indexedDB.databases()).find((db) =>
    db.name?.startsWith('universe-cards.')
  )!.name!
  return new Promise<{ rev: number; blob: string }[]>((resolve, reject) => {
    const open = indexedDB.open(name)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('records')
      const rows = tx
        .objectStore('records')
        .getAll(IDBKeyRange.bound('universe-vault/', 'universe-vault/\uffff'))
      tx.oncomplete = () => {
        db.close()
        resolve(rows.result.map((row) => row.body).filter(Boolean))
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

export async function choose(page: Page, name: string) {
  await page.getByRole('button', { name: 'Добавить карточку' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
