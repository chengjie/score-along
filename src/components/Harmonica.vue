<script setup lang="ts">
import { tr } from '../i18n'
import { vReference } from '../referencePress'
import { holes } from '../music'
defineProps<{ selected: number; slide: boolean; fixed?: boolean }>()
defineEmits<{ pick: [hole: number]; toggle: [] }>()
</script>
<template>
  <svg
    class="harp"
    :class="{ fixed }"
    viewBox="0 0 960 190"
    role="group"
    :aria-label="tr('compositionHarmonica.label12HoleChromaticHarmonica')"
  >
    <defs>
      <linearGradient id="steel" x2="0" y2="1">
        <stop stop-color="#efeaff" />
        <stop offset=".04" stop-color="#80819e" />
        <stop offset=".1" stop-color="#ccd0e7" />
        <stop offset=".36" stop-color="#797d9e" />
        <stop offset=".53" stop-color="#484866" />
        <stop offset=".72" stop-color="#34334c" />
        <stop offset=".77" stop-color="#242337" />
        <stop offset=".92" stop-color="#191a2b" />
        <stop offset="1" stop-color="#070715" />
      </linearGradient>
      <linearGradient id="shine">
        <stop stop-color="#000" stop-opacity=".32" />
        <stop offset=".025" stop-color="white" stop-opacity=".66" />
        <stop offset=".055" stop-color="#000" stop-opacity=".2" />
        <stop offset=".18" stop-color="white" stop-opacity="0" />
        <stop offset=".29" stop-color="white" stop-opacity=".42" />
        <stop offset=".42" stop-color="#000" stop-opacity=".10" />
        <stop offset=".67" stop-color="white" stop-opacity=".48" />
        <stop offset=".82" stop-color="#000" stop-opacity=".14" />
        <stop offset=".945" stop-color="white" stop-opacity=".17" />
        <stop offset=".97" stop-color="#fff" stop-opacity=".72" />
        <stop offset="1" stop-color="#000" stop-opacity=".54" />
      </linearGradient>
      <linearGradient id="edge" x2="0" y2="1">
        <stop stop-color="#273439" />
        <stop offset=".07" stop-color="#b0b4d9" />
        <stop offset=".19" stop-color="#656884" />
        <stop offset=".37" stop-color="#393a55" />
        <stop offset=".54" stop-color="#242538" />
        <stop offset=".81" stop-color="#12121f" />
        <stop offset=".92" stop-color="#889394" />
        <stop offset=".97" stop-color="#dee8e0" />
        <stop offset="1" stop-color="#4c5554" />
      </linearGradient>
      <linearGradient id="trim" x2="0" y2="1">
        <stop stop-color="#eee9ff" />
        <stop offset=".37" stop-color="#bbaafa" />
        <stop offset=".65" stop-color="#534e8e" />
        <stop offset="1" stop-color="#cbc1ff" />
      </linearGradient>
      <linearGradient id="lip" x2="0" y2="1">
        <stop stop-color="#040a0b" />
        <stop offset=".48" stop-color="#66736e" />
        <stop offset="1" stop-color="#eceee5" />
      </linearGradient>
      <linearGradient id="hole" x2="0" y2="1">
        <stop stop-color="#000303" />
        <stop offset=".6" stop-color="#060710" />
        <stop offset="1" stop-color="#2b2c40" />
      </linearGradient>
      <radialGradient id="light">
        <stop stop-color="#d8ffbc" />
        <stop offset=".75" stop-color="#a8ec89" />
        <stop offset="1" stop-color="#659e58" />
      </radialGradient>
      <radialGradient id="bolt" cx=".3" cy=".21">
        <stop stop-color="white" />
        <stop offset=".65" stop-color="#8c968f" />
        <stop offset=".9" stop-color="#293332" />
        <stop offset="1" stop-color="#e6e5d9" />
      </radialGradient>
      <radialGradient id="shadow">
        <stop stop-opacity=".66" />
        <stop offset="1" stop-opacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="470" cy="163" rx="458" ry="23" fill="url(#shadow)" />
    <g
      :transform="slide ? 'translate(-18 0)' : ''"
      class="push"
      :role="fixed ? undefined : 'button'"
      :tabindex="fixed ? undefined : 0"
      :aria-label="fixed ? undefined : tr('harmonica.toggleHarmonicaSlide')"
      :aria-pressed="fixed ? undefined : slide"
      @click="!fixed && $emit('toggle')"
      @keydown.enter="!fixed && $emit('toggle')"
      @keydown.space.prevent="!fixed && $emit('toggle')"
    >
      <title v-if="!fixed">
        {{
          slide ? tr('harmonica.releaseTheSlideToRestoreThe') : tr('harmonica.pressTheSlideToChangeThe')
        }}
      </title>
      <rect x="865" y="99" width="59" height="19" rx="3" fill="url(#steel)" />
      <rect x="913" y="86" width="27" height="46" rx="7" fill="url(#trim)" stroke="#643b15" />
      <rect x="918" y="86" width="19" height="45" rx="6" fill="url(#shine)" />
    </g>
    <rect x="34" y="39" width="854" height="107" rx="19" fill="#192728" />
    <rect x="32" y="106" width="858" height="46" rx="15" fill="url(#steel)" />
    <rect x="32" y="106" width="858" height="46" rx="15" fill="url(#shine)" />
    <path d="M51 28 Q56 21 82 21 H840Q866 21 872 28L890 81H31Z" fill="url(#steel)" />
    <path d="M51 28 Q56 21 82 21 H840Q866 21 872 28L890 81H31Z" fill="url(#shine)" />
    <path d="M57 30H863M36 74H887" stroke="#fff" opacity=".44" />
    <g
      class="engraving"
      fill="#14132c"
      opacity=".84"
      font-family="-apple-system,sans-serif"
      font-weight="bold"
      font-size="14"
      text-anchor="middle"
    >
      <text x="463" y="48" letter-spacing="5">CHROMATIC</text>
      <path d="M283 43H376M548 43H641" stroke="currentColor" opacity=".5" />
      <path d="M379 43l4-3 4 3-4 3zm159 0 4-3 4 3-4 3z" />
    </g>
    <rect x="28" y="78" width="865" height="62" rx="12" fill="url(#trim)" />
    <rect x="26" y="82" width="869" height="54" rx="11" fill="url(#edge)" stroke="#192420" />
    <rect x="26" y="82" width="869" height="54" rx="11" fill="url(#shine)" opacity=".55" />
    <g
      v-for="n in holes"
      :key="n"
      :transform="'translate(' + (98 + (n - 1) * 66) + ',0)'"
      :tabindex="fixed ? undefined : 0"
      class="hole"
      :role="fixed ? undefined : 'button'"
      :aria-label="tr('harmonica.holeAt', { n })"
      :aria-pressed="fixed ? undefined : selected === n"
      v-reference="() => !fixed && $emit('pick', n)"
    >
      <title v-if="!fixed">{{ tr('harmonica.holeClickToSelect', { v0: n }) }}</title>
      <rect x="-32" y="51" width="64" height="90" fill="transparent" />
      <text
        class="holeNumber"
        y="70"
        text-anchor="middle"
        fill="white"
        font-size="15"
        font-weight="650"
      >
        {{ n }}
      </text>
      <rect
        class="rim"
        x="-23"
        y="89"
        width="46"
        height="40"
        rx="11"
        :fill="n === selected ? '#cdff94' : 'url(#lip)'"
      />
      <rect
        x="-20"
        y="92"
        width="40"
        height="34"
        rx="9"
        :fill="n === selected ? 'url(#light)' : 'url(#hole)'"
        stroke="#121d1e"
      />
      <path v-if="n !== selected" d="M-17 115q17-5 34 0" stroke="#485655" opacity=".46" />
      <path class="positionMark" v-else d="M-7 166h14l-7-9z" fill="#caf8a0" />
    </g>
    <g v-for="x of [49, 872]" :key="x">
      <circle :cx="x" cy="109" r="9" fill="url(#bolt)" />
      <path :d="'M' + (x - 4) + ' 113l8-8'" stroke="#2c393b" stroke-width="2.7" />
    </g>
  </svg>
</template>
