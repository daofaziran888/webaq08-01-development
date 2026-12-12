import { createEntry, runAction } from '@/api/local-service'
import { listRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import { canPublishAfterApproval, checkProofingBeforeApproval } from './cross-module'
import { attemptsForCode, formalAttemptFor, recordPublishAttempt, type PublishAttempt } from './publish-attempts'

function rowsWithCode(module: string, field: string, code: string): EntryRow[] {
  return listRows(module).filter(row => row[field] === code)
}

function archiveKey(code: string): string {
  return `公报-${code}`
}

export function lookupPublication(value: string) {
  const code = value.trim()
  const proofing = rowsWithCode('proofing', '文稿编号', code)
  const approval = rowsWithCode('approval', '文稿编号', code)
  const publication = rowsWithCode('publish', '公报编号', code)
  const archive = rowsWithCode('archive', '档案标识', archiveKey(code))

  return {
    code,
    proofing,
    approval,
    publication,
    archive,
    attempts: attemptsForCode(code),
    proofingResult: checkProofingBeforeApproval(code),
    approvalResult: canPublishAfterApproval(code),
  }
}

export type WorkflowOperation = 'sign' | 'publish' | 'create-archive' | 'confirm-archive'

export interface OperationContext {
  operator?: string
  handover?: string
}

export function runPublicationOperation(
  code: string,
  operation: WorkflowOperation,
  id: number,
  context: OperationContext = {},
): ActionResult {
  const state = lookupPublication(code)
  if (!state.code) return { ok: false, message: '请填写公报编号' }

  switch (operation) {
    case 'sign': {
      const record = state.approval.find(row => row.id === id)
      if (!record || record.status === '已撤回') return { ok: false, message: '找不到可签发的审签记录' }
      if (record.status === '已核准') return { ok: true, message: '这条审签记录已签发' }
      if (!state.proofingResult.canApprove) return { ok: false, message: state.proofingResult.message }
      return runAction('approval', id, '签发')
    }
    case 'publish': {
      const record = state.publication.find(row => row.id === id)
      if (!record || record.status === '已撤回') return { ok: false, message: '找不到可办理的发布登记' }
      if (record.status === '已核准') {
        // 已结束的试办不再受理：直接说明是哪次办理发出的正式稿、谁办的。
        const formal = formalAttemptFor(id)
        const detail = formal
          ? `：第 ${formal.seq} 次办理由 ${formal.operator} 于 ${formal.time} 发出正式稿`
          : ''
        return { ok: false, message: `这条发布登记已办结${detail}，不再受理新的办理` }
      }
      const operator = context.operator?.trim() || String(record['经手编辑'] ?? '').trim() || '值班人'
      const attemptBase = { publishId: id, code: state.code, operator, handover: context.handover ?? '' }
      // 补校未通过当场拒办：登记留在拟稿，拒办结果写入办理记录。
      if (state.proofingResult.failed.length > 0) {
        const reason = `补校未通过：校对不通过 ${state.proofingResult.failed.length} 条，禁止登记发布`
        recordPublishAttempt({ ...attemptBase, result: '拒办', reason })
        return { ok: false, message: reason }
      }
      if (!state.approvalResult.allowed) {
        recordPublishAttempt({ ...attemptBase, result: '拒办', reason: state.approvalResult.reason })
        return { ok: false, message: state.approvalResult.reason }
      }
      const result = runAction('publish', id, '登记发布')
      if (result.ok) {
        recordPublishAttempt({ ...attemptBase, result: '办结', reason: '登记发布办结，发出正式稿' })
        return { ok: true, message: `${result.message}，本次由 ${operator} 办结` }
      }
      return result
    }
    case 'create-archive': {
      const record = state.publication.find(row => row.id === id)
      if (!record || record.status !== '已核准' || record.abnormal) {
        return { ok: false, message: '请先办结这条发布登记' }
      }
      if (state.archive.length) return { ok: true, message: '这个公报已有归档登记' }
      return createEntry('archive', {
        归档日期: String(record['发布日期']),
        保存份数: '1',
        档案位置: `公报档案-${state.code}`,
        档案标识: archiveKey(state.code),
      })
    }
    case 'confirm-archive': {
      const record = state.archive.find(row => row.id === id)
      if (!record || record.status === '已撤回') return { ok: false, message: '找不到可确认的归档登记' }
      if (record.status === '已核准') return { ok: true, message: '这条归档登记已确认' }
      if (!state.publication.some(row => row.status === '已核准' && !row.abnormal)) {
        return { ok: false, message: '归档确认需要有效的发布登记' }
      }
      return runAction('archive', id, '登记归档')
    }
  }
}

export type { PublishAttempt }
