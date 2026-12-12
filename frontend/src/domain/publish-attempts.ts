import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

// 发布登记的办理记录：每一次拒办、办结都按原登记留痕，
// 交接单续办视图和刊发办理都从这里读取真实办理结果。
export const ATTEMPT_STORE = 'publish-attempts'

export type AttemptResult = '拒办' | '办结'

export interface PublishAttempt {
  id: number
  publishId: number
  code: string
  seq: number
  result: AttemptResult
  reason: string
  operator: string
  time: string
  handover: string
}

function toAttempt(row: EntryRow): PublishAttempt {
  return {
    id: Number(row.id),
    publishId: Number(row['发布登记'] ?? 0),
    code: String(row['公报编号'] ?? ''),
    seq: Number(row['办理次序'] ?? 0),
    result: String(row.status) === '办结' ? '办结' : '拒办',
    reason: String(row['办理说明'] ?? ''),
    operator: String(row['办理人'] ?? ''),
    time: String(row['办理时间'] ?? ''),
    handover: String(row['交接标识'] ?? ''),
  }
}

export function listPublishAttempts(): PublishAttempt[] {
  return listRows(ATTEMPT_STORE)
    .map(toAttempt)
    .sort((a, b) => a.id - b.id)
}

export function attemptsForCode(code: string): PublishAttempt[] {
  return listPublishAttempts().filter((attempt) => attempt.code === code)
}

export function attemptsForPublication(publishId: number): PublishAttempt[] {
  return listPublishAttempts().filter((attempt) => attempt.publishId === publishId)
}

export function formalAttemptFor(publishId: number): PublishAttempt | null {
  return attemptsForPublication(publishId).find((attempt) => attempt.result === '办结') ?? null
}

export function recordPublishAttempt(input: {
  publishId: number
  code: string
  result: AttemptResult
  reason: string
  operator: string
  handover?: string
}): PublishAttempt {
  const rows = listRows(ATTEMPT_STORE)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const seq =
    Math.max(
      0,
      ...rows
        .filter((row) => Number(row['发布登记']) === input.publishId)
        .map((row) => Number(row['办理次序']) || 0),
    ) + 1
  const attempt: PublishAttempt = {
    id,
    seq,
    publishId: input.publishId,
    code: input.code,
    result: input.result,
    reason: input.reason,
    operator: input.operator,
    time: new Date().toISOString(),
    handover: input.handover ?? '',
  }
  const row: EntryRow = {
    id: attempt.id,
    status: attempt.result,
    pending: false,
    abnormal: attempt.result === '拒办',
    '公报编号': attempt.code,
    '发布登记': attempt.publishId,
    '办理次序': attempt.seq,
    '办理人': attempt.operator,
    '办理说明': attempt.reason,
    '办理时间': attempt.time,
    '交接标识': attempt.handover,
  }
  saveRows(ATTEMPT_STORE, [...rows, row])
  return attempt
}
