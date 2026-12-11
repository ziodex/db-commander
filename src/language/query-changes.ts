import type { DatabaseEngine, SessionInfo } from '../shared/contracts'
import { parameterTokens } from '../shared/parameters'
import { executionUnits } from './execution'

const rowChanges = new Set(['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'REPLACE', 'UPSERT'])
const objectChanges = new Set(['CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'RENAME', 'COMMENT', 'GRANT', 'REVOKE', 'DENY'])
const otherChanges = new Set(['CALL', 'EXEC', 'EXECUTE', 'DO', 'LOAD', 'IMPORT', 'RESTORE', 'VACUUM', 'REINDEX', 'ANALYZE', 'REFRESH'])
const batchChanges = /^(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|DENY|EXEC|EXECUTE|RESTORE|BULK)$/

/** Detect SQL with visible write intent. Routine and function bodies may be opaque to the editor. */
export function mayChangeDatabase(sql: string, engine: DatabaseEngine, mode?: SessionInfo['mysqlSqlMode']): boolean {
  let statements: string[]
  try { statements = executionUnits(sql, engine, mode).map(unit => unit.sql) }
  catch { statements = [sql] } // Let the driver report any syntax errors.
  return statements.some(statement => {
    const { tokens, refs } = parameterTokens(statement, engine, mode?.noBackslashEscapes, mode?.ansiQuotes)
    if ((engine === 'mysql' || engine === 'mariadb') && tokens.some(token => token.kind === 'comment' && /^\/\*(?:!|M!)/i.test(token.text))) return true
    const parameters = new Set(refs.map(ref => ref.start + 1))
    // Keep token positions across quoted names, strings and binds without reading them as commands.
    const words = tokens.filter(token => token.kind !== 'comment').map(token =>
      token.kind === 'word' && !parameters.has(token.start) ? token.text.toUpperCase() : token.kind === 'symbol' ? token.text : '')
    return statementChangesDatabase(words, engine)
  })
}

function statementChangesDatabase(words: string[], engine: DatabaseEngine): boolean {
  if (words[0] === 'EXPLAIN') {
    if (engine === 'sqlite') return false
    if (words[1] === 'ANALYZE') words = words.slice(words[2] === 'VERBOSE' ? 3 : 2)
    else if (words[1] === '(') {
      const end = words.indexOf(')', 2), analyze = words.indexOf('ANALYZE', 2)
      if (analyze === -1 || end < analyze || ['FALSE', 'OFF', '0'].includes(words[analyze + 1])) return false
      words = words.slice(end + 1)
    } else return false
  }
  const first = words[0], serverBatch = engine === 'sqlserver' || engine === 'azure-sql'
  if (rowChanges.has(first) || objectChanges.has(first) || otherChanges.has(first)) return true
  if ((first === 'BEGIN' || first === 'DECLARE') && engine === 'oracle') return true

  let depth = 0, select = false
  for (const [index, word] of words.entries()) {
    if (word === '(') depth++
    if (word === ')') depth--
    // PostgreSQL permits writes inside a CTE as well as after the final CTE.
    if (first === 'WITH' && rowChanges.has(word) &&
      (depth === 0 && words[index - 1] === ')' || depth === 1 && words[index - 1] === '(' && ['AS', 'MATERIALIZED'].includes(words[index - 2]))) return true
    if (depth !== 0) continue
    if (word === ';') select = false
    if (word === 'SELECT') select = true
    if (word === 'INTO' && select && (serverBatch || engine === 'postgres' || engine === 'duckdb')) return true
    if (word === 'FROM' && first === 'COPY') return true
    // T-SQL batches can omit semicolons, including before a write.
    if (serverBatch && batchChanges.test(word) && (word !== 'UPDATE' || words[index + 1] !== '(')) return true
  }
  return false
}
