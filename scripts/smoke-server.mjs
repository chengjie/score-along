import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

// Chromium fetches worklet modules outside Playwright's page.route handler.
// Serve the actual build on loopback so /reed-input.js and the page share
// an origin, and keep the allowlist independent of the local file system.
export async function serveBuild() {
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? '/index.html' : req.url
    if (
      !/^\/(index\.html|mark\.svg|reed-input\.js|assets\/[\w-]+\.(?:js|css)|samples\/[\w-]+\.flac)$/.test(
        path,
      )
    ) {
      res.writeHead(404)
      res.end()
      return
    }
    res.setHeader(
      'Content-Type',
      {
        html: 'text/html',
        svg: 'image/svg+xml',
        css: 'text/css',
        js: 'application/javascript',
        flac: 'audio/flac',
      }[path.split('.').at(-1)],
    )
    try {
      res.end(await readFile('dist' + path))
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    async open(page) {
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      )
      await page.goto(origin)
    },
    close: () => server.close(),
  }
}
