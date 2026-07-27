import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { convertOnvifMetadata } from "../src/adapters/onvif.js";
import { convertOpenLabel } from "../src/adapters/openlabel.js";
import {
  compareAdapters,
  compareAvelSemantics,
} from "../src/comparison.js";

const onvif = readFileSync(
  new URL("../../examples/onvif-metadata.xml", import.meta.url),
  "utf8",
);
const openlabel = readFileSync(
  new URL("../../examples/openlabel-camera.json", import.meta.url),
  "utf8",
);

function onvifConversion() {
  return convertOnvifMetadata(onvif, {
    streamId: "cam:equivalent",
    width: 640,
    height: 480,
  });
}

function openLabelConversion(source = openlabel) {
  return convertOpenLabel(source, {
    streamId: "cam:equivalent",
  });
}

test("equivalent ONVIF and OpenLABEL scenes produce the same agent view", () => {
  const comparison = compareAdapters(
    {
      format: "onvif",
      source: onvif,
      convert: onvifConversion,
    },
    {
      format: "openlabel",
      source: openlabel,
      convert: openLabelConversion,
    },
    {
      iterations: 2,
      warmupIterations: 0,
    },
  );

  assert.equal(comparison.semantics.equivalent, true);
  assert.deepEqual(comparison.semantics.differences, []);
  assert.deepEqual(
    comparison.semantics.left,
    comparison.semantics.right,
  );
  assert.equal(comparison.performance.left.diagnostics.schema_errors, 0);
  assert.equal(comparison.performance.right.diagnostics.schema_errors, 0);
});

test("semantic comparison detects changed geometry", () => {
  const changed = JSON.parse(openlabel) as {
    openlabel: {
      frames: Record<
        string,
        {
          objects: Record<
            string,
            {
              object_data: {
                bbox: Array<{ val: number[] }>;
              };
            }
          >;
        }
      >;
    };
  };
  const bbox =
    changed.openlabel.frames["1"]?.objects["22"]?.object_data.bbox[0];
  assert.ok(bbox);
  bbox.val[0] = 100;

  const comparison = compareAvelSemantics(
    onvifConversion().records,
    openLabelConversion(JSON.stringify(changed)).records,
  );
  assert.equal(comparison.equivalent, false);
  assert.match(comparison.differences.join("\n"), /entity states differ/u);
});
