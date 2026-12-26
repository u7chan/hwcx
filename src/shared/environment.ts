export type EnvironmentVariable = {
  id: string
  projectId?: string
  folder: string
  key: string
  secret: boolean
  value?: string
}

export type EnvironmentVariableChange = Pick<EnvironmentVariable, 'folder' | 'key' | 'value'>
export type NewEnvironmentVariable = Omit<EnvironmentVariable, 'id'>

export type EnvironmentFolder = { path: string; exampleKeys: string[] }

export const maxEnvironmentKeyLength = 128
export const maxEnvironmentValueLength = 8192
export const minMaskedLength = 8

const browserExposedPrefixes = [
  'VITE_',
  'NEXT_PUBLIC_',
  'NUXT_PUBLIC_',
  'EXPO_PUBLIC_',
  'REACT_APP_',
  'VUE_APP_',
  'GATSBY_',
  'PUBLIC_',
]

export function browserExposedPrefix(key: string) {
  return browserExposedPrefixes.find((prefix) => key.startsWith(prefix))
}
