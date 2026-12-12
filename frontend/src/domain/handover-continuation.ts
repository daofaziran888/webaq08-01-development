import { listRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import { lookupPublication, runPublicationOperation, type OperationContext } from './publication-workflow'
import { attemptsForCode, type PublishAttempt } from './publish-attempts'

// 交接单续办：按原交接单列出该稿的校对、审签、发布登记与办理记录，
// 并提供继续签发、继续发布的入口。办理结果（拒办/办结）都写回同一份台账，
// 接班人不关闭交接单也能查到每次实际办理的结果。
export interface HandoverContinuation {
  slip: EntryRow
  code: string
  proofing: EntryRow[]
  approvals: EntryRow[]
  publications: EntryRow[]
  attempts: PublishAttempt[]
  formalAttempt: PublishAttempt | null
  proofingMessage: string
  approvalMessage: string
}

export function handoverContinuation(slipId: number): HandoverContinuation | null {
  const slip = listRows('handover').find(row => Number(row.id) === slipId)
  if (!slip) return null
  const code = String(slip['交接文稿'] ?? '').trim()
  const state = code ? lookupPublication(code) : null
  const attempts = code ? attemptsForCode(code) : []
  return {
    slip,
    code,
    proofing: state?.proofing ?? [],
    approvals: state?.approval ?? [],
    publications: state?.publication ?? [],
    attempts,
    formalAttempt: attempts.find(attempt => attempt.result === '办结') ?? null,
    proofingMessage: state?.proofingResult.message ?? '',
    approvalMessage: state?.approvalResult.reason ?? '',
  }
}

type ContinuationTarget =
  | { ok: true; code: string; operator: string; handover: string }
  | { ok: false; message: string }

function resolveTarget(slipId: number): ContinuationTarget {
  const slip = listRows('handover').find(row => Number(row.id) === slipId)
  if (!slip || slip.status === '已撤回') return { ok: false, message: '找不到可续办的交接单' }
  const code = String(slip['交接文稿'] ?? '').trim()
  if (!code) return { ok: false, message: '这条交接单未填写交接文稿，无法续办' }
  const operator = String(slip['接手编辑'] ?? '').trim() || '值班人'
  return { ok: true, code, operator, handover: String(slip['交接标识'] ?? '') }
}

// 从交接单继续签发：值班人（接手编辑）在交接单上直接签发待办审签。
export function continueSign(slipId: number, approvalId: number): ActionResult {
  const target = resolveTarget(slipId)
  if (!target.ok) return { ok: false, message: target.message }
  return runPublicationOperation(target.code, 'sign', approvalId)
}

// 从交接单继续发布：续办落在原发布登记上，办理人记为交接单的接手编辑。
// 原登记已办结的不再受理，回执说明是哪次办理、由谁办结。
export function continuePublish(slipId: number, publishId: number): ActionResult {
  const target = resolveTarget(slipId)
  if (!target.ok) return { ok: false, message: target.message }
  const context: OperationContext = { operator: target.operator, handover: target.handover }
  return runPublicationOperation(target.code, 'publish', publishId, context)
}
