import type { Runtime } from '../../shared/runtime'
import { confinement } from '../isolation/docker'
import { currentImage, imageBuilding } from '../isolation/image'

async function docker(args: string[], stdin?: Bun.BunFile) {
  const child = Bun.spawn(['docker', ...args], {
    stdin: stdin ?? 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 5000,
    killSignal: 'SIGKILL',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code !== 0) throw new Error(`docker ${args[0]}: ${child.signalCode || stderr.trim() || code}`)
  return stdout.trim()
}

export async function readIsolatedRuntime() {
  const image = currentImage()
  const id = await docker(['image', 'ls', '-q', '--no-trunc', image])
  if (!id) return imageBuilding() ? ('building' as const) : ('missing' as const)

  const format = '{{.Size}} {{.Created}}'
  const [size, created] = (await docker(['image', 'inspect', '--format', format, id])).split(' ')
  const probe = Bun.file(import.meta.dir + '/runtime.ts')
  const runtime: Runtime = JSON.parse(
    await docker(
      ['run', '--rm', '--pull=never', '-i', ...confinement, '--entrypoint', 'bun', id, '-'],
      probe,
    ),
  )
  return { ...runtime, image: { size: Number(size), created } }
}
