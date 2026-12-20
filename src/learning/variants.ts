import { topics, relatives, wheel } from './curriculum'
import { label, fingerings } from '../music'
const names = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const sol = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si']
const parts = ['根音', '三音', '五音', '七音']
const majors = ['C', 'G', 'D', 'A', 'E', 'F', 'B♭']
const dominant = ['G', 'D', 'A', 'E', 'B', 'C', 'F']
const lead = ['B', 'F♯', 'C♯', 'G♯', 'D♯', 'E', 'A']
const tonic = [60, 67, 62, 69, 64, 65, 70]
export function variant(id: number, seed?: number) {
  const item = topics[id]
  if (seed === undefined || !item) return item
  const n = (seed + id * 13) % 420,
    k = n % 7,
    j = n % 4,
    m = 60 + (n % 12),
    v = n % 3
  function ask(
    question: string,
    value: string | number,
    wrong: (string | number)[],
    explanation: string,
  ) {
    const answer = String(value)
    const opts = [...new Set([answer, ...wrong.map(String)])].slice(0, 3)
    const shift = (n + id) % 3
    return {
      ...item,
      question,
      answer,
      options: [...opts.slice(shift), ...opts.slice(0, shift)],
      text: explanation,
    }
  }
  function number(q: string, a: number, reason: string) {
    return ask(q, a, [a + 1, a > 1 ? a - 1 : a + 2], reason)
  }
  function note(q: string, a: number, reason: string) {
    return ask(q, label(a), [label(a - 1), label(a + 1)], reason)
  }
  switch (id) {
    case 0:
      return ask(
        '固定唱名 ' + sol[k] + ' 对应哪个音名？',
        names[k],
        names.slice(k + 1).concat(names),
        '把 C 到 B 与 Do 到 Si 一一对应，再从随机白键反查。',
      )
    case 1:
      return number(
        '基频 ' + (220 + n) + ' Hz 升一个八度后是多少 Hz？',
        (220 + n) * 2,
        '频率翻倍，同名音升高一个八度。试着在两组黑键之间找同名白键。',
      )
    case 2:
      return number(
        '钢琴上行 ' + (j + 2) + ' 个全音跨几个半音？',
        2 * (j + 2),
        '相邻琴键相距一个半音，白键之间有时没有黑键。',
      )
    case 3:
      return note(
        label(m) + ' 降低一个半音，等高音是？',
        m - 1,
        '先向左移一个琴键。等音可以异名，还原号只取消变化。',
      )
    case 4:
      return ask(
        '高音谱表从下往上第 ' + (j + 1) + ' 间是什么音？',
        'FACE'[j],
        ['F', 'A', 'C', 'E'],
        '四个间从下向上是 F、A、C、E。先定位中央 C 再逐级数。',
      )
    case 5:
      return ask(
        '低音谱表第 ' + (j + 1) + ' 线是什么音？',
        'GBDF'[j],
        ['G', 'B', 'D', 'F'],
        '低音谱号的两点包住第四线 F。换谱号时不能直接照搬原位置。',
      )
    case 6:
      return ask(
        '1=C 时，简谱 ' + (k + 1) + ' 对应哪个音名？',
        names[k],
        names,
        '先确定 1 对应的主音，再按音阶逐级数。点在上方表示升八度。',
      )
    case 7:
      return number(
        j + 1 + ' 个二分音符等于多少个八分音符？',
        4 * (j + 1),
        '二分音符可以等分为四个八分音符。休止符也要严格计时。',
      )
    case 8:
      return number(
        v + 2 + '/4 拍两小节共有几个四分音符？',
        (v + 2) * 2,
        '分母给出单位，分子给出数量。先划拍，再读节奏。',
      )
    case 9:
      return number(
        (v + 2) * 3 + '/8 按每三个八分音符一组，每小节几大拍？',
        v + 2,
        '复拍子按三等分组合，强拍放在每组开头。',
      )
    case 10:
      return number(
        j + 1 + ' 个附点四分音符等于几个八分音符？',
        (j + 1) * 3,
        '附点增加原时值的一半。先细分成八分音符，把最后一格数满。',
      )
    case 11:
      return number(
        '同音的 ' + (j + 2) + ' 个四分音符用延音线连在一起，需要起音几次？',
        1,
        '同音延音线贯通时值，只起音一次。连奏线连接不同音时仍要换音。',
      )
    case 12:
      return number(
        '从 ' + names[k] + ' 上行到 ' + names[(k + v + 2) % 7] + ' 是几度？',
        v + 3,
        '音程度数包括首尾两个音名。先数音名，再数半音。',
      )
    case 13:
      return number(
        ['小二度', '大二度', '小三度', '大三度'][j] + ' 跨几个半音？',
        j + 1,
        '同度数的大小音程相差一个半音，用相邻琴键验证。',
      )
    case 14:
      return note(
        label(m) + ' 上方的' + ['纯四度', '纯五度', '纯八度'][v] + ' 是哪个音高？',
        m + [5, 7, 12][v],
        '纯四、纯五、纯八度分别相距 5、7、12 个半音。',
      )
    case 15:
      return number(k + 2 + ' 度音程转位后为几度？', 7 - k, '转位前后度数合计九，大变小、纯仍为纯。')
    case 16:
      return note(
        label(tonic[k]) + ' 为主音的大调，第三级音高为？',
        tonic[k] + 4,
        '自然大调起始连续两个全音。比较同主音小调的第三级。',
      )
    case 17:
      return note(
        label(m) + ' 为主音的自然小调，第三级音高为？',
        m + 3,
        '自然小调第三级与主音相距三个半音。试唱时保留主音感。',
      )
    case 18:
      return number(
        wheel[j + 1] + ' 大调调号有几个升号？',
        j + 1,
        '从 C 开始沿五度圈顺时针，每一步加一个升号。',
      )
    case 19:
      return ask(
        wheel[n % 12] + ' 大调的关系小调是？',
        relatives[n % 12],
        relatives,
        '关系大小调共用调号，小调主音在大调主音下方小三度。',
      )
    case 20:
      return note(
        '以 ' + label(m) + ' 为根音的大三和弦，五音音高是？',
        m + 7,
        '大三和弦的两个三度从下往上为大三度和小三度。',
      )
    case 21:
      return number(
        ['大七', '小七', '属七', '减七'][j] + '和弦的根音和七音相距几个半音？',
        [11, 10, 10, 9][j],
        '比较七音时先确认根音，减七度比小七度再少一个半音。',
      )
    case 22:
    case 23: {
      const i = id === 22 ? v : j
      return ask(
        (id === 22 ? '三' : '七') +
          '和弦的' +
          ['原位', '第一转位', '第二转位', '第三转位'][i] +
          '最低音是？',
        parts[i],
        parts,
        '转位只改变低音与排列，不改变根音。对照键盘移动低音。',
      )
    }
    case 24:
      return ask(
        majors[k] + ' 大调的属音是？',
        dominant[k],
        dominant,
        '属音为第五级。先找主音，再向上数纯五度。',
      )
    case 25:
      return ask(majors[k] + ' 大调的导音是？', lead[k], lead, '导音在主音下方半音，有趋向主音的倾向。')
    case 26:
      return ask(
        '调号与 ' + relatives[n % 12] + ' 相同，主音为 ' + wheel[n % 12] + '，属于哪个大调？',
        wheel[n % 12],
        wheel,
        '调号只能提示候选调性，还要听开头、终止及重心。',
      )
    case 27:
      return note(
        '整体向上移调 ' + (v + 1) + ' 个半音，原来的 ' + label(m) + ' 变成？',
        m + v + 1,
        '移调时各音移动相同距离，转调则指作品中调性中心改变。',
      )
    case 28: {
      const p = 60 + (n % 24)
      return number(
        'C 调十二孔口琴中 ' + label(p) + ' 有几种指法？',
        fingerings(p, false).length,
        '把每个孔的吹、吸与推键状态分开核对，选同音时考虑后续气息。',
      )
    }
    case 29:
      return note(
        '标准调弦第 1 弦空弦 E4，第 ' + (k + 1) + ' 品音高为？',
        65 + k,
        '相邻品相差一个半音，空弦记作零品。',
      )
    case 30:
      return note(
        '根音 ' + label(m) + ' 的小三和弦，三音为？',
        m + 3,
        '小三和弦的三音比大三和弦低一个半音。',
      )
    default:
      return note(
        '把 ' + label(m) + ' 降一个八度，得到？',
        m - 12,
        '先检查舒适音区。移低八度仍保留音名和相对关系。',
      )
  }
}
export const homework = [
  '随机找三个白键，先唱固定唱名再核对琴键。换一个八度再做一次。',
  '用高低音谱号各读四个音，遮住音名后在乐器上定位。',
  '进入节奏工坊，分别完成 3/4 和 6/8，录下静默小节的偏移。',
  '选一个音程，先预听目标，再分别用人声与口琴验证距离。',
  '选两个相邻调号，找出发生变化的音，在进阶技巧练对应音阶。',
  '比较原位与转位。保持根音判断，再写下低音名称。',
  '到曲目档案听两个不同句尾，描述哪个更稳定，再查它的音级。',
  '任选一首曲目，从陌生小节视奏，再背谱复测并记录困难。',
]
