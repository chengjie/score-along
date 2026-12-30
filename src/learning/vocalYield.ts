// Yield to controls and cancellation between small CPU slices. WKWebView
// throttles chained zero-delay timers when the window is covered, which can
// otherwise turn a few seconds of rhythm work into minutes in the queue.
export function yieldAudioWork() {
  if (typeof window === 'undefined' || typeof MessageChannel === 'undefined')
    return new Promise<void>((resolve) => setTimeout(resolve, 0))
  return new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      port2.close()
      resolve()
    }
    port2.postMessage(null)
  })
}
