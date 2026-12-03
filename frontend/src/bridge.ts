export interface BridgeResult<T = unknown> { ok: boolean; data?: T; error?: string }
export interface NexusBridge {
  getDiagnostics(): string
  scanApps(): string
  listSpaces(search: string, sort: string): string
  createSpace(json: string): string
  updateSpace(json: string): string
  deleteSpace(id: string): string
  pinSpace(id: string, pinned: boolean): string
  touchSpace(id: string): string
  seedDefaults(): string
  listInstances(): string
  createInstance(json: string): string
  deleteInstance(id: string): string
  launchApp(pkg: string, userId: number): string
  provisionWorkProfile(): string
  getStorage(): string
  listActivity(filter: string): string
  setPin(pin: string): string
  verifyPin(pin: string): string
  securityStatus(): string
  setSecurityOptions(autoLock: number, biometric: boolean): string
  authenticateBiometric(): string
  exportBackup(): string
  importBackup(json: string): string
  setPreference(key: string, value: string): string
  getPreference(key: string): string
  requestPinShortcut(pkg: string, userId: number, label: string): string
  getShizukuStatus(): string
  openShizuku(): string
  requestShizukuPermission(): string
  installExistingViaShizuku(pkg: string, userId: number): string
}
declare global { interface Window { NexusBridge?: NexusBridge; onNexusBiometricResult?: (ok: boolean, msg: string) => void; onNexusShizukuPermission?: (granted: boolean) => void; onNexusShizukuInstallResult?: (ok: boolean, msg: string) => void } }
export const hasBridge = (): boolean => typeof window !== 'undefined' && !!window.NexusBridge
export function call<T = unknown>(fn: (b: NexusBridge) => string): BridgeResult<T> {
  if (!window.NexusBridge) return { ok: false, error: 'Bridge Android tidak tersedia (preview browser). Pasang APK Nexus Space di perangkat Android untuk data nyata.' }
  try { return JSON.parse(fn(window.NexusBridge)) as BridgeResult<T> } catch (e) { return { ok: false, error: `Respons bridge tidak valid: ${String(e)}` } }
}
