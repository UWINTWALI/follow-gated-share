/**
 * Lets the app's Node-style handler run on hosts that use web Request and Response.
 * Covers only what this app uses: see http.js.
 */

function toNodeRequest(request) {
  const url = new URL(request.url);
  return {
    method: request.method,
    url: url.pathname + url.search,
    headers: {
      ...Object.fromEntries(request.headers),
      // Taken from the address itself, which is what the visitor really used.
      host: url.host,
      'x-forwarded-proto': url.protocol.slice(0, -1),
    },
    async* [Symbol.asyncIterator]() {
      if (request.body) yield* request.body;
    },
  };
}

/** @param {(req: object, res: object) => Promise<void>} handler */
export function toFetchHandler(handler) {
  return async request => {
    let response;
    let head;
    await handler(toNodeRequest(request), {
      get headersSent() { return Boolean(head); },
      writeHead(status, headers) { head = { status, headers }; },
      end(body) { response = new Response(request.method === 'HEAD' ? null : body, head); },
    });
    return response;
  };
}
