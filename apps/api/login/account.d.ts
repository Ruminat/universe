type Account = {
  context?: string
  userId?: string
  email?: string
  legacyOwner?: boolean
  admin?: boolean
  canInvite?: boolean
  googleEnabled?: boolean
}
export function loginDestination(hash: string, origin: string): URL
export function clearFlashcardQueue(userId?: string): void
export function notifySignedIn(account: Account): void
export function notifySignedOut(account: Account): void
export type LogoutAction = 'logout' | 'logout-all'
export function revokeSession(
  account: Account,
  action: LogoutAction
): Promise<void>
export function mountEmailCode(
  root: HTMLElement,
  onVerified: (
    account: Account & { authenticated: true },
    otherTab?: boolean
  ) => void | Promise<void>,
  signal: AbortSignal,
  notice?: { email?: string },
  localAdminEmail?: string,
  googleEnabled?: boolean
): void
export function mountSettings(
  root: HTMLElement,
  account: Account,
  request: (path: string, init: RequestInit) => Promise<Response>,
  onLogout: (action: LogoutAction) => Promise<void>,
  signal: AbortSignal,
  onBusyChange?: (busy: boolean) => void
): void
