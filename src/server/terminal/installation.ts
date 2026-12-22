import { providerLabels, type Provider } from '../../shared/project'

export class NotInstalledError extends Error {
  constructor(name: string, command: string) {
    super(`${name} が未導入です。\nサーバーに ${command} コマンドが見つかりません`)
  }
}

export function isCommandMissing(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

export function isHcInstalled() {
  return !!Bun.which('hc', { PATH: process.env.PATH })
}

export function requireHc() {
  if (!isHcInstalled()) throw new NotInstalledError('herdr-core', 'hc')
}

const reportMissingCommand = 'command -v "$1" >/dev/null || echo missing'

export async function requireCli(cli: Provider) {
  const report = await Bun.$`hc exec -- sh -c ${reportMissingCommand} sh ${cli}`.quiet().text()
  if (report.trim() === 'missing') throw new NotInstalledError(providerLabels[cli], cli)
}
