import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { IsolationError } from './isolation-error'

const repository = 'hwcx-isolated'
const context = resolve(import.meta.dir, '../../../isolation')
const sources = ['Dockerfile', 'launch.ts', 'home-folder.ts', 'limit-programs.py']

let building: Promise<string> | undefined

export function currentImage() {
  const hash = new Bun.CryptoHasher('sha256')
  for (const name of sources) hash.update(readFileSync(context + '/' + name))
  return `${repository}:${hash.digest('hex').slice(0, 12)}`
}

async function build(image: string) {
  const result = await Bun.$`docker build -q -t ${image} ${context}`.quiet().nothrow()
  if (result.exitCode !== 0) {
    console.error('isolation image', result.stderr.toString())
    throw new IsolationError('隔離環境のイメージを作れませんでした')
  }
  const tags = await Bun.$`docker image ls ${repository} --format {{.Repository}}:{{.Tag}}`
    .quiet()
    .nothrow()
    .text()
  const outdated = tags.split('\n').filter((tag) => tag && tag !== image)
  if (outdated.length) await Bun.$`docker image rm ${outdated}`.quiet().nothrow()
  return image
}

export async function prepareImage() {
  const image = currentImage()
  const found = await Bun.$`docker image inspect ${image}`.quiet().nothrow()
  if (found.exitCode === 0) return image
  return (building ??= build(image).finally(() => {
    building = undefined
  }))
}

export function imageBuilding() {
  return !!building
}
