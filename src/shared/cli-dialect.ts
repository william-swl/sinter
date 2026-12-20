export type CliDialect = 'claude' | 'codex'

/** R-PROV-09: the dialect follows the command's file name; the settings page and the CLI provider use this one rule. */
export function cliDialect(command: string): CliDialect {
  const name = (command.split(/[\\/]/).pop() ?? command).toLowerCase()
  return name.includes('codex') ? 'codex' : 'claude'
}
