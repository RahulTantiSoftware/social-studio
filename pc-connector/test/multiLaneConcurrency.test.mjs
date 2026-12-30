import test from "node:test";
import assert from "node:assert/strict";
import { classifyTurnLane, getLaneLimit, getQueueStats } from "../src/agyRunner.js";

test("3-lane multi-user concurrency separates FAST chats, FLOW turns, and heavy VIDEO renders", () => {
  assert.equal(classifyTurnLane({ isVideoExecutionTurn: false, effectiveFlowMode: false }), "FAST");
  assert.equal(classifyTurnLane({ isVideoExecutionTurn: false, effectiveFlowMode: true }), "FAST");
  assert.equal(classifyTurnLane({ isVideoExecutionTurn: true, effectiveFlowMode: true }), "FLOW");
  assert.equal(classifyTurnLane({ isVideoExecutionTurn: true, effectiveFlowMode: false }), "VIDEO");

  assert.ok(getLaneLimit("FAST") >= 8, "FAST lane should allow >= 8 concurrent chats");
  assert.ok(getLaneLimit("FLOW") >= 3, "FLOW lane should allow >= 3 concurrent isolated Flow tabs");
  assert.ok(getLaneLimit("VIDEO") >= 1, "VIDEO lane should have a positive limit");

  const stats = getQueueStats();
  assert.ok(stats.lanes && stats.lanes.FAST && stats.lanes.FLOW && stats.lanes.VIDEO);
  assert.equal(stats.lanes.FAST.max, getLaneLimit("FAST"));
  assert.equal(stats.lanes.FLOW.max, getLaneLimit("FLOW"));
  assert.equal(stats.lanes.VIDEO.max, getLaneLimit("VIDEO"));
});
