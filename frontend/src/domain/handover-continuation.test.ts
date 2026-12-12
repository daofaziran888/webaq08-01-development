import { beforeEach, describe, expect, it } from 'vitest'

import { createEntry, runAction } from '@/api/local-service'
import { listRows, resetRows, saveRows } from '@/data/local-store'
import { checkProofingBeforeApproval } from './cross-module'
import { continuePublish, continueSign, handoverContinuation } from './handover-continuation'
import { lookupPublication, runPublicationOperation } from './publication-workflow'
import { attemptsForPublication } from './publish-attempts'

// 试办公报：已有通过校对、待签发也待发布，交接单已确认。
const CODE = 'GB2026-101'
const SLIP_ID = 4
const APPROVAL_ID = 4
const PUBLISH_ID = 4
const PUBLISHER = '赵发布'
const SUCCESSOR = '孙接班'

function seedTrialGazette() {
  saveRows('article', [
    { id: 4, status: '已核准', pending: false, abnormal: false, '文稿标题': '关于冬季供暖保障的通知', '发文单位': '市住房城乡建设委', '公报编号': CODE, '文稿标识': CODE, '经手编辑': '钱编辑', '登记日期': '2026-12-01', '备注': '' },
  ])
  saveRows('proofing', [
    { id: 4, status: '已核准', pending: false, abnormal: false, '文稿编号': CODE, '校对人': '刘校对', '校对意见': '内容核对无误，校对通过', '校对标识': 'PRF-GB2026-101', '经手编辑': '钱编辑', '登记日期': '2026-12-01', '备注': '' },
  ])
  saveRows('approval', [
    { id: APPROVAL_ID, status: '拟稿', pending: true, abnormal: false, '文稿编号': CODE, '签发人': '陈部长', '签发日期': '2026-12-05', '审签标识': 'APR-GB2026-101', '经手编辑': '钱编辑', '登记日期': '2026-12-01', '备注': '' },
  ])
  saveRows('publish', [
    { id: PUBLISH_ID, status: '拟稿', pending: true, abnormal: false, '公报编号': CODE, '发布日期': '2026-12-10', '发布渠道': '官方网站', '发布标识': 'PUB-GB2026-101', '经手编辑': PUBLISHER, '登记日期': '2026-12-01', '备注': '' },
  ])
  saveRows('handover', [
    { id: SLIP_ID, status: '已核准', pending: false, abnormal: false, '交出编辑': '钱编辑', '接手编辑': SUCCESSOR, '交接文稿': CODE, '交接标识': 'JJ-GB2026-101', '经手编辑': '钱编辑', '登记日期': '2026-12-01', '备注': '试办公报交接单' },
  ])
  saveRows('archive', [])
  saveRows('publish-attempts', [])
}

// 校对员为同一稿提交一条不通过意见（补充校对），返回新记录 id。
function submitFailingProofing(): number {
  const created = createEntry('proofing', {
    '文稿编号': CODE,
    '校对人': '刘校对',
    '校对意见': '补充校对不通过：图表缺注',
    '校对标识': '',
    '经手编辑': '刘校对',
    '登记日期': '2026-12-02',
    '备注': '',
  })
  expect(created.ok).toBe(true)
  const id = Math.max(...listRows('proofing').map(row => Number(row.id)))
  const submitted = runAction('proofing', id, '提交校对')
  expect(submitted.ok).toBe(true)
  return id
}

function publishRow() {
  return listRows('publish').find(row => Number(row.id) === PUBLISH_ID)!
}

beforeEach(seedTrialGazette)

describe('交接单续办 · 试办公报全流程', () => {
  it('签发后补校未通过当场拒办，撤回后同一登记重试办结，慢页就绪前完成', () => {
    const events: string[] = []
    // 另一标签首次打开完整刊发办理，暂缓其资源响应：此刻打开的是旧快照
    events.push('慢页资源开始')
    const stalledSnapshot = lookupPublication(CODE)
    expect(stalledSnapshot.publication[0].status).toBe('拟稿')

    // 接手人在交接单完成签发
    const sign = continueSign(SLIP_ID, APPROVAL_ID)
    expect(sign.ok).toBe(true)
    events.push('签发')
    expect(listRows('approval').find(row => Number(row.id) === APPROVAL_ID)?.status).toBe('已核准')

    // 校对员为同一稿提交一条不通过意见
    const failingId = submitFailingProofing()

    // 发布员从原来已打开的刊发办理登记发布：当场说明补校未通过，发布台账仍是拟稿
    const rejected = runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('补校未通过')
    events.push('发布尝试一：拒办')
    expect(publishRow().status).toBe('拟稿')

    // 校对员确认该条意见误录并在原记录撤回，先前通过的校对意见仍在
    const withdrawn = runAction('proofing', failingId, '申请撤回')
    expect(withdrawn.ok).toBe(true)
    const proofing = checkProofingBeforeApproval(CODE)
    expect(proofing.canApprove).toBe(true)
    expect(proofing.passed).toHaveLength(1)
    expect(proofing.failed).toHaveLength(0)

    // 发布员不重开原刊发页，立即拿同一条被拒的登记重试发布：
    // 这一次真正从拟稿办成，不沿用刚才的拒办
    const done = runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(done.ok).toBe(true)
    expect(done.message).toContain('办结')
    events.push('发布尝试二：办结')
    expect(publishRow().status).toBe('已核准')
    events.push('最终落账')

    // 两种办理都在慢页就绪前完成
    events.push('慢页资源结束')
    expect(events).toEqual(['慢页资源开始', '签发', '发布尝试一：拒办', '发布尝试二：办结', '最终落账', '慢页资源结束'])

    // 发布员从原交接单核对首次拒办和这次办结
    const view = handoverContinuation(SLIP_ID)!
    expect(view.attempts.map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    expect(view.attempts[0].reason).toContain('补校未通过')
    expect(view.attempts[0].operator).toBe(PUBLISHER)
    expect(view.attempts[1].operator).toBe(PUBLISHER)
    expect(view.formalAttempt?.seq).toBe(2)

    // 只生成一次正式发布
    expect(view.attempts.filter(attempt => attempt.result === '办结')).toHaveLength(1)
    expect(listRows('publish').filter(row => row['公报编号'] === CODE && row.status === '已核准')).toHaveLength(1)

    // 放行慢页后，再查同一稿和原交接单，看到真实办结结果（旧快照不作数）
    expect(stalledSnapshot.publication[0].status).toBe('拟稿')
    const fresh = lookupPublication(CODE)
    expect(fresh.publication[0].status).toBe('已核准')
    expect(fresh.attempts.map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    expect(handoverContinuation(SLIP_ID)!.formalAttempt?.operator).toBe(PUBLISHER)
  })

  it('再跑拒办和撤回：已结束的试办不再受理，接班人从未关闭的交接单找到首次拒办', () => {
    // 第一轮：签发 → 拒办 → 撤回 → 办结
    continueSign(SLIP_ID, APPROVAL_ID)
    const failing1 = submitFailingProofing()
    runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    runAction('proofing', failing1, '申请撤回')
    runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(publishRow().status).toBe('已核准')

    // 再跑一次同一登记的拒办和撤回：已办结的登记当场拒回，不再受理
    const failing2 = submitFailingProofing()
    const refused = runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('已办结')
    expect(refused.message).toContain('不再受理')
    runAction('proofing', failing2, '申请撤回')

    // 拒回不是新的办理：办理记录仍是首次拒办 + 办结，登记保持已核准
    expect(attemptsForPublication(PUBLISH_ID).map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    expect(publishRow().status).toBe('已核准')

    // 换班：原发布员离开，接班人照常从未关闭的交接单找到第一次拒办
    const view = handoverContinuation(SLIP_ID)!
    const firstReject = view.attempts.find(attempt => attempt.result === '拒办')!
    expect(firstReject.seq).toBe(1)
    expect(firstReject.reason).toContain('补校未通过')
    expect(firstReject.operator).toBe(PUBLISHER)

    // 接班人从原交接单实际点继续发布：已办结，回执说明哪次办理发出正式稿、谁办的
    const again = continuePublish(SLIP_ID, PUBLISH_ID)
    expect(again.ok).toBe(false)
    expect(again.message).toContain('已办结')
    expect(again.message).toContain('发出正式稿')
    expect(again.message).toContain(PUBLISHER)

    // 接班人另开发布台账核对本次办理：仍只有一条已核准，没有重建发布登记
    expect(listRows('publish').filter(row => row['公报编号'] === CODE)).toHaveLength(1)
    expect(listRows('publish').filter(row => row['公报编号'] === CODE && row.status === '已核准')).toHaveLength(1)
    expect(attemptsForPublication(PUBLISH_ID)).toHaveLength(2)
  })

  it('原拒办可继续：接班人在原事项上办结，记接班人为本次发布人，留住原人拒办', () => {
    continueSign(SLIP_ID, APPROVAL_ID)
    const failing = submitFailingProofing()
    runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    runAction('proofing', failing, '申请撤回')

    // 换班后接班人从原交接单点继续发布：实际办结发生在这一原事项上
    const done = continuePublish(SLIP_ID, PUBLISH_ID)
    expect(done.ok).toBe(true)
    expect(done.message).toContain(SUCCESSOR)
    expect(publishRow().status).toBe('已核准')

    const view = handoverContinuation(SLIP_ID)!
    expect(view.attempts.map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    // 留住原人拒办，记接班人为本次发布人
    expect(view.attempts[0].operator).toBe(PUBLISHER)
    expect(view.attempts[1].operator).toBe(SUCCESSOR)
    // 办结落在同一原事项（同一发布登记）上，交接单标识留痕
    expect(view.attempts[1].publishId).toBe(view.attempts[0].publishId)
    expect(view.attempts[1].handover).toBe('JJ-GB2026-101')

    // 没有重建发布登记，只生成一次正式发布
    expect(listRows('publish').filter(row => row['公报编号'] === CODE)).toHaveLength(1)
    expect(view.attempts.filter(attempt => attempt.result === '办结')).toHaveLength(1)

    // 已结束的试办不得再受理
    const late = continuePublish(SLIP_ID, PUBLISH_ID)
    expect(late.ok).toBe(false)
    expect(late.message).toContain('已办结')
    expect(attemptsForPublication(PUBLISH_ID)).toHaveLength(2)
  })

  it('按顺序记录签发、两次发布尝试和最终落账；拒办办结后重开发布台账核对', () => {
    continueSign(SLIP_ID, APPROVAL_ID)
    const failing = submitFailingProofing()
    runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    // 拒办之后重新打开发布登记列表页核对：仍是拟稿
    expect(listRows('publish').filter(row => row['公报编号'] === CODE).map(row => row.status)).toEqual(['拟稿'])

    runAction('proofing', failing, '申请撤回')
    runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    // 办结之后重新打开发布登记列表页核对：已核准
    expect(listRows('publish').filter(row => row['公报编号'] === CODE).map(row => row.status)).toEqual(['已核准'])

    // 同一生产构建下的办理顺序：签发在前，两次发布尝试按序落账
    const attempts = attemptsForPublication(PUBLISH_ID)
    expect(attempts.map(attempt => attempt.seq)).toEqual([1, 2])
    expect(attempts[0].result).toBe('拒办')
    expect(attempts[1].result).toBe('办结')
    expect(attempts[0].time <= attempts[1].time).toBe(true)

    // 续办视图按原交接单列出该稿的拒办和办结结果
    const view = handoverContinuation(SLIP_ID)!
    expect(view.code).toBe(CODE)
    expect(view.publications[0].status).toBe('已核准')
    expect(view.attempts.map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    expect(view.formalAttempt?.operator).toBe(PUBLISHER)
  })

  it('续办入口校验：未签发先拒办留痕，撤回交接单后不能续办', () => {
    // 尚未签发就登记发布：拒办并留痕，登记仍是拟稿
    const early = runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(early.ok).toBe(false)
    expect(early.message).toContain('尚无已核准')
    expect(publishRow().status).toBe('拟稿')
    expect(attemptsForPublication(PUBLISH_ID).map(attempt => attempt.result)).toEqual(['拒办'])

    // 交接单已撤回：续办入口不再受理
    const withdrawn = runAction('handover', SLIP_ID, '申请撤回')
    expect(withdrawn.ok).toBe(true)
    const gone = continuePublish(SLIP_ID, PUBLISH_ID)
    expect(gone.ok).toBe(false)
    expect(gone.message).toContain('找不到可续办的交接单')
    expect(handoverContinuation(SLIP_ID)).not.toBeNull()
  })

  it('随包试办公报：种子数据即可走通交接续办全流程', () => {
    // 用随包种子数据试办：GB2026-101 校对通过、待签发也待发布，交接单已确认
    for (const key of ['article', 'proofing', 'approval', 'publish', 'handover']) resetRows(key)
    saveRows('publish-attempts', [])
    saveRows('archive', [])

    // 接手人在交接单完成签发
    expect(continueSign(SLIP_ID, APPROVAL_ID).ok).toBe(true)

    // 校对员为同一稿提交一条不通过意见，发布员从刊发办理登记发布被当场拒办
    const failingId = submitFailingProofing()
    const rejected = runPublicationOperation(CODE, 'publish', PUBLISH_ID, { operator: PUBLISHER })
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('补校未通过')
    expect(publishRow().status).toBe('拟稿')

    // 校对员撤回误录意见，接班人从原交接单继续发布，在原登记上实际办结
    runAction('proofing', failingId, '申请撤回')
    const done = continuePublish(SLIP_ID, PUBLISH_ID)
    expect(done.ok).toBe(true)
    expect(done.message).toContain(SUCCESSOR)
    expect(publishRow().status).toBe('已核准')

    // 原交接单查到首次拒办和这次办结：留住原人拒办，记接班人为本次发布人
    const view = handoverContinuation(SLIP_ID)!
    expect(view.attempts.map(attempt => attempt.result)).toEqual(['拒办', '办结'])
    expect(view.attempts[0].operator).toBe(PUBLISHER)
    expect(view.attempts[1].operator).toBe(SUCCESSOR)
    expect(view.formalAttempt?.operator).toBe(SUCCESSOR)
    expect(listRows('publish').filter(row => row['公报编号'] === CODE)).toHaveLength(1)
  })
})
