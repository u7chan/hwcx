import type {
  EnvironmentVariable,
  EnvironmentVariableChange,
  NewEnvironmentVariable,
} from '../../shared/environment'
import { readSettings, writeSettings } from '../settings'
import { decrypt, encrypt } from './encryption'

export type StoredVariable = EnvironmentVariable & { value: string }

const variablesFile = (dir: string) => dir + '/environment.json'

export function storedVariables(dir: string): StoredVariable[] {
  return readSettings(variablesFile(dir), [])
}

function store(dir: string, variables: StoredVariable[]) {
  writeSettings(variablesFile(dir), variables)
}

function storedValue(dir: string, secret: boolean, value: string) {
  return secret ? encrypt(dir, value) : value
}

export function plainValue(dir: string, { secret, value }: StoredVariable) {
  return secret ? decrypt(dir, value) : value
}

export function listVariables(dir: string): EnvironmentVariable[] {
  return storedVariables(dir).map(({ value, ...variable }) =>
    variable.secret ? variable : { ...variable, value },
  )
}

export function addVariable(
  dir: string,
  { value, ...variable }: NewEnvironmentVariable & { value: string },
) {
  store(dir, [
    ...storedVariables(dir),
    {
      id: crypto.randomUUID(),
      ...variable,
      value: storedValue(dir, variable.secret, value),
    },
  ])
}

export function changeVariable(
  dir: string,
  id: string,
  { folder, key, value }: EnvironmentVariableChange,
) {
  store(
    dir,
    storedVariables(dir).map((variable) =>
      variable.id === id
        ? {
            ...variable,
            folder,
            key,
            value: value ? storedValue(dir, variable.secret, value) : variable.value,
          }
        : variable,
    ),
  )
}

export function removeVariable(dir: string, id: string) {
  store(
    dir,
    storedVariables(dir).filter((variable) => variable.id !== id),
  )
}

export function forgetProjectVariables(dir: string, projectId: string) {
  const variables = storedVariables(dir)
  const remaining = variables.filter((variable) => variable.projectId !== projectId)
  if (remaining.length < variables.length) store(dir, remaining)
}
