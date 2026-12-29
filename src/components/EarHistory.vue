<script setup lang="ts">
import { computed } from 'vue'
import { ChartNoAxesColumn, History } from '@lucide/vue'
import type { EarReview } from '../learning/earReview'
import { earOverview, earStats } from '../learning/earStats'
import { earLabel, earLevels, earModes, type EarConfig } from '../learning/earTraining'

const props = defineProps<{ reviews: readonly EarReview[]; config: EarConfig }>()
const emit = defineEmits<{ train: [pair: number[]] }>()
const overview = computed(() => earOverview(props.reviews))
const stats = computed(() => earStats(props.reviews, props.config))
const sourceNames = { free: '自由练习', daily: '每日练耳', weak: '薄弱专项' }
const when = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
function percent({ total, correct }: { total: number; correct: number }) {
  return total ? Math.round((1000 * correct) / total) / 10 + '%' : '—'
}
const heading = (c: EarConfig) => earModes[c.mode] + ' · ' + earLevels[c.mode][c.level]
</script>

<template>
  <section class="ear-history" aria-label="练耳历史统计">
    <div v-if="!reviews.length" class="panel empty">
      <History :size="22" />
      <h2>还没有练耳记录</h2>
      <p>答完第一题后，这里会显示正确率和容易混淆的选项。</p>
    </div>
    <template v-else>
      <dl class="panel overview" aria-label="全部题型">
        <div>
          <dt>累计练习</dt>
          <dd>{{ overview.days }} 天</dd>
        </div>
        <div>
          <dt>累计答题</dt>
          <dd>{{ overview.total }} 题</dd>
        </div>
        <div>
          <dt>首答正确率</dt>
          <dd>{{ percent(overview.first) }}</dd>
        </div>
        <div>
          <dt>加练正确率</dt>
          <dd>{{ percent(overview.practice) }}</dd>
        </div>
      </dl>
      <section class="panel analysis">
        <div class="row">
          <h2><ChartNoAxesColumn :size="17" />{{ heading(config) }}</h2>
          <small v-if="stats.total">首答累计 {{ stats.correct }} / {{ stats.total }} 题正确</small>
        </div>
        <p v-if="!stats.total">当前范围还没有首答记录，请先进行自由练习或每日练耳。</p>
        <template v-else>
          <p>
            按当前范围最近 {{ stats.recent }} 题的首答统计，合并不同调性、音区和音色。加练单独计分。
          </p>
          <div class="columns">
            <section>
              <h3>分项正确率</h3>
              <div class="breakdown">
                <div v-for="item in stats.breakdown" :key="item.answer" class="rate">
                  <span>{{ earLabel(config, item.answer) }}</span>
                  <span class="bar" aria-hidden="true">
                    <i v-if="item.total" :style="{ width: percent(item) }" />
                  </span>
                  <small>{{ item.total ? item.correct + ' / ' + item.total : '未练' }}</small>
                  <strong>{{ percent(item) }}</strong>
                  <span v-if="stats.weak.includes(item.answer)" class="weak">薄弱</span>
                  <span v-else-if="stats.mastered.includes(item.answer)" class="mastered">掌握</span>
                  <span v-else />
                </div>
              </div>
            </section>
            <section>
              <h3>容易混淆</h3>
              <p v-if="!stats.pairs.length">当前选项之间暂无混淆记录。</p>
              <div
                v-for="pair in stats.pairs.slice(0, 3)"
                :key="pair.answer + '/' + pair.choice"
                class="row pair"
              >
                <span>
                  把 <b>{{ earLabel(config, pair.answer) }}</b> 听成
                  <b>{{ earLabel(config, pair.choice) }}</b>
                  <small>{{ pair.count }} 次</small>
                </span>
                <button
                  class="link"
                  :aria-label="
                    '加练 ' + earLabel(config, pair.answer) + ' 和 ' + earLabel(config, pair.choice)
                  "
                  @click="emit('train', [pair.answer, pair.choice])"
                >
                  加练
                </button>
              </div>
            </section>
          </div>
          <p>正确率低于 80% 记为薄弱。答满 3 题且正确率达到 80% 记为掌握。</p>
        </template>
      </section>
      <section class="panel latest">
        <h2><History :size="17" />最近练习</h2>
        <div v-for="row in reviews.slice(0, 6)" :key="row.id" class="session">
          <small>{{ when.format(row.time) }}</small>
          <span>{{ sourceNames[row.source] }}</span>
          <span>{{ heading(row.config) }}</span>
          <small>{{ row.tone === 'piano' ? '钢琴' : '口琴' }}</small>
          <strong
            >答对 {{ row.answers.filter((a) => a.answer === a.choice).length }} /
            {{ row.answers.length }}</strong
          >
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.ear-history {
  display: grid;
  gap: 14px;
  font-variant-numeric: tabular-nums;
  font-size: 13px;
}
.panel {
  padding: clamp(14px, 1.6vw, 20px);
}
.empty {
  text-align: center;
  padding-block: 48px;
}
.empty svg {
  color: var(--green);
  margin-bottom: 10px;
}
p,
dt {
  color: var(--muted);
  line-height: 1.65;
}
p {
  margin-top: 8px;
}
.overview {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
}
.overview > div + div {
  border-left: 1px solid var(--line);
  padding-left: 16%;
}
dd {
  font-size: 20px;
  font-weight: 620;
  margin: 3px 0 0;
}
.row {
  gap: 10px;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(20px, 4vw, 52px);
  margin-top: 16px;
}
h3 {
  margin-bottom: 6px;
}
.breakdown {
  display: grid;
  grid-template-columns: max-content 1fr max-content 3.5em 2em;
  gap: 0 10px;
  align-items: center;
}
.rate {
  display: contents;
}
.rate strong,
.rate small {
  line-height: 32px;
  text-align: right;
}
.bar,
.bar i {
  height: 6px;
  border-radius: 4px;
  background: var(--surface);
}
.weak {
  color: var(--danger);
}
.mastered {
  color: var(--success);
}
.bar i {
  display: block;
  background: var(--green);
}
.pair small {
  margin-left: 8px;
  white-space: nowrap;
}
.pair button {
  min-height: var(--control-height);
  flex-shrink: 0;
  padding-inline: 8px;
}
.session {
  display: grid;
  grid-template-columns: 10em 5em 1fr 3em 7em;
  align-items: center;
  gap: 12px;
  padding-block: 10px;
}
.session strong {
  text-align: right;
}
.session + .session,
.pair + .pair {
  border-top: 1px solid var(--line);
}
.session:last-child {
  padding-bottom: 0;
}
</style>
