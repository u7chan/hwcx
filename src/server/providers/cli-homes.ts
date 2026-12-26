import { homedir } from 'node:os'

export const agyFolder = '.gemini/antigravity-cli'
export const agyConfigFolder = '.gemini/config'

export const codexHome = process.env.CODEX_HOME || homedir() + '/.codex'
export const claudeHome = process.env.CLAUDE_CONFIG_DIR || homedir() + '/.claude'
export const agyHome = homedir() + '/' + agyFolder
export const claudeConfigFile = (process.env.CLAUDE_CONFIG_DIR || homedir()) + '/.claude.json'
export const agyConfigDir = homedir() + '/' + agyConfigFolder
