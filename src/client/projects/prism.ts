import './prism-global'
import 'prismjs/components/prism-css-extras'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-jsx'
import 'prismjs/components/prism-tsx'
import 'prismjs/components/prism-json'
import 'prismjs/components/prism-yaml'
import 'prismjs/components/prism-markdown'
import 'prismjs/components/prism-scss'
import 'prismjs/components/prism-bash'
import 'prismjs/components/prism-python'
import 'prismjs/components/prism-go'
import 'prismjs/components/prism-rust'
import 'prismjs/components/prism-java'
import 'prismjs/components/prism-kotlin'
import 'prismjs/components/prism-c'
import 'prismjs/components/prism-cpp'
import 'prismjs/components/prism-csharp'
import 'prismjs/components/prism-ruby'
import 'prismjs/components/prism-markup-templating'
import 'prismjs/components/prism-php'
import 'prismjs/components/prism-swift'
import 'prismjs/components/prism-sql'
import 'prismjs/components/prism-toml'
import 'prismjs/components/prism-ini'
import 'prismjs/components/prism-docker'
import 'prismjs/components/prism-makefile'
import 'prismjs/components/prism-diff'
import 'prismjs/components/prism-graphql'
import 'prismjs/components/prism-lua'
import 'prismjs/components/prism-powershell'
import Prism from 'prismjs'

const blockText =
  /(?<=^([ \t]*)(?:(?:\S.*)?[:-][ \t]+)?[|>][+-]?\d?[+-]?(?:[ \t]+#.*)?\n)(?:(?:\1[ \t]+\S.*|[ \t]*)\n)*\1[ \t]+\S.*/m

Object.assign(Prism.languages.yaml, {
  scalar: { pattern: blockText, alias: 'string' },
  comment: { pattern: /(^|\s)#.*/m, lookbehind: true },
})

export default Prism
