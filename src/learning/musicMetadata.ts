// Read only local ID3v2.3/4 and FLAC metadata. Treat unknown or incomplete
// frames as optional. Never follow embedded URLs or render SVG artwork.
export function musicTags(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const result: { title?: string; artist?: string; picture?: Uint8Array } = {}
  const u32 = (i: number, little = false) => view.getUint32(i, little)
  const text = (i: number, end: number, encoding = 'utf8') =>
    new TextDecoder(encoding).decode(bytes.subarray(i, end)).split('\0')[0].trim()
  function field(key: string, value: string) {
    if (!value) return
    if (key === 'TITLE' || key === 'TIT2') result.title = value.slice(0, 100)
    if (key === 'ARTIST' || key === 'TPE1') result.artist = value.slice(0, 100)
  }
  function picture(start: number, end: number) {
    if (
      start >= 0 &&
      end <= bytes.length &&
      end - start > 32 &&
      end - start <= 4 * 1024 ** 2 &&
      ((bytes[start] === 0xff && bytes[start + 1] === 0xd8) || u32(start) === 0x89504e47)
    )
      result.picture = bytes.subarray(start, end)
  }
  try {
    if (text(0, 4) === 'fLaC') {
      for (let pos = 4; pos + 4 <= bytes.length;) {
        const block = bytes[pos],
          type = block & 127,
          end = pos + 4 + (u32(pos) & 0xffffff)
        if (end > bytes.length) break
        let p = pos + 4
        if (type === 4) {
          p += 4 + u32(p, true)
          const count = u32(p, true)
          p += 4
          for (let j = 0; j < Math.min(4096, count) && p + 4 <= end; j++) {
            const len = u32(p, true)
            p += 4
            if (p + len > end) break
            if (len <= 4096) {
              const s = text(p, p + len),
                eq = s.indexOf('=')
              field(s.slice(0, eq).toUpperCase(), s.slice(eq + 1).trim())
            }
            p += len
          }
        } else if (type === 6) {
          p += 4
          p += 4 + u32(p)
          p += 4 + u32(p)
          p += 16
          if (p + 4 <= end && p + 4 + u32(p) <= end) picture(p + 4, p + 4 + u32(p))
        }
        if (block & 128) break
        pos = end
      }
    } else if (text(0, 3) === 'ID3' && [3, 4].includes(bytes[3])) {
      const sync = (i: number) =>
        bytes[i] * 2097152 + bytes[i + 1] * 16384 + bytes[i + 2] * 128 + bytes[i + 3]
      const limit = Math.min(10 + sync(6), bytes.length)
      for (let i = 10; i + 10 <= limit;) {
        const key = text(i, i + 4),
          size = bytes[3] === 4 ? sync(i + 4) : u32(i + 4),
          p = i + 10,
          end = p + size
        if (size < 1 || end > limit) break
        const enc = bytes[p]
        if (key === 'APIC') {
          let j = bytes.indexOf(0, p + 1) + 2
          if (j <= p || j >= end) break
          const step = enc === 1 || enc === 2 ? 2 : 1
          while (j < end && (bytes[j] || (step === 2 && bytes[j + 1]))) j += step
          picture(j + step, end)
        } else if ((key === 'TIT2' || key === 'TPE1') && size <= 4096) {
          const charset =
            enc === 0
              ? 'windows-1252'
              : enc === 3
                ? 'utf8'
                : enc === 2 || bytes[p + 1] === 0xfe
                  ? 'utf-16be'
                  : 'utf-16le'
          field(key, text(p + 1, end, charset))
        }
        i = end
      }
    }
  } catch {
    /* An unreadable tag must not block a valid audio file. */
  }
  return result
}

export async function songInfo(bytes: Uint8Array, filename: string) {
  const tags = musicTags(bytes)
  const name = filename.replace(/\.[^.]+$/, '').trim() || filename
  let cover: string | undefined
  if (tags.picture) {
    try {
      const art = await createImageBitmap(new Blob([tags.picture.slice().buffer]), {
        resizeWidth: 144,
        resizeHeight: 144,
      })
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 144
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(art, 0, 0, 144, 144)
        cover = canvas.toDataURL('image/jpeg', 0.83)
      }
      art.close()
    } catch {
      /* fall back to a record cover */
    }
  }
  return { title: tags.title || name.slice(0, 100), artist: tags.artist ?? '', cover }
}
