<script setup lang="ts">
import { tr, locale, uiLabel } from '../i18n'
import { computed } from 'vue'
import { ChartNoAxesColumn, History } from '@lucide/vue'
import type { EarReview } from '../learning/earReview'
import { earOverview, earStats } from '../learning/earStats'
import { earLabel, earLevels, earModes, type EarConfig } from '../learning/earTraining'

const props = defineProps<{ reviews: readonly EarReview[]; config: EarConfig }>()
const emit = defineEmits<{ train: [pair: number[]] }>()
const overview = computed(() => earOverview(props.reviews))
const stats = computed(() => earStats(props.reviews, props.config))
const sourceNames = {
  free: 'earHistory.freePractice',
  daily: 'earHistory.dailyEarTraining',
  weak: 'earHistory.targetedDrills',
}
const when = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
)
function percent({ total, correct }: { total: number; correct: number }) {
  return total ? Math.round((1000 * correct) / total) / 10 + '%' : '—'
}
const heading = (c: EarConfig) =>
  uiLabel(earModes[c.mode]) + ' · ' + uiLabel(earLevels[c.mode][c.level])
</script>

<template>
  <section class="ear-history" :aria-label="tr('earHistory.earTrainingHistory')">
    <div v-if="!reviews.length" class="panel empty">
      <History :size="22" />
      <h2>{{ tr('earHistory.noEarTrainingHistoryYet') }}</h2>
      <p>{{ tr('earHistory.answerAQuestionToSeeAccuracy') }}</p>
    </div>
    <template v-else>
      <dl class="panel overview" :aria-label="tr('earHistory.allTypes')">
        <div>
          <dt>{{ tr('earHistory.daysPracticed') }}</dt>
          <dd>
            {{
              overview.days === 1
                ? tr('earHistory.oneDay')
                : tr('earHistory.days', { v0: overview.days })
            }}
          </dd>
        </div>
        <div>
          <dt>{{ tr('earHistory.questionsAnswered') }}</dt>
          <dd>
            {{
              overview.total === 1
                ? tr('earHistory.oneQuestion')
                : tr('earHistory.questions', { v0: overview.total })
            }}
          </dd>
        </div>
        <div>
          <dt>{{ tr('earHistory.firstTryAccuracy') }}</dt>
          <dd>{{ percent(overview.first) }}</dd>
        </div>
        <div>
          <dt>{{ tr('earHistory.drillAccuracy') }}</dt>
          <dd>{{ percent(overview.practice) }}</dd>
        </div>
      </dl>
      <section class="panel analysis">
        <div class="row">
          <h2><ChartNoAxesColumn :size="17" />{{ heading(config) }}</h2>
          <small v-if="stats.total">{{
            tr('earHistory.ofCorrectOnTheFirstTry', { v0: stats.correct, v1: stats.total })
          }}</small>
        </div>
        <p v-if="!stats.total">{{ tr('earHistory.noFirstAttemptsInThisRange') }}</p>
        <template v-else>
          <p>{{ tr('earHistory.basedOnYourLastFirstAttempts', { v0: stats.recent }) }}</p>
          <div class="columns">
            <section>
              <h3>{{ tr('earHistory.accuracyByItem') }}</h3>
              <div class="breakdown">
                <div v-for="item in stats.breakdown" :key="item.answer" class="rate">
                  <span>{{ earLabel(config, item.answer) }}</span>
                  <span class="bar" aria-hidden="true">
                    <i v-if="item.total" :style="{ width: percent(item) }" />
                  </span>
                  <small>{{
                    item.total ? item.correct + ' / ' + item.total : tr('earHistory.untried')
                  }}</small>
                  <strong>{{ percent(item) }}</strong>
                  <span v-if="stats.weak.includes(item.answer)" class="weak">{{
                    tr('earHistory.weak')
                  }}</span>
                  <span v-else-if="stats.mastered.includes(item.answer)" class="mastered">{{
                    tr('earHistory.mastered')
                  }}</span>
                  <span v-else />
                </div>
              </div>
            </section>
            <section>
              <h3>{{ tr('earHistory.commonMixUps') }}</h3>
              <p v-if="!stats.pairs.length">{{ tr('earHistory.noMixUpsBetweenTheseOptions') }}</p>
              <div
                v-for="pair in stats.pairs.slice(0, 3)"
                :key="pair.answer + '/' + pair.choice"
                class="row pair"
              >
                <span>
                  {{ tr('earHistory.heard') }} <b>{{ earLabel(config, pair.answer) }}</b>
                  {{ tr('earHistory.as') }} <b>{{ earLabel(config, pair.choice) }}</b>
                  <small>{{
                    pair.count === 1
                      ? tr('earHistory.once')
                      : tr('earHistory.times', { v0: pair.count })
                  }}</small>
                </span>
                <button
                  class="link"
                  :aria-label="
                    tr('earHistory.drill') +
                    earLabel(config, pair.answer) +
                    tr('earHistory.and') +
                    earLabel(config, pair.choice)
                  "
                  @click="emit('train', [pair.answer, pair.choice])"
                >
                  {{ tr('earHistory.drill2') }}
                </button>
              </div>
            </section>
          </div>
          <p>{{ tr('earHistory.below80AccuracyCountsAsWeak') }}</p>
        </template>
      </section>
      <section class="panel latest">
        <h2><History :size="17" />{{ tr('earHistory.recentSessions') }}</h2>
        <div v-for="row in reviews.slice(0, 6)" :key="row.id" class="session">
          <small>{{ when.format(row.time) }}</small>
          <span>{{ tr(sourceNames[row.source]) }}</span>
          <span>{{ heading(row.config) }}</span>
          <small>{{ row.tone === 'piano' ? tr('common.piano') : tr('common.harmonica') }}</small>
          <strong>{{
            tr('earHistory.ofCorrect', {
              v0: row.answers.filter((a) => a.answer === a.choice).length,
              v1: row.answers.length,
            })
          }}</strong>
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
  container: ear-history / inline-size;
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
  grid-template-columns: max-content 1fr max-content 3.5em max-content;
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
  grid-template-columns: max-content 1fr 2fr 1fr max-content;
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
@container ear-history (max-width: 760px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>
