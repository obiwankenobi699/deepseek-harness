/** Exercise the diagnostic command against real log files without loading a live session. */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { logPath, toHeaderLine } from '../packages/session/session-persistence-jsonl/src/format.ts'
import { compressZstdFrame } from '../packages/session/session-persistence-jsonl/src/zstd.ts'

const id = brandString<SessionId>('private-session')
const header = JSON.stringify(toHeaderLine({ id, isSeeded: false, version: SESSION_FORMAT_VERSION, createdAt: 1 })) + '\n'
const start = '{"type":"turn/start","seq":0,"time":1,"data":{"turn":1}}\n'
const end = '{"type":"turn/end","seq":1,"time":2,"data":{"turn":1}}\n'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function check(bytes: Buffer | string, status: number, compression: 'none' | 'zstd' = 'none'): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-doctor-'))
  roots.push(root)
  const path = logPath(root, undefined, id, compression)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
  const result = spawnSync(process.execPath, [
    '--import', 'tsx/esm', 'scripts/dsh-session-doctor.ts', root, id, compression,
  ], { encoding: 'utf8' })
  if (result.error) throw result.error
  expect(result.status, result.stderr).toBe(status)
  expect(readFileSync(path)).toEqual(Buffer.from(bytes))
  const output = result.stdout + result.stderr
  expect(output).not.toContain(id)
  return output.trim()
}

it('reads a compressed header and append frame', async () => {
  const bytes = Buffer.concat([await compressZstdFrame(header), await compressZstdFrame(start + end)])
  expect(check(bytes, 0, 'zstd')).toBe('Readable prefix: 2 events.')
})

it('reports a partial record and interrupted turn without repairing either', () => {
  expect(check(header + start + '{', 1)).toMatchInlineSnapshot(`
    "Readable prefix: 1 events.
    Incomplete or invalid tail. Recovery may discard trailing data.
    Interrupted turn. Resume can add missing closing events.
    Back up the stopped session directory before trying normal resume."
  `)
})

it('distinguishes a broken committed record from an incomplete tail', () => {
  expect(check(header + 'private-session\n' + end, 2)).toContain('Invalid committed event at JSONL line 2')
})

it('recommends a matching reader for a different format version', () => {
  expect(check(header.replace(`"version":${SESSION_FORMAT_VERSION}`, '"version":999'), 2)).toContain('Unsupported session format')
})

it('warns about possible side effects after a recorded call without a result', () => {
  const message = {
    id: 'request', role: 'assistant', source: { kind: 'model', provider: 'mock', model: 'mock' },
    content: [{ type: 'tool-call', id: 'call', name: 'bash', arguments: '{}' }],
  }
  const events = [
    { type: 'step/start', seq: 1, time: 2, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', seq: 2, time: 3, data: { turn: 1, step: 1, message }, surfaceOp: 'append' },
    { type: 'tool/call', seq: 3, time: 4, data: { turn: 1, step: 1, callId: 'call', name: 'bash', arguments: '{}' } },
  ]
  expect(check(header + start + events.map(event => JSON.stringify(event) + '\n').join(''), 1))
    .toContain('Check its effects before retrying')
})
