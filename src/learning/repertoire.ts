import { makeSteps } from './phrasing'
import type { Sheet } from './scoreFiles'
import { label } from '../music'
import { tr, uiLabel } from '../i18n'
// Single-line teaching reductions of historical scores. No modern arrangements or performances.
const twinkle = '60 60 67 67|69 69 67:2|65 65 64 64|62 62 60:2'
const answer = '67 67 65 65|64 64 62:2'
const joy = '66 66 67 69|69 67 66 64|62 62 64 66|66:1.5 64:.5 64:2'
const joy2 = '66 66 67 69|69 67 66 64|62 62 64 66|64:1.5 62:.5 62:2'
const minuet =
  '74 67:.5 69:.5 71:.5 72:.5|74 67 67|76 72:.5 74:.5 76:.5 78:.5|79 67 67|72 74:.5 72:.5 71:.5 69:.5|71 72:.5 71:.5 69:.5 67:.5|66 67:.5 69:.5 71:.5 67:.5|69:3'
const second =
  '74 67:.5 69:.5 71:.5 72:.5|74 67 67|76 72:.5 74:.5 76:.5 78:.5|79 67 67|72 74:.5 72:.5 71:.5 69:.5|71 72:.5 71:.5 69:.5 67:.5|69 71:.5 69:.5 67:.5 66:.5|67:3'
const trio =
  '83 79:.5 81:.5 83:.5 79:.5|81 74:.5 76:.5 78:.5 74:.5|79 76:.5 78:.5 79:.5 74:.5|73 71:.5 73:.5 69|69:.5 71:.5 73:.5 74:.5 76:.5 78:.5|79 78 76|78 69 73|74:3'
const finale =
  '74 67:.5 66:.5 67|76 67:.5 66:.5 67|74 72 71|69 67:.5 66:.5 67|60:.5 62:.5 64:.5 66:.5 67:.5 69:.5|71 69 67|69 74 66|67:3'
export const stages = ['入门', '初级', '进阶', '中级', '高级', '综合']
export const study: Record<string, [string, string, string, string]> = {
  mahler: [
    '能分清吹吸和四拍强弱',
    '从慢拍开始，唱准小三度，句末落稳',
    '每两小节换一次气。降 B 先定位再按键，避免漏掉下一音。',
    '马勒将熟悉的轮唱曲调转为小调，由低音乐器引出，随后声部依次加入。',
  ],
  mozart: [
    '能在稳定拍点上连吹四拍',
    '同音分开发音，换句不停拍',
    '第四、第八小节末收气，重复音靠轻吐分隔，保持音量一致。',
    '法国曲调在这组钢琴变奏曲里先以主题出现，随后有十二次变化。',
  ],
  minuet: [
    '能读八分音符和一个升号',
    '连贯完成三拍子中的跨孔与级进',
    '先慢练第一拍的大跳，第四小节后换气，下一小节提前准备跨孔。',
    '见于安娜·玛格达莱娜的键盘曲集。这里用开头八小节学习舞曲的重心。',
  ],
  joy: [
    '能区分升 F 与 F，读懂附点',
    '用四分音符为单位稳定演奏附点与短音',
    '第四、第八、第十二小节句尾换气。第十小节先拆开两个短音再接长音。',
    '第九交响曲末乐章从器乐陈述走向人声合唱，留意主题怎样被重复和扩展。',
  ],
  night: [
    '会分三拍，能分配六拍气息',
    '长音保持音高，附点后短音轻起',
    '第四、第八小节后补气。高音前留足气息，尾句长音逐渐收束。',
    '格鲁伯的歌曲原有声乐与伴奏，练习版取一节主旋律，按三拍组织。',
  ],
  dance: [
    '掌握本曲开篇，能连续读八分音符',
    '独立读完全曲，把大跳、临时升号与三拍律动连起来',
    '每八小节检查余气。第十七小节换高音区，第二十小节先找升 C，再从两小节前连奏。',
    '把前八小节放回整个舞曲，比较上下两段和回归主调时的稳定感。',
  ],
}
export const catalog = [
  {
    id: 'mozart',
    name: '小星星变奏曲 · 主题',
    grade: '初级',
    key: 'C 大调',
    meter: 4,
    f: 0,
    bpm: 72,
    skill: '同音起奏',
    style: '古典主义',
    author: '莫扎特 · K.265',
    source: '1878 · Breitkopf & Härtel',
    music: [twinkle, answer, answer, twinkle].join('|'),
    guide: '先听开头的重复音和上行五度。中段同一个下行问句重复两次，末段回到开头。',
    form: 'A – B – A',
    breaks: [0, 4, 8],
    harmony: '首句从主音出发，末句回到主音。对比停在属音与停在主音的稳定感。',
  },
  {
    id: 'joy',
    name: '欢乐颂 · 主题',
    grade: '中级',
    key: 'D 大调',
    meter: 4,
    f: 2,
    bpm: 96,
    skill: '附点与推键',
    style: '古典主义',
    author: '贝多芬 · 第九交响曲终乐章',
    source: '1826 · Schott',
    music: [joy, joy2, '64 64 66 62|64 66:.5 67:.5 66 62|64 66:.5 67:.5 66 64|62 64 57:2', joy2].join(
      '|',
    ),
    guide: '从第三级起步，比较前两句不同的句尾。中间段加入更密的短音，结尾重现第二句。',
    form: 'A – A′ – B – A′',
    breaks: [0, 4, 8, 12],
    harmony: '前句停在第二级，后句落在主音。注意 D 大调的升 F 与升 C。',
  },
  {
    id: 'minuet',
    name: 'G 大调小步舞曲 · 开篇',
    grade: '进阶',
    key: 'G 大调',
    meter: 3,
    f: 1,
    bpm: 108,
    skill: '跨孔与连奏',
    style: '巴洛克',
    author: '佩措尔德 · BWV Anh.114',
    source: '1894 · Breitkopf und Härtel',
    music: minuet,
    guide: '留意第一拍的大跳与随后级进的对比，第三小节将相似轮廓移到更高位置。',
    form: '开头两组四小节',
    breaks: [0, 4],
    harmony: '听 G 大调中的升 F 与 G 的半音关系。第八小节停在 A，这里仍有继续的期待。',
  },
  {
    id: 'mahler',
    name: '第一交响曲 · 轮唱主题',
    grade: '入门',
    key: 'D 小调',
    meter: 4,
    f: -1,
    bpm: 60,
    skill: '小调单音与节拍',
    style: '浪漫主义',
    author: '马勒 · 第三乐章',
    source: '1899 · Weinberger',
    music:
      '74 76 77 74|74 76 77 74|77 79 81:2|77 79 81:2|81:.5 82:.5 81:.5 79:.5 77 74|81:.5 82:.5 81:.5 79:.5 77 74|74 69 74:2|74 69 74:2',
    guide: '先听相同的一小节怎样回答自己。第五小节短音加密后，末句用长音收住。',
    form: 'A – B – C – D',
    breaks: [0, 2, 4, 6],
    harmony: '相邻的 E 与 F 形成半音，F 与主音 D 相距小三度。',
  },
  {
    id: 'night',
    name: '平安夜 · 单节全曲',
    grade: '高级',
    key: 'C 大调',
    meter: 3,
    f: 0,
    bpm: 84,
    skill: '附点与长句控制',
    style: '浪漫主义',
    author: '格鲁伯 · H.145',
    source: '约 1845 · 作曲家手稿',
    music:
      '67:1.5 69:.5 67|64:3|67:1.5 69:.5 67|64:3|74:2 74|71:3|72:2 72|67:3|69:2 69|72:1.5 71:.5 69|67:1.5 69:.5 67|64:3|69:2 69|72:1.5 71:.5 69|67:1.5 69:.5 67|64:3|74:2 74|77:1.5 74:.5 71|72:3|76:3|72 67 64|67:1.5 65:.5 62|60:3|60:3',
    guide: '开头两句呼应，中段将相同乐句唱两遍，结尾从高音回到低音主音。',
    form: 'A – B – C – C – D – 尾句',
    breaks: [0, 4, 8, 12, 16, 20],
    harmony: '比较 F、A、C 与 G、B、D 两组和弦音，听末句如何落回 C。',
  },
  {
    id: 'dance',
    name: 'G 大调舞曲 · 两段全曲',
    grade: '综合',
    key: 'G 大调',
    meter: 3,
    f: 1,
    bpm: 108,
    skill: '转调与长篇背谱',
    style: '巴洛克',
    author: '佩措尔德 · BWV Anh.114',
    source: '1894 · Breitkopf und Härtel',
    music: [minuet, second, trio, finale].join('|'),
    guide: '上段两句开头相同，句尾不同。下段先升到高音区，再回到开头的音区，教学版略去每段反复。',
    form: 'A – A′ – B – B′',
    breaks: [0, 8, 16, 24],
    harmony: '下段出现升 C，感受 D 暂时成为落点，再观察 C 还原后回到 G。',
  },
]
const editions = new Map(catalog.map((work) => ['edition-' + work.id, work]))
export function editionWork(id: string) {
  return editions.get(id)
}

// Local editions retain the original ID even when renamed. Never translate
// an imported title, a custom title, or the name stored in a score.
export function scoreTitle(sheet: Pick<Sheet, 'id' | 'name'>) {
  const work = editionWork(sheet.id)
  if (work) return work.name === sheet.name ? uiLabel(work.name) : sheet.name
  const scale = /^scale-(\d{1,3})-(true|false)-(true|false)$/.exec(sheet.id)
  if (scale && Number(scale[1]) <= 127) {
    const root = label(Number(scale[1]))
    const mode = scale[2] === 'true' ? ' 自然小调' : ' 大调'
    const direction = scale[3] === 'true' ? '下行' : '上行'
    if (sheet.name === root + mode + direction)
      return tr('scoreIntroduction.combine', { v0: root + uiLabel(mode), v1: uiLabel(direction) })
  }
  return sheet.name
}

// Only built-in category values have localized labels. In particular, a user
// category can share a name with any unrelated button or instrument.
const presetCategories = new Set([
  ...stages,
  '未分类',
  '批量导入',
  '原创',
  '改编',
  '编辑谱',
  '人声转谱',
  '歌唱',
  '口琴音阶',
])
export function categoryLabel(category: string) {
  return presetCategories.has(category) ? uiLabel(category) : category
}

export function edition(c: (typeof catalog)[number]): Sheet {
  const notes = c.music.split('|').flatMap((bar) =>
    bar.split(' ').map((token) => {
      const [m, l = '1'] = token.split(':')
      return [+m + (c.id === 'joy' ? 12 : 0), +l] as [number, number]
    }),
  )
  return {
    kind: 'sheet',
    id: 'edition-' + c.id,
    name: c.name,
    star: false,
    time: Date.now(),
    category: c.grade,
    marks: [],
    steps: makeSteps(notes, c.meter, c.f),
    bpm: c.bpm,
  }
}
export function segments(s: Sheet, size = 4) {
  const starts = s.steps.flatMap((step, i) => (step.offset === 0 ? [i] : []))
  return starts.flatMap((left, i) =>
    i % size ? [] : [{ left, right: (starts[i + size] ?? s.steps.length) - 1, bar: s.steps[left].bar }],
  )
}
export function pitchRange(sheet: Sheet) {
  const pitches = sheet.steps.flatMap((s) => (s.midi === null ? [] : [s.midi]))
  return pitches.length
    ? label(Math.min(...pitches)) + ' – ' + label(Math.max(...pitches))
    : tr('common.rest')
}
