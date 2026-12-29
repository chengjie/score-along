<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { label } from '../music'
import { pianoLayout } from '../learning/piano'
import { earLabel, earNotes, singleNote, type EarAnswer, type EarConfig } from '../learning/earTraining'

const props = defineProps<{ config: EarConfig; answer: EarAnswer }>()
function distance(value: number) {
  const count = Math.abs(value)
  return count === 1 ? tr('earFeedback.oneSemitone') : tr('earFeedback.distance', { v0: count })
}
const details = computed(() => {
  const { config: c, answer: a } = props
  const target = earNotes(c, a.root, a.answer).at(-1)!
  const picked = earNotes(c, a.root, a.choice).at(-1)!
  const correct = a.answer === a.choice
  const name = earLabel(c, a.answer)
  const chosen = earLabel(c, a.choice)
  const diff = target - a.root
  let explanation
  if (c.mode === 'height') {
    explanation =
      diff === 0
        ? tr('earFeedback.bothNotesHaveTheSamePitch')
        : tr(diff > 0 ? 'earFeedback.higher' : 'earFeedback.lower', { v0: distance(diff) })
  } else if (c.mode === 'interval') {
    const interval = { v0: name, v1: distance(a.answer) }
    explanation = correct
      ? tr('earFeedback.interval', interval)
      : tr('earFeedback.intervals', { ...interval, v2: chosen, v3: distance(a.choice) })
  } else if (correct) {
    explanation = singleNote(c)
      ? tr('earFeedback.targetNote', { v0: label(target) })
      : tr('earFeedback.tonicTarget', { v0: label(a.root), v1: label(target) })
  } else {
    explanation = tr(picked > target ? 'earFeedback.pickedHigher' : 'earFeedback.pickedLower', {
      v0: chosen,
      v1: name,
      v2: distance(picked - target),
    })
  }
  const first = singleNote(c) ? target : a.root
  const low = Math.floor(Math.min(first, target, picked) / 12) * 12
  const high = Math.max(low + 12, Math.ceil(Math.max(first, target, picked) / 12) * 12)
  return {
    target,
    picked,
    correct,
    explanation,
    name,
    layout: pianoLayout(Array.from({ length: high - low + 1 }, (_, i) => low + i)),
  }
})
</script>

<template>
  <div class="ear-feedback" role="status">
    <p>
      <strong :class="{ right: details.correct }">{{
        details.correct ? tr('earFeedback.correct') : tr('earFeedback.theAnswerIs') + details.name
      }}</strong
      >{{ details.explanation }}
    </p>
    <div class="keys" aria-hidden="true" :style="{ '--unit': 100 / details.layout.whiteCount + '%' }">
      <span
        v-for="key in details.layout.keys"
        :key="key.midi"
        :style="{ left: 'calc(var(--unit) * ' + key.offset + ')' }"
        :class="{
          black: key.black,
          root: !singleNote(config) && key.midi === answer.root,
          target: key.midi === details.target,
          miss: !details.correct && key.midi === details.picked,
        }"
      >
        {{
          key.midi === details.target
            ? '✓'
            : key.midi === details.picked
              ? '×'
              : !singleNote(config) && key.midi === answer.root
                ? tr('earFeedback.start')
                : key.midi % 12 === 0
                  ? label(key.midi)
                  : ''
        }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.ear-feedback {
  display: grid;
  gap: 12px;
  text-align: center;
  line-height: 1.6;
}
strong {
  margin-right: 10px;
}
.right {
  color: var(--success);
}
.keys {
  position: relative;
  margin: auto;
  width: min(380px, 100%);
  height: clamp(52px, 7.6vh, 70px);
  border: 1px solid #9392a0;
  border-radius: 6px;
  overflow: hidden;
}
.keys span {
  position: absolute;
  width: var(--unit);
  height: 100%;
  top: 0;
  display: flex;
  justify-content: center;
  align-items: end;
  padding-bottom: 3px;
  color: #575771;
  background: linear-gradient(#e9e9ef, #fff);
  box-shadow: inset -1px 0 #b8b8c6;
  border-radius: 0 0 3px 3px;
  font-size: 11px;
  font-weight: 600;
}
.keys .black {
  z-index: 1;
  width: calc(var(--unit) * 0.6);
  height: 58%;
  transform: translateX(-50%);
  background: linear-gradient(#171622, #393947);
  color: white;
  box-shadow: inset 0 -2px #14141b;
}
.keys .root {
  background: #d6caff;
  color: #3d286f;
  font-size: 10px;
}
.keys .target {
  background: #7ee0bf;
  color: #0c5341;
  font-size: 14px;
}
.keys .miss {
  background: #ffbac9;
  color: #75253c;
  font-size: 14px;
}
</style>
