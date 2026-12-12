<template>
  <section class="continuation-panel" aria-label="交接续办">
    <h3 class="continuation-title">交接续办</h3>
    <p class="panel-desc">按原交接单继续签发、继续发布，并列出该稿每次拒办和办结的实际结果。</p>
    <p v-if="!continuations.length" class="continuation-empty">暂无可续办的交接单。</p>
    <article
      v-for="item in continuations"
      :key="String(item.slip.id)"
      class="continuation-card"
      :data-testid="`continuation-${item.slip.id}`"
    >
      <header class="continuation-head">
        <strong>交接单 #{{ item.slip.id }}</strong>
        <span>{{ item.slip['交接标识'] || '—' }}</span>
        <span>{{ item.slip['交出编辑'] }} → {{ item.slip['接手编辑'] }}</span>
        <span>交接文稿：{{ item.code || '未填写' }}</span>
        <span>交接状态：{{ item.slip.status }}</span>
      </header>
      <p v-if="!item.code" class="continuation-empty">这条交接单未填写交接文稿，无法续办。</p>
      <template v-else>
        <div class="continuation-grid">
          <section class="continuation-stage" aria-label="校对记录">
            <h4>校对记录</h4>
            <p>{{ item.proofingMessage }}</p>
            <ul v-if="item.proofing.length">
              <li v-for="row in item.proofing" :key="row.id">
                <strong>{{ row['校对人'] }}</strong> {{ row['校对意见'] }}（{{ row.status }}）
              </li>
            </ul>
            <p v-else class="continuation-empty">暂无该稿的校对记录</p>
          </section>
          <section class="continuation-stage" aria-label="审签记录">
            <h4>审签记录</h4>
            <ul v-if="item.approvals.length">
              <li v-for="row in item.approvals" :key="row.id">
                <strong>{{ row['签发人'] }}</strong> {{ row['签发日期'] }}（{{ row.status }}）
                <button
                  v-if="canSign(row.status)"
                  class="link"
                  type="button"
                  :data-testid="`continue-sign-${item.slip.id}-${row.id}`"
                  @click="actSign(Number(item.slip.id), Number(row.id))"
                >继续签发</button>
              </li>
            </ul>
            <p v-else class="continuation-empty">暂无该稿的审签记录</p>
          </section>
          <section class="continuation-stage" aria-label="发布登记">
            <h4>发布登记</h4>
            <p>{{ item.approvalMessage }}</p>
            <ul v-if="item.publications.length">
              <li v-for="row in item.publications" :key="row.id">
                <strong>{{ row['发布渠道'] }}</strong> {{ row['发布日期'] }}（{{ row.status }}）
                <button
                  v-if="canPublish(row.status)"
                  class="link"
                  type="button"
                  :data-testid="`continue-publish-${item.slip.id}-${row.id}`"
                  @click="actPublish(Number(item.slip.id), Number(row.id))"
                >继续发布</button>
                <span v-else-if="row.status === '已核准'" class="continuation-done">已办结</span>
              </li>
            </ul>
            <p v-else class="continuation-empty">暂无该稿的发布登记</p>
            <RouterLink class="continuation-link" :to="`/publication-workflow?code=${item.code}`">
              在刊发办理中打开
            </RouterLink>
          </section>
          <section class="continuation-stage" aria-label="办理记录">
            <h4>办理记录</h4>
            <p v-if="item.formalAttempt" class="continuation-formal">
              正式稿：第 {{ item.formalAttempt.seq }} 次办理由 {{ item.formalAttempt.operator }}
              于 {{ item.formalAttempt.time }} 发出
            </p>
            <ul v-if="item.attempts.length">
              <li
                v-for="attempt in item.attempts"
                :key="attempt.id"
                :class="attempt.result === '拒办' ? 'attempt-reject' : 'attempt-done'"
                :data-testid="`attempt-${item.slip.id}-${attempt.id}`"
              >
                第 {{ attempt.seq }} 次 · {{ attempt.result }} · {{ attempt.operator }} ·
                {{ attempt.time }} · {{ attempt.reason }}
              </li>
            </ul>
            <p v-else class="continuation-empty">暂无办理记录</p>
          </section>
        </div>
        <p class="continuation-message" role="status" :data-testid="`continuation-message-${item.slip.id}`">
          {{ messages[Number(item.slip.id)] ?? '' }}
        </p>
      </template>
    </article>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { EntryRow } from '@/data/types'
import {
  continuePublish,
  continueSign,
  handoverContinuation,
  type HandoverContinuation,
} from '@/domain/handover-continuation'

const props = defineProps<{ slips: EntryRow[] }>()
const emit = defineEmits<{ acted: [] }>()

const continuations = ref<HandoverContinuation[]>([])
const messages = ref<Record<number, string>>({})

function canSign(status: string) {
  return status === '拟稿' || status === '待审读'
}

function canPublish(status: string) {
  return status === '拟稿' || status === '待审读'
}

function refresh() {
  continuations.value = props.slips
    .filter(slip => slip.status !== '已撤回')
    .map(slip => handoverContinuation(Number(slip.id)))
    .filter((item): item is HandoverContinuation => item !== null)
}

function actSign(slipId: number, approvalId: number) {
  const result = continueSign(slipId, approvalId)
  messages.value = { ...messages.value, [slipId]: result.message }
  refresh()
  emit('acted')
}

function actPublish(slipId: number, publishId: number) {
  const result = continuePublish(slipId, publishId)
  messages.value = { ...messages.value, [slipId]: result.message }
  refresh()
  emit('acted')
}

watch(() => props.slips, refresh, { deep: true })
onMounted(refresh)
</script>

<style scoped>
.continuation-panel {
  margin: 0 0 1rem;
  padding: 1rem;
  border: 1px solid #d7e0ea;
  border-radius: .5rem;
  background: #fff;
}
.continuation-title {
  margin: 0 0 .25rem;
}
.panel-desc {
  margin: 0 0 1rem;
  color: var(--muted);
  font-size: 13px;
}
.continuation-card {
  border: 1px solid var(--border);
  border-radius: .5rem;
  padding: .75rem 1rem;
  margin-bottom: 1rem;
}
.continuation-head {
  display: flex;
  flex-wrap: wrap;
  gap: .75rem;
  align-items: baseline;
  margin-bottom: .75rem;
}
.continuation-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 1rem;
}
.continuation-stage {
  min-width: 0;
  overflow-wrap: anywhere;
}
.continuation-stage h4 {
  margin: 0 0 .5rem;
}
.continuation-stage li {
  margin-bottom: .5rem;
}
.continuation-empty {
  color: var(--muted);
}
.continuation-done {
  color: #15803d;
  font-weight: 600;
}
.continuation-formal {
  color: #15803d;
}
.attempt-reject {
  color: #b42318;
}
.attempt-done {
  color: #15803d;
}
.continuation-link {
  display: inline-block;
  margin-top: .5rem;
}
.continuation-message {
  min-height: 1.5em;
  margin: .75rem 0 0;
}
</style>
