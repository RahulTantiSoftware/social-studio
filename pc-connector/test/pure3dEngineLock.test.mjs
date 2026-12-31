import test from "node:test";
import assert from "node:assert/strict";
import { isPure3dMotionTurn } from "../src/agyRunner.js";

test("isPure3dMotionTurn catches Pure-3D template and 3D vehicle/railway/aviation/Blender requests", () => {
  assert.equal(
    isPure3dMotionTurn('[STUDIO_TEMPLATE_CONTRACT id="motion-pure-3d-explainer" studio="MOTION"]'),
    true
  );
  assert.equal(
    isPure3dMotionTurn("Make a 6,000 HP 3D train to bullet/maglev future showcase 9:16 short"),
    true
  );
  assert.equal(
    isPure3dMotionTurn("Create a 3D airplane takeoff video at Delhi Airport using Blender 4.5"),
    true
  );
  assert.equal(
    isPure3dMotionTurn("Build a Pure-3D GIS route map of Vivek Express across 9 states"),
    true
  );
  assert.equal(
    isPure3dMotionTurn("Use studio-3d-engine V9 and STUDIO_3D on Colab L4 GPU"),
    true
  );
});

test("isPure3dMotionTurn stays false for 2D editorial, cartoon, and Nano Banana requests", () => {
  assert.equal(
    isPure3dMotionTurn('[STUDIO_TEMPLATE_CONTRACT id="motion-viral-short" studio="MOTION"] Explain SSC CGL cutoff'),
    false
  );
  assert.equal(
    isPure3dMotionTurn("Make a strict 2D cartoon math short on trigonometry tricks"),
    false
  );
  assert.equal(
    isPure3dMotionTurn("Use Nano Banana 3 stills for a luminous editorial 2D explainer about trains"),
    false
  );
  assert.equal(isPure3dMotionTurn("Explain Class 10 Pythagoras theorem with diagrams"), false);
});
