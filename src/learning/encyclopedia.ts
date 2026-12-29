import { tr, uiLabel } from '../i18n'
import { describeRhythm } from './describeRhythm'
import { figureRhythm, keyFor, numbered, pitchName, signature } from './notation'
import { writtenPitch, type Step } from './score'

const solfege = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si']
// A pitch class can stand for two key signatures. Preserve the score's written
// tonic when opening the atlas, including C♭ and C♯ at the octave boundary.
function atlasKey(tonic: number, source?: Step) {
  const fifths = source?.fifths ?? 0
  return (7 * fifths + 84) % 12 === tonic ? fifths : keyFor(tonic)
}

export function tonicName(tonic: number, source?: Step) {
  return signature[7 + atlasKey(tonic, source)].replace('b', '♭').replace('#', '♯')
}

export function lookupNote(midi: number, tonic: number, source?: Step, tonicOctave = 4) {
  const fifths = atlasKey(tonic, source)
  const original = source?.midi === midi ? source : undefined
  const name = original?.name ?? pitchName(midi, fifths)
  const p = writtenPitch(midi, name)
  // Only the selected note belongs in the isolated staff, not its chord,
  // decorations or ties to neighbours that are no longer visible.
  const step: Step = {
    midi,
    name,
    fifths,
    bar: '1',
    start: 0,
    offset: 0,
    unit: 1,
    length: original?.length ?? 1,
    tuplet: original?.tuplet,
    clef: original?.clef,
    slur: '',
    tieIn: false,
    tieOut: false,
  }
  const { text, oct } = numbered(step, tonicOctave)
  const digit = text.slice(-1)
  const accidental = text.slice(0, -1)
  const clef = {
    treble: 'encyclopedia.trebleStaff',
    bass: 'encyclopedia.bassStaff',
    alto: 'encyclopedia.altoStaff',
    tenor: 'encyclopedia.tenorStaff',
  }[step.clef ?? 'treble']
  return {
    step,
    clef: tr(clef),
    fixed: solfege['CDEFGAB'.indexOf(p.step)] + ['𝄫', '♭', '', '♯', '𝄪'][p.alter + 2],
    movable: solfege[Number(digit) - 1] + accidental,
    figure: { digit, accidental, oct, ...figureRhythm(step) },
    context: original && describeRhythm(original),
  }
}

export const categories = ['识谱', '节奏', '调式与和弦', '演奏记号', '口琴技巧'] as const
type Category = (typeof categories)[number]
type Entry = { group: Category; title: string; mark: string; detail: string }
function group(group: Category, items: [string, string, string][]): Entry[] {
  return items.map(([title, mark, detail]) => ({ group, title, mark, detail }))
}

const entries = [
  ...group('识谱', [
    [
      '音名与唱名',
      'Do',
      '音名用 C 到 B 表示，末尾的数字表示音区。固定唱名里 C 唱 Do。首调唱名里，大调主音唱 Do。谱上写 1 = G，G 就唱 Do。',
    ],
    [
      '五线谱与谱号',
      'G / F',
      '线和间都从下向上数。高音谱号第二线是 G4，低音谱号两点之间的第四线是 F3。中音谱号第三线是 C4，次中音谱号第四线是 C4。',
    ],
    [
      '中央 C 与加线',
      'C4',
      '高音谱表下加一线和低音谱表上加一线都表示中央 C。读加线时把五线谱向外延伸，继续按线、间交替数。',
    ],
    [
      '简谱与八度点',
      '1 = C',
      '1 至 7 表示音级，0 表示休止。数字上方每加一个点就升高一个八度，下方每加一个点就降低一个八度。数字右侧的点表示延长时值。',
    ],
    [
      '减时线与增时线',
      '1 —',
      '简谱数字每多一条下划线，时值就减半。同一拍内的短音可以连写减时线。数字右方每加一条增时线，就多一个四分音符的时长。',
    ],
    [
      '全音与半音',
      '½',
      '钢琴上相邻两键相差半音，黑键也计入。E 与 F、B 与上方的 C 之间没有黑键。两个半音合成一个全音，十二个半音构成一个八度。',
    ],
    [
      '升号、降号与还原号',
      '♯ ♭ ♮',
      '升号将本位音升高半音，降号降低半音，还原号恢复本位音。五线谱中的临时记号通常管到本小节结束，只影响同一线或间的音。',
    ],
    [
      '吉他六线谱',
      'TAB',
      '最上方是最细的一弦，数字表示品位，0 表示空弦。每升一品，音高就升高半音。同一音高常能在不同弦上找到。',
    ],
    [
      '钢琴指法',
      '1–5',
      '数字从拇指到小指依次为 1 到 5，左右手都一样。先分清谱上的指法和简谱音级，再决定手指落在哪个键上。',
    ],
    [
      '视唱与音区',
      '8va',
      '先看最低音与最高音。整段移高或降低一个八度，可以保留原有音程。8va 记在谱表上方时，虚线范围内的音升高八度演唱或演奏。',
    ],
  ]),
  ...group('节奏', [
    [
      '音符时值',
      '♩',
      '以四分音符为一拍，全音符占四拍，二分音符占两拍，八分音符占半拍，十六分音符占四分之一拍。符尾或符杠每多一层，时值减半。',
    ],
    [
      '附点与双附点',
      '♩·',
      '右侧的附点增加原时值的一半。以四分音符为一拍，附点四分音符占一拍半。第二个点再增加原时值的四分之一，合计一又四分之三拍。',
    ],
    [
      '休止符',
      '0',
      '休止时不发声，手里的拍子继续走。简谱用 0 表示休止。五线谱的整小节休止通常用全休止符表示，实际长度跟随拍号。',
    ],
    [
      '拍号与小节线',
      '3/4',
      '拍号的下方数字指定计数单位，上方数字表示一小节有几个这样的单位。3/4 表示每小节三个四分音符，竖直的小节线划分相邻小节。',
    ],
    [
      '复拍子',
      '6/8',
      '6/8 每小节有六个八分音符，常按两大拍感受。每大拍含三个八分音符，重心落在第一个和第四个。3/4 的重心组织则是三组，每组两个八分音符。',
    ],
    [
      '三连音',
      '3∶2',
      '常见的三连音把原来两个同类音符的时间均分为三份。三个八分音符三连音共占一个四分音符的时间，三下之间的距离相等。',
    ],
    [
      '延音线与连奏线',
      '⌒',
      '延音线连接同一音高，时值相加，只在开始时起音一次，跨过小节线也一样。连奏线把一组音连成乐句，仍需按各自时值换音。',
    ],
    [
      '切分与弱起',
      '＋',
      '切分节奏常在弱拍或弱位起音，持续到后面的强位。弱起从强拍之前开始，第一小节往往不满。先找下一个强拍，再往前数出起音位置。',
    ],
    [
      '速度与节拍器',
      'BPM',
      'BPM 表示每分钟的拍数，先看谱上指定的拍子单位。这里的速度以四分音符计，设成 120 BPM 时，一个四分音符持续半秒。',
    ],
  ]),
  ...group('调式与和弦', [
    [
      '调号与五度圈',
      '♯ / ♭',
      '调号写在谱号后，升号顺序为 F、C、G、D、A、E、B，降号顺序相反。五度圈从 C 大调顺时针走一步到 G 大调，增加一个升号。',
    ],
    [
      '大调与自然小调',
      '1 / 6',
      '自然大调相邻音级按全全半全全全半排列，自然小调按全半全全半全全排列。同一调号下，大调通常把 1 当主音，关系小调把 6 当主音。',
    ],
    [
      '主音与导音',
      '7',
      '主音是调性的中心。大调第七级离上方主音只有半音，称为导音。读谱时结合乐句的停顿与结束音判断主音，调号相同的曲子也可能有不同主音。',
    ],
    [
      '转调与移调',
      '±',
      '移调把整段的每个音移动相同的音程，保留原来的旋律关系。转调发生在曲子进行中，音乐的调性中心发生改变。',
    ],
    [
      '音程',
      '三度',
      '音程描述两音的距离。按音名字母数度数，首尾都算。再数半音确定音程性质，小三度跨三个半音，大三度跨四个，纯五度跨七个。',
    ],
    [
      '三和弦',
      'C / Cm',
      '从根音往上叠大三度再叠小三度，得到大三和弦。把顺序换成先小后大，得到小三和弦。和弦标记中，根音字母后的小写 m 表示小三和弦。',
    ],
    [
      '七和弦',
      'G7',
      '三和弦往上再叠一个三度形成七和弦。属七和弦由大三和弦加根音上方的小七度构成。G7 的根音是 G，七音是 F。',
    ],
    [
      '和弦转位',
      'C/E',
      '根音在最低音时是原位，三音在最低是第一转位，五音在最低是第二转位。斜杠后标明低音，例如 C/E 表示 C 大三和弦以 E 为低音。',
    ],
    [
      '和声功能',
      'I  IV  V',
      '在大调里，主和弦 I 给人稳定感。下属和弦 IV 常有离开主音的感觉，属和弦 V 有回到主和弦的倾向。罗马数字表示和弦根音所在音级。',
    ],
  ]),
  ...group('演奏记号', [
    [
      '力度记号',
      'p  f',
      'p 表示弱，f 表示强。mp 是中弱，mf 是中强。重复字母加强程度，如 pp 表示很弱，ff 表示很强。先听相邻乐句的力度差别。',
    ],
    [
      '渐强与渐弱',
      '＜ ＞',
      '从窄到宽的开口表示渐强，常写作 cresc.。从宽到窄表示渐弱，常写作 dim.。力度逐渐改变，速度保持不变，除非谱上另有标记。',
    ],
    [
      '断奏与保持音',
      '·  –',
      '符头上方或下方的小点表示断奏，短促发音后留出空隙。短横线表示保持音，通常要奏足时值。这两种记号都不改变下一音的起拍。',
    ],
    [
      '重音',
      '＞',
      '单个音符上方或下方的短尖角表示重音，让起音比周围更突出。跨越多个音的长尖角通常表示力度逐渐变化。',
    ],
    [
      '倚音与颤音',
      'tr',
      '倚音用小音符写在主音前，演奏时要给它留出时间。tr 表示颤音，主音和上方相邻音迅速交替。具体时机与起音要结合曲风和版本。',
    ],
    [
      '反复记号',
      '𝄆 𝄇',
      '看到双点在左的反复终止线，回到对应的反复起始线。没有起始线时通常从开头重复。若标出一房、二房，第二遍跳过一房，接入二房。',
    ],
    [
      '延长记号',
      '𝄐',
      '弧线包住一个点表示延长记号，可延长音符或休止的时间。延长多久要结合乐句和演奏处理，合奏时注意共同收音。',
    ],
    [
      '渐慢与还原速度',
      'rit.',
      'rit. 或 rall. 表示逐渐放慢。a tempo 表示回到此前的速度。先记住原速度的拍点，放慢时让每一拍自然拉长。',
    ],
  ]),
  ...group('口琴技巧', [
    [
      '单音与吹吸',
      'C4',
      'C 调 Solo 排列的半音阶口琴每四孔一组。松开推键时，第 1 孔吹吸为 C4、D4，第 5 孔吹吸为 C5、D5。1=C 时，中音 1 记作 C4，默认吹第 5 孔，实音为 C5。切换乐器会保留原谱的八度点和五线谱音位。',
    ],
    [
      '推键与半音',
      '＋½',
      '按下推键通常把音升高半音。例如第 2 孔吹气从 E4 变为 F4。第 12 孔按键吸气因琴型可能为 C7 或 D7，请在偏好设置中选与实琴相同的末孔。',
    ],
    [
      '同音换孔',
      '4 / 5',
      '第 4 和第 5 孔松键吹气都是 C5。遇到重复音或长距离换孔时，可以结合前后两个音的位置，选择移动距离更短的孔位。',
    ],
    [
      '换气与长乐句',
      '，',
      '先找乐句边界和休止符，在连续吹气或连续吸气之前留好换气空间。遇到延音线，尽量把换气移到整段延音之前或之后。',
    ],
    [
      '单吐、双吐与三吐',
      'Tu',
      '轻声做「吐」的动作分开起音。连续快速的音可以用「吐、库」交替双吐，三连音可以试「吐、吐、库」。保持相邻起音清楚、均匀。',
    ],
    [
      '手震音与喉颤音',
      '≈',
      '手震音用双手围出共鸣空间，再缓慢开合来改变音色。喉颤音通过轻微改变气流形成波动。先在舒适的长音上试，保持音高中心稳定。',
    ],
    [
      '八度与舌堵',
      '1 / 4',
      '第 1 孔与第 4 孔松键吹气相距一个八度。先分别确认两个音，再让嘴唇覆盖四个孔，用舌面轻盖中间两孔，让两个端音同时发声。',
    ],
    [
      '滑音与倚音',
      '↗',
      '滑音可以在保持气流的同时快速移动琴身，带过中间的孔。用推键做短倚音时，先找准主音的孔位，再决定推键的按下与释放时机。',
    ],
  ]),
]

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replaceAll(/\s/g, '').replaceAll('#', '♯')
}

export function lookupTerms(query: string, category?: Category) {
  const needle = normalize(query)
  if (!needle) return entries.filter((e) => e.group === category)
  // Keep canonical categories stable across language changes and match the labels on screen.
  const matches = (s: string) => normalize(s).includes(needle) || normalize(uiLabel(s)).includes(needle)
  const main = entries.filter((e) => matches(e.title) || matches(e.mark))
  return [
    ...main,
    ...entries.filter((e) => !main.includes(e) && (matches(e.detail) || matches(e.group))),
  ]
}
