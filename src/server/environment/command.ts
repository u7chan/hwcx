import { createMasker } from './masking'
import { variablesAt } from './scope'
import { plainValue, type StoredVariable } from './variables'

const usage = `Usage:
  hwcx-env -- <command> [arguments]  Run a command with the environment variables registered in hwcx
  hwcx-env list                      List the variables available in the current folder`

const failedExitCode = 1
const usageExitCode = 2
const commandNotFoundExitCode = 127

function report(message: string) {
  console.error('hwcx-env: ' + message)
}

function scopeName({ projectId, folder }: StoredVariable) {
  return projectId ? 'project' + (folder && ':' + folder) : 'global'
}

function list(dir: string) {
  const variables = variablesAt(dir, process.cwd())
  if (!variables.length) report('no variables are registered for this folder')
  for (const variable of variables) {
    const { key, secret, value } = variable
    const entry = secret ? key : `${key}=${JSON.stringify(value)}`
    console.log([entry, secret ? 'secret' : 'variable', scopeName(variable)].join('\t'))
  }
  return 0
}

function resolveValues(dir: string) {
  const values: Record<string, string> = Object.create(null)
  const secrets: string[] = []
  const setByShell: string[] = []
  const unreadable: string[] = []
  for (const variable of variablesAt(dir, process.cwd())) {
    const { key, secret } = variable
    const shellValue = Object.hasOwn(process.env, key) ? process.env[key] : undefined
    const value = shellValue ?? plainValue(dir, variable)
    if (value === null) unreadable.push(key)
    else {
      if (shellValue !== undefined) setByShell.push(key)
      else values[key] = value
      if (secret) secrets.push(value)
    }
  }
  return { values, secrets, setByShell, unreadable }
}

async function relay(
  source: ReadableStream<Uint8Array>,
  destination: NodeJS.WriteStream,
  masker: { push: (chunk: Uint8Array) => Buffer; flush: () => Buffer },
) {
  const write = (output: Buffer) =>
    new Promise<void>((resolve) => destination.write(output, () => resolve()))
  for await (const chunk of source) await write(masker.push(chunk))
  await write(masker.flush())
}

function forwardSignals(child: Bun.Subprocess) {
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal))
  process.on('SIGINT', () => {
    if (!process.stdin.isTTY) child.kill('SIGINT')
  })
}

function start(command: string[], values: Record<string, string>, output: 'pipe' | 'inherit') {
  try {
    return Bun.spawn(command, {
      env: { ...process.env, ...values },
      stdin: 'inherit',
      stdout: output,
      stderr: output,
    })
  } catch {
    report(`cannot run ${command[0]}`)
  }
}

async function run(dir: string, command: string[]) {
  const { values, secrets, setByShell, unreadable } = resolveValues(dir)
  if (unreadable.length) {
    report(`cannot decrypt ${unreadable.join(', ')}. Ask the user to set the value again in hwcx`)
    return failedExitCode
  }
  if (setByShell.length) report(`using the value from the shell for ${setByShell.join(', ')}`)
  const createStreamMasker = createMasker(secrets)
  const child = start(command, values, createStreamMasker ? 'pipe' : 'inherit')
  if (!child) return commandNotFoundExitCode
  forwardSignals(child)
  if (createStreamMasker && child.stdout && child.stderr) {
    for (const stream of [process.stdout, process.stderr])
      stream.on('error', () => child.kill('SIGPIPE'))
    await Promise.all([
      relay(child.stdout, process.stdout, createStreamMasker()),
      relay(child.stderr, process.stderr, createStreamMasker()),
    ])
  }
  return child.exited
}

export async function runEnvironmentCommand(dir: string, args: string[]) {
  const command = args[0] === '--' ? args.slice(1) : args
  if (command.length === 1 && command[0] === 'list') return list(dir)
  if (command.length) return run(dir, command)
  console.error(usage)
  return usageExitCode
}
