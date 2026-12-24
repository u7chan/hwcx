import { homedir } from 'node:os'

export const codexHome = process.env.CODEX_HOME || homedir() + '/.codex'
export const claudeHome = process.env.CLAUDE_CONFIG_DIR || homedir() + '/.claude'
export const agyHome = homedir() + '/.gemini/antigravity-cli'
export const claudeConfigFile = (process.env.CLAUDE_CONFIG_DIR || homedir()) + '/.claude.json'
export const agyConfigDir = homedir() + '/.gemini/config'
