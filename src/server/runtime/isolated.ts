import type { Runtime } from '../../shared/runtime'
import { confinement } from '../isolation/docker'
import { currentImage, imageBuilding } from '../isolation/image'

export async function readIsolatedRuntime() {
  const image = currentImage()
  const id = (await Bun.$`docker image ls -q --no-trunc ${image}`.text()).trim()
  if (!id) return imageBuilding() ? ('building' as const) : ('missing' as const)

  const format = '{{.Size}} {{.Created}}'
  const [size, created] = (await Bun.$`docker image inspect --format ${format} ${id}`.text())
    .trim()
    .split(' ')
  const probe = Bun.file(import.meta.dir + '/runtime.ts')
  const runtime: Runtime =
    await Bun.$`docker run --rm --pull=never -i ${confinement} --entrypoint bun ${id} - < ${probe}`.json()
  return { ...runtime, image: { size: Number(size), created } }
}
