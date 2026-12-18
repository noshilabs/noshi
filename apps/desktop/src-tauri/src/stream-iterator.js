// Older WebKit supports DecompressionStream, but cannot iterate its output.
// Supply only the missing web API, before the inscription's scripts run.
(() => {
  if (self === top || typeof ReadableStream === 'undefined') return;
  if (location.protocol !== 'nisite:' &&
      !(location.origin === 'https://index.noshi.cc' && location.pathname.startsWith('/content/'))) return;
  const streams = ReadableStream.prototype;
  if (streams[Symbol.asyncIterator]) return;
  Object.defineProperty(streams, Symbol.asyncIterator, {
    configurable: true, writable: true,
    value: async function* ({ preventCancel = false } = {}) {
      const reader = this.getReader();
      let done = false;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) { done = true; return; }
          yield chunk.value;
        }
      } finally {
        try {
          if (!done && !preventCancel) await reader.cancel();
        } finally {
          reader.releaseLock();
        }
      }
    },
  });
})();
