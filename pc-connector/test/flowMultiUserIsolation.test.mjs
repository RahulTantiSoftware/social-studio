import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  clearFlowTurnBudget,
  filterCdpTargetsForTurn,
  getFlowTurnStatus,
  getOtherTurnOwnedTargetIds,
  inspectCdpClientCommand,
  registerFlowTurnBudget,
} from "../src/flowProxy.js";

test("Multi-user Flow isolation assigns separate per-turn download folders and hides rival tabs", () => {
  const tokenA = "userA_turn_token_1111";
  const tokenB = "userB_turn_token_2222";
  try {
    registerFlowTurnBudget(tokenA, { enabled: true, unlimited: true, cwd: process.cwd() });
    registerFlowTurnBudget(tokenB, { enabled: true, unlimited: true, cwd: process.cwd() });

    const budgetA = getFlowTurnStatus(tokenA);
    const budgetB = getFlowTurnStatus(tokenB);

    assert.ok(budgetA && budgetB);
    assert.notEqual(budgetA.turnDownloadsDir, budgetB.turnDownloadsDir);
    assert.equal(path.dirname(budgetA.turnDownloadsDir), budgetA.sharedDownloadsDir);
    assert.equal(path.dirname(budgetB.turnDownloadsDir), budgetB.sharedDownloadsDir);

    budgetA.ownedTargetIds.add("TARGET_A_1");
    budgetB.ownedTargetIds.add("TARGET_B_1");

    const otherForA = getOtherTurnOwnedTargetIds(tokenA);
    assert.equal(otherForA.has("TARGET_B_1"), true);
    assert.equal(otherForA.has("TARGET_A_1"), false);

    const visibleToA = filterCdpTargetsForTurn(
      [
        { id: "HOME_TAB", type: "page", url: "https://flow.google.com/" },
        { id: "TARGET_A_1", type: "page", url: "https://flow.google.com/project/a" },
        { id: "TARGET_B_1", type: "page", url: "https://flow.google.com/project/b" },
      ],
      otherForA
    );
    assert.deepEqual(
      visibleToA.map((t) => t.id),
      ["HOME_TAB", "TARGET_A_1"]
    );

    const blockedAttach = inspectCdpClientCommand(
      { method: "Target.attachToTarget", params: { targetId: "TARGET_B_1" } },
      { budget: budgetA, allowedUploadDir: budgetA.stagingInDir, otherOwnedTargetIds: otherForA }
    );
    assert.equal(blockedAttach.allowed, false);
    assert.equal(blockedAttach.code, -32005);

    const allowedAttach = inspectCdpClientCommand(
      { method: "Target.attachToTarget", params: { targetId: "TARGET_A_1" } },
      { budget: budgetA, allowedUploadDir: budgetA.stagingInDir, otherOwnedTargetIds: otherForA }
    );
    assert.equal(allowedAttach.allowed, true);
  } finally {
    clearFlowTurnBudget(tokenA);
    clearFlowTurnBudget(tokenB);
  }
});
