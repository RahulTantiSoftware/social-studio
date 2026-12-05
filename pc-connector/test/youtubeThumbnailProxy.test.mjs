import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  clearTtsTurnBudget,
  registerTtsTurnBudget,
  startTtsProxy,
} from "../src/ttsProxy.js";

test("YouTube thumbnail proxy enforces workspace jail and forwards authenticated uploads", async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-yt-thumb-ws-"));
  const outsideFile = path.join(os.tmpdir(), `outside-secret-${Date.now()}.jpg`);
  const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const thumbRel = path.join("google_flow", "2026-12_story", "final", "Story_Thumbnail_16x9.jpg");
  const thumbAbs = path.join(workDir, thumbRel);
  fs.mkdirSync(path.dirname(thumbAbs), { recursive: true });
  fs.writeFileSync(thumbAbs, validJpeg);
  fs.writeFileSync(outsideFile, validJpeg);

  let receivedThumbReq = null;
  let receivedToken = "";

  const mockBackend = http.createServer(async (req, res) => {
    receivedToken = req.headers["x-connector-token"] || "";
    if (req.method === "GET" && req.url?.startsWith("/api/publish-jobs")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify([
          {
            id: "job-1",
            mediaAssetId: "media-1",
            platform: "YOUTUBE",
            accountName: "Brainora",
            title: "Chatur Kisan",
            status: "PUBLISHED",
            platformPostId: "ytVid123456",
            platformPostUrl: "https://www.youtube.com/watch?v=ytVid123456",
            scheduledAt: "2026-12-05T04:30:00Z",
          },
        ])
      );
      return;
    }
    if (req.method === "POST" && req.url === "/api/youtube/thumbnail") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      receivedThumbReq = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          youtubeVideoId: "ytVid123456",
          thumbnailUrl: "https://i.ytimg.com/vi/ytVid123456/maxresdefault.jpg",
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => mockBackend.listen(0, "127.0.0.1", r));
  const backendPort = mockBackend.address().port;

  const proxyServer = startTtsProxy({
    port: 0,
    host: "127.0.0.1",
    serverHttpUrl: `http://127.0.0.1:${backendPort}`,
    connectorToken: "test-secret-connector-tok",
  });
  await new Promise((r) => proxyServer.once("listening", r));
  const proxyPort = proxyServer.address().port;

  const turnToken = "tok-flow-thumb-test";
  registerTtsTurnBudget(turnToken, {
    conversationId: "flow-video-brainora123",
    requestId: "req-1",
    cwd: workDir,
  });

  try {
    // 1. GET /api/youtube/jobs returns channel YouTube jobs cleanly
    const jobsRes = await fetch(`http://127.0.0.1:${proxyPort}/session/${turnToken}/api/youtube/jobs`);
    assert.equal(jobsRes.status, 200);
    const jobsJson = await jobsRes.json();
    assert.equal(jobsJson.ok, true);
    assert.equal(jobsJson.studioScope, "FLOW");
    assert.equal(jobsJson.jobs[0].youtubeVideoId, "ytVid123456");
    assert.equal(receivedToken, "test-secret-connector-tok");

    // 2. Workspace jail blocks reading outside cwd (403)
    const escapeRes = await fetch(`http://127.0.0.1:${proxyPort}/session/${turnToken}/api/youtube/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filePath: outsideFile }),
    });
    assert.equal(escapeRes.status, 403);

    // 3. Valid workspace thumbnail uploads cleanly with FLOW studioScope
    const okRes = await fetch(`http://127.0.0.1:${proxyPort}/session/${turnToken}/api/youtube/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filePath: thumbRel }),
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(receivedThumbReq.conversationId, "flow-video-brainora123");
    assert.equal(receivedThumbReq.studioScope, "FLOW");
    assert.equal(receivedThumbReq.contentType, "image/jpeg");
    assert.deepEqual(Buffer.from(receivedThumbReq.imageBase64, "base64"), validJpeg);
  } finally {
    clearTtsTurnBudget(turnToken);
    proxyServer.close();
    mockBackend.close();
    fs.rmSync(workDir, { recursive: true, force: true });
    if (fs.existsSync(outsideFile)) fs.unlinkSync(outsideFile);
  }
});
