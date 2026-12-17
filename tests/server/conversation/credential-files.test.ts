import { expect, test } from 'bun:test'
import { isCredentialFile } from '../../../src/server/conversation/credential-files'

test('names that usually hold credentials are recognised', () => {
  const credentials = [
    '.env',
    '.env.local',
    '.envrc',
    'production.env',
    '.npmrc',
    'id_ed25519',
    'server.pem',
    'credentials.json',
    'client_secret_1.json',
    'auth.json',
    'github-token.txt',
    'service-account.json',
    'prod.tfvars',
  ]
  expect(credentials.filter((name) => !isCredentialFile(name))).toEqual([])
  const ordinary = [
    '.env.example',
    '.gitignore',
    '.prettierrc',
    '.eslintrc.json',
    'debug.log',
    'tokenizer.ts',
    'author.md',
    'keyboard.ts',
    'tsconfig.json',
  ]
  expect(ordinary.filter(isCredentialFile)).toEqual([])
})
