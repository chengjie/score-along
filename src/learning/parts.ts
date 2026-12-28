import { parseMusicXML, type Step } from './score'
import { harmonyXML, readHarmony } from './scoreMarks'
import type { Part } from './scoreFiles'
import { toXml } from './editor'
import { canLowerSteps, lowerPart } from './scoreRegister'
export const escapeXml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
// A part with independent voices uses backup/forward to move the measure cursor.
// Rebuild one staff per voice, preserving leading gaps and common measure lengths.
export function separate(xml: string, name: string, bpm: number): Part[] {
  if (xml.length > 2e6 || /<!ENTITY|<!DOCTYPE[^>]*\[/i.test(xml))
    throw Error('不支持自定义实体或大型文件')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const parts = [...doc.querySelectorAll('score-partwise > part')]
  if (!parts.length || doc.querySelector('parsererror')) throw Error('无法读取 MusicXML')
  const octave = doc
    .querySelector(
      'score-partwise > identification > miscellaneous > miscellaneous-field[name="score-along-tonic-octave"]',
    )
    ?.textContent?.trim()
  const out: Part[] = []
  for (const [pi, part] of parts.entries()) {
    // MusicXML can reuse a voice number on the two staves of a piano.
    const staff = (n: Element) => n.querySelector('staff')?.textContent?.trim() || '1'
    const voice = (n: Element) =>
      JSON.stringify([staff(n), n.querySelector('voice')?.textContent?.trim() || '1'])
    const ids = [...new Set([...part.querySelectorAll('note')].map(voice))]
    if (!ids.length || ids.length + out.length > 16) throw Error('请选择 1 到 16 个声部')
    const tracks = ids.map((id) => JSON.parse(id) as [string, string])
    const multipleStaves = new Set(tracks.map(([staff]) => staff)).size > 1
    const partName =
      [...doc.querySelectorAll('score-part')].find((x) => x.id === part.id)?.querySelector('part-name')
        ?.textContent || '声部 ' + (pi + 1)
    const measures = Array<string>(ids.length).fill('')
    let divisions = 0
    for (const m of part.querySelectorAll('measure')) {
      const lanes = ids.map(() => ({ pos: 0, notes: '' }))
      let cursor = 0,
        end = 0,
        lastLane = -1
      const space = (d: number) => (d > 0 ? '<forward><duration>' + d + '</duration></forward>' : '')
      for (const e of m.children) {
        const tag = e.localName
        if (tag === 'attributes') {
          // All outstanding positions must use the new division before
          // inserting the next gap, even when the unit changes mid-bar.
          const next = Number(e.querySelector('divisions')?.textContent ?? divisions)
          if (next > 0 && divisions > 0 && next !== divisions) {
            const scale = next / divisions
            cursor *= scale
            end *= scale
            for (const lane of lanes) lane.pos *= scale
          }
          divisions = next
          // Keep each change at its original position. Copy common attributes
          // and only the numbered overrides for the current staff. A clef
          // without a number belongs to staff 1, not to every staff.
          for (const [i, lane] of lanes.entries()) {
            const attributes = e.cloneNode(true) as Element
            for (const tag of ['clef', 'key', 'time', 'transpose']) {
              const fields = [...attributes.querySelectorAll(tag)]
              const override = fields.some((child) => child.getAttribute('number') === tracks[i][0])
              for (const child of fields) {
                const number = child.getAttribute('number')
                if (
                  number
                    ? number !== tracks[i][0]
                    : override || (tag === 'clef' && tracks[i][0] !== '1')
                )
                  child.remove()
              }
            }
            lane.notes += attributes.outerHTML
          }
          continue
        }
        if (tag === 'harmony') {
          const h = readHarmony(e)
          if (!h) continue
          // Each reconstructed voice can be ahead of or behind the part's
          // cursor after <backup>/<forward>. Preserve the original onset.
          for (const [i, lane] of lanes.entries())
            if (!e.querySelector('staff') || staff(e) === tracks[i][0])
              lane.notes += harmonyXML(h.name, cursor + h.offset - lane.pos)
          continue
        }
        if (tag === 'direction' || tag === 'sound' || tag === 'barline') {
          for (const [i, lane] of lanes.entries())
            if (!e.querySelector('staff') || staff(e) === tracks[i][0]) lane.notes += e.outerHTML
          continue
        }
        if (!['note', 'forward', 'backup'].includes(tag)) continue
        const d = Number(e.querySelector('duration')?.textContent ?? 0)
        if (!Number.isFinite(d) || (e.querySelector('grace') ? d !== 0 : d <= 0))
          throw Error('无效时值，请检查 duration。')
        if (tag === 'backup' || tag === 'forward') {
          lastLane = -1
          cursor += tag === 'backup' ? -d : d
        } else {
          const index = ids.indexOf(voice(e))
          const lane = lanes[index]
          if (e.querySelector('chord')) {
            if (lastLane !== index) throw Error('暂不支持多声部中缺少首音或位置不符的和弦。')
          } else {
            if (cursor < lane.pos) throw Error('声部重叠，请为各声部编号')
            lane.notes += space(cursor - lane.pos)
            cursor += d
            lane.pos = cursor
          }
          lastLane = index
          lane.notes += e.outerHTML
        }
        if (cursor < 0) throw Error('小节时间越界')
        end = Math.max(end, cursor)
      }
      lanes.forEach((l, i) => {
        measures[i] +=
          (m.getAttribute('implicit') === 'yes'
            ? '<measure implicit="yes" number="'
            : '<measure number="') +
          escapeXml(m.getAttribute('number') || '') +
          '">' +
          l.notes +
          space(end - l.pos) +
          '</measure>'
        if (measures[i].length > 2e6) throw Error('声部过长')
      })
    }
    for (const [i, s] of measures.entries()) {
      const steps = parseMusicXML('<score-partwise><part>' + s + '</part></score-partwise>')
      out.push({
        ...(octave === '5' ? { tonicOctave: 5 } : {}),
        name:
          parts.length === 1 && ids.length === 1
            ? name
            : partName +
              (multipleStaves ? ' · 谱表 ' + tracks[i][0] : '') +
              (ids.length > 1 ? ' · ' + tracks[i][1] : ''),
        steps,
        bpm,
      })
    }
  }
  return octave === '5' && out.every((part) => canLowerSteps(part.steps)) ? out.map(lowerPart) : out
}
export function partsXML(steps: Step[], bpm: number, others: Part[], tonicOctave: 4 | 5 = 4) {
  const parts = [{ name: 'Studio', steps, bpm }, ...others]
  const lower = tonicOctave === 5 && parts.every((part) => canLowerSteps(part.steps))
  const all = lower ? parts.map(lowerPart) : parts
  // Only unconvertible legacy material still needs the old notation marker.
  const reference =
    tonicOctave === 5 && !lower
      ? '<identification><miscellaneous><miscellaneous-field name="score-along-tonic-octave">5</miscellaneous-field></miscellaneous></identification>'
      : ''
  return (
    '<score-partwise version="4.0">' +
    reference +
    '<part-list>' +
    all
      .map(
        (p, i) =>
          '<score-part id="P' +
          (i + 1) +
          '"><part-name>' +
          escapeXml(p.name) +
          '</part-name></score-part>',
      )
      .join('') +
    '</part-list>' +
    all
      .map(
        (p, i) =>
          '<part id="P' +
          (i + 1) +
          '">' +
          toXml(p.steps, bpm).split('<part id="P1">')[1].split('</part>')[0] +
          '</part>',
      )
      .join('') +
    '</score-partwise>'
  )
}
