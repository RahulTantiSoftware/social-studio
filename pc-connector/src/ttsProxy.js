import http from "node:http";

/**
 * Lightweight loopback-only ElevenLabs TTS proxy.
 * Allows sandboxed / Dockerized studio workers to generate voiceovers via
 * http://127.0.0.1:<port>/v1/text-to-speech/<voiceId> without ever exposing
 * the raw ELEVENLABS_API_KEY inside user workspaces or containers.
 */
export function startTtsProxy({ port = 4545, host = "127.0.0.1" } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, hasKey: Boolean(process.env.ELEVENLABS_API_KEY) }));
        return;
      }

      if (req.method !== "POST" || !req.url || !req.url.startsWith("/v1/text-to-speech/")) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }

      const apiKey = process.env.ELEVENLABS_API_KEY;
      if (!apiKey) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "ELEVENLABS_API_KEY not configured on connector" }));
        return;
      }

      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const upstreamUrl = `https://api.elevenlabs.io${req.url}`;

      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": req.headers["content-type"] || "application/json",
          Accept: req.headers["accept"] || "audio/mpeg",
        },
        body,
      });

      const responseBuf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type") || "audio/mpeg",
      });
      res.end(responseBuf);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `TTS proxy error: ${err.message}` }));
    }
  });

  server.on("error", (err) => {
    console.warn(`[tts-proxy] Could not bind ${host}:${port} (${err.message}) — skipping proxy.`);
  });

  server.listen(port, host, () => {
    console.log(`[tts-proxy] Loopback TTS proxy listening on http://${host}:${port}`);
  });

  return server;
}
