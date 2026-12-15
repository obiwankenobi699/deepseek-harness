/** Offline diagnostics for one JSONL session in a stopped harness. */

import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { interruptedTurnClosers, type SessionId, SESSION_FORMAT_VERSION, TOOL_OUTCOME_UNKNOWN } from '@deepseek-ai/dsh-session'
import { SessionFormatUnsupportedError, SessionPersistenceCorruptionError } from '@deepseek-ai/dsh-session-persistence'
import { JsonlSessionPersistence } from '@deepseek-ai/dsh-session-persistence-jsonl'

async function diagnose(args: string[]): Promise<number> {
  const [root, id, compression = 'zstd'] = args
  if (!root || !id || args.length > 3 || (compression !== 'none' && compression !== 'zstd')) {
    console.error('Usage: pnpm exec tsx scripts/dsh-session-doctor.ts <root> <session-id> [zstd|none]')
    return 2
  }

  const ctx = new Context()
  try {
    const backend = new JsonlSessionPersistence(ctx, { root, compression })
    const sessionId = brandString<SessionId>(id)
    const path = await backend.resolveCurrentLog(sessionId)
    if (!path) {
      console.error(`No v${SESSION_FORMAT_VERSION} log found. Check the root, session ID and writer version.`)
      return 2
    }
    const stored = await backend.readStoredLog(path, sessionId)
    const closers = interruptedTurnClosers(stored.events)
    console.log(`Readable prefix: ${stored.events.length} events.`)
    if (stored.tornTruncateTo === undefined && closers.length === 0) return 0

    if (stored.tornTruncateTo !== undefined) console.log('Incomplete or invalid tail. Recovery may discard trailing data.')
    if (closers.length) console.log('Interrupted turn. Resume can add missing closing events.')
    if (closers.some(event => event.type === 'tool/result' && event.data.error?.code === TOOL_OUTCOME_UNKNOWN)) {
      console.log('A tool may have run. Check its effects before retrying.')
    }
    console.log('Back up the stopped session directory before trying normal resume.')
    return 1
  } catch (error) {
    // Parser errors and filesystem paths can contain private session data.
    if (error instanceof SessionFormatUnsupportedError) {
      console.error('Unsupported session format. Use the harness version that wrote this log.')
    } else if (error instanceof Error && error.message.startsWith('session artifact ')) {
      console.error('Encoding mismatch. Use zstd for .jsonl.zstd or none for .jsonl.')
    } else if (error instanceof SessionPersistenceCorruptionError) {
      const detail = error.cause instanceof Error ? error.cause.message : ''
      const line = /^corrupt session log: (?:unparsable|invalid) committed event at line (\d+)/.exec(detail)
      const issue = line ? `Invalid committed event at JSONL line ${Number(line[1]) + 1}` : 'Invalid session log'
      console.error(`${issue}. Preserve the original and restore a known-good backup.`)
    } else {
      console.error('Inspection failed. Check permissions, storage layout and compressed data. Preserve the original.')
    }
    return 2
  } finally {
    await ctx.fiber.dispose()
  }
}

process.exitCode = await diagnose(process.argv.slice(2))
