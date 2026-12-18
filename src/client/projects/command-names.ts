export type CommandPart = { text: string; isName: boolean }

const separators = ';|&\n('
const assignment = /[A-Za-z_]\w*=/y
const commandName = /[^\s;|&()<>'"\\]+/y

function isRedirectAmpersand(command: string, index: number) {
  return command[index - 1] === '>' || command[index - 1] === '<' || command[index + 1] === '>'
}

export function splitCommandNames(command: string) {
  const parts: CommandPart[] = []
  let plainStart = 0
  let expecting: 'name' | 'args' | 'assignment' = 'name'
  let quote = ''
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\' && quote === '"') i++
      continue
    }
    if (char === '\\') {
      i++
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      if (expecting === 'name') expecting = 'args'
      continue
    }
    if (char === '<' && command[i + 1] === '<') break
    if (separators.includes(char) && !(char === '&' && isRedirectAmpersand(command, i))) {
      expecting = 'name'
      continue
    }
    if (/\s/.test(char)) {
      if (expecting === 'assignment') expecting = 'name'
      continue
    }
    if (expecting !== 'name') continue
    assignment.lastIndex = i
    if (assignment.test(command)) {
      expecting = 'assignment'
      i = assignment.lastIndex - 1
      continue
    }
    commandName.lastIndex = i
    if (commandName.test(command)) {
      parts.push(
        { text: command.slice(plainStart, i), isName: false },
        { text: command.slice(i, commandName.lastIndex), isName: true },
      )
      plainStart = commandName.lastIndex
      i = commandName.lastIndex - 1
    }
    expecting = 'args'
  }
  parts.push({ text: command.slice(plainStart), isName: false })
  return parts
}
