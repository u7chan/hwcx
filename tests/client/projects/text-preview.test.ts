import { expect, test } from 'bun:test'
import { parseCsv } from '../../../src/client/projects/csv'
import { decodeText } from '../../../src/client/projects/decode-text'
import { lineIndents } from '../../../src/client/projects/indents'
import { highlightLines, languageNamed, languageOfFile } from '../../../src/client/projects/syntax'

test('CSV keeps commas, quotes and line breaks inside quoted fields', () => {
  expect(parseCsv('name,memo\r\n"a, b","1\n2 ""x"""\r\n,\n')).toEqual([
    ['name', 'memo'],
    ['a, b', '1\n2 "x"'],
    ['', ''],
  ])
  expect(parseCsv('a,"b')).toEqual([['a', '"b']])
  expect(parseCsv('')).toEqual([])
})

const marked = (lines: string[], path: string) =>
  highlightLines(lines, languageOfFile(path)).map((tokens) =>
    tokens.map(({ text, kind }) => (kind ? `<${kind}:${text}>` : text)).join(''),
  )

test('JSON marks keys, strings and literals', () => {
  expect(marked(['{"a": "b: 1", "n": -1.5e3, "ok": [true, null]}'], 'a.json')).toEqual([
    '{<key:"a">: <string:"b: 1">, <key:"n">: <literal:-1.5e3>, <key:"ok">: [<literal:true>, <literal:null>]}',
  ])
})

test('YAML marks comments and block text without touching plain values', () => {
  const lines = [
    'run: | # note',
    '  echo: hi',
    '',
    '  # text',
    '',
    '- url: http://x/#y',
    '  day: 2026-12-15',
    "  tag: '#1'",
    '  n: 3 # three',
  ]
  expect(marked(lines, 'a.yml')).toEqual([
    '<key:run>: | <comment:# note>',
    '<string:  echo: hi>',
    '',
    '<string:  # text>',
    '',
    '- <key:url>: http://x/#y',
    '  <key:day>: <literal:2026-12-15>',
    "  <key:tag>: <string:'#1'>",
    '  <key:n>: <literal:3> <comment:# three>',
  ])
})

test('code keeps its kind across lines and treats JSX text as plain', () => {
  const lines = [
    '/* a',
    '   b */ const s = `x ${y}',
    'z`',
    'const A = () => <p class="a">it\'s for {1}</p>',
  ]
  expect(marked(lines, 'src/a.tsx')).toEqual([
    '<comment:/* a>',
    '<comment:   b */> <keyword:const> s = <string:`x >${y}',
    '<string:z`>',
    '<keyword:const> <function:A> = () => <keyword:<p ><key:class><string:="a"><keyword:>>it\'s for {<literal:1>}<keyword:</p>>',
  ])
})

test('languages come from file names and code block labels', () => {
  const files = ['a/Dockerfile.dev', 'Makefile', '.zshrc', 'a.HTML', 'LICENSE', 'a.constructor']
  expect(files.map(languageOfFile)).toEqual([
    'docker',
    'makefile',
    'bash',
    'markup',
    undefined,
    undefined,
  ])
  expect(['TypeScript', 'c++', ''].map(languageNamed)).toEqual(['typescript', 'cpp', undefined])
})

test('text is read as UTF-8 first, then as Shift_JIS', () => {
  const decode = (...bytes: number[]) => decodeText(new Uint8Array(bytes).buffer)
  expect(decode(0xef, 0xbb, 0xbf, 0xe5, 0xa3, 0xb2)).toEqual({ text: '売', encoding: 'UTF-8' })
  expect(decode(0x94, 0x84, 0x8f, 0xe3)).toEqual({ text: '売上', encoding: 'Shift_JIS' })
  expect(decode(0x61, 0xff).encoding).toBe('文字コード不明')
})

test('blank lines continue the indent shared by their neighbors', () => {
  expect(lineIndents(['a:', '  b:', '', '    c: 1', '', 'd: 2'])).toEqual({
    widths: [0, 2, 2, 4, 0, 0],
    unit: 2,
  })
  expect(lineIndents(['{', '\t"a": 1', '}'])).toEqual({ widths: [0, 4, 0], unit: 4 })
  expect(lineIndents(['{}']).unit).toBe(0)
})

test('very long lines stay unhighlighted', () => {
  const line = '"\\'.repeat(5000)
  expect(highlightLines([line, '1'], 'json')).toEqual([
    [{ text: line }],
    [{ text: '1', kind: 'literal' }],
  ])
})
