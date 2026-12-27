import { expect, test } from 'bun:test'
import { messagePreviewUrl } from '../../../src/client/ports/preview-url'

const config = {
  range: { first: 3100, last: 3109 },
  urls: ['https://preview-{port}.preview.home.arpa'],
  ports: [],
}

test('preview links retain the local path, query and fragment', () => {
  const url = new URL('http://localhost:3100')
  expect(messagePreviewUrl(url, config, 'hwcx.test')).toBe(
    'https://preview-3100.preview.home.arpa/',
  )
  const page = new URL('http://127.0.0.1:3109//example.com/a?q=1#top')
  expect(messagePreviewUrl(page, config, 'hwcx.test')).toBe(
    'https://preview-3109.preview.home.arpa//example.com/a?q=1#top',
  )
})

test('only configured preview ports are mapped', () => {
  const url = new URL('http://localhost:3100')
  expect(messagePreviewUrl(url, null, 'hwcx.test')).toBeUndefined()
  expect(messagePreviewUrl(url, { ...config, range: null }, 'hwcx.test')).toBeUndefined()
  for (const port of [3099, 3110]) {
    url.port = String(port)
    expect(messagePreviewUrl(url, config, 'hwcx.test')).toBeUndefined()
  }
})

test('template parameters take priority while repeated link parameters and fragments survive', () => {
  const urls = ['https://preview.example/?port={port}#home']
  const url = new URL('http://localhost:3100/app?port=1&q=a&q=b')
  expect(messagePreviewUrl(url, { ...config, urls }, 'hwcx.test')).toBe(
    'https://preview.example/app?port=3100&q=a&q=b#home',
  )
  url.hash = 'top'
  expect(messagePreviewUrl(url, { ...config, urls }, 'hwcx.test')).toBe(
    'https://preview.example/app?port=3100&q=a&q=b#top',
  )
})
