import test from "node:test";
import assert from "node:assert/strict";
import { makePhoto, lookAt, worldToPixel, pixelRay, pixelToGround, heightFromPixel, footprint, project } from "./camera.ts";
import { locate, groupFlights, rank, dirName, NADIR } from "./obliques.ts";
import { zAt } from "./dtm.ts";

const hill = (x: number, y: number) => 5 + 4 * Math.sin(x / 50);

test("round trip and compass", () => {
  const p = makePhoto("s", 0, -300, 250, 0, 40);
  const px = worldToPixel(p, 0, 0, 0)!;
  assert.ok(Math.abs(px.col - 320) < 1e-6);
  const { o, d } = pixelRay(p, px.col, px.row), t = -o[2] / d[2];
  assert.ok(Math.hypot(o[0] + d[0] * t, o[1] + d[1] * t) < 1e-6);
  assert.equal(worldToPixel(makePhoto("b", 0, 300, 250, 0, 40), 0, 0, 0), null);
});

test("pixelToGround over terrain, height, footprint", () => {
  const p = lookAt("c", { x: 0, y: -400, z: 300 }, { x: 10, y: 0, z: hill(10, 0) }, "2024-01-01");
  const g = pixelToGround(p, 400, 300, hill)!;
  const back = project(p, g.x, g.y, g.z)!;
  assert.ok(Math.hypot(back.col - 400, back.row - 300) < 1e-3, "ground hit reprojects to the same pixel");
  assert.ok(Math.abs(g.z - hill(g.x, g.y)) < 1e-3);
  const top = project(p, g.x, g.y, g.z + 30)!;
  assert.ok(Math.abs(heightFromPixel(p, top.col, top.row, g.x, g.y, g.z)! - (g.z + 30)) < 1e-3, "height recovered");
  assert.equal(footprint(p, hill).length, 4);
});

test("locate classifies direction, flights, ranking", () => {
  const mk = (id: string, x: number, y: number, date: string) => lookAt(id, { x, y, z: 300 }, { x: 0, y: 0, z: 0 }, date);
  const ph = [mk("n1", 0, 400, "2024-05-01"), mk("n2", 0, 400, "2024-05-03"), mk("n3", 0, 400, "2025-01-01"), mk("e", 400, 0, "2024-05-01"),
    makePhoto("nad", 0, 0, 800, 0, 90, "2024-05-01")];
  const c = locate(ph, 0, 0, 0, { flyingAzimuth: 0, nadirAngle: 10 });
  assert.equal(c.length, 5);
  groupFlights(c, 7);
  const by = rank(c, "date");
  assert.equal(by[0][0].photo.id, "n3", "newest flight first");
  assert.equal(by[0][1].flight, by[0][2].flight, "May 1 and May 3 are one flight");
  assert.equal(by[1][0].photo.id, "e");
  assert.equal(by[NADIR][0].photo.id, "nad");
  assert.equal(dirName(1, 0), "East"); assert.equal(dirName(1, 30), "120°");
});

test("dtm bilinear", () => {
  const d = { x0: 0, y0: 0, cell: 10, cols: 2, rows: 2, data: [0, 10, 0, 10] };
  assert.equal(zAt(d, 5, 5), 5); assert.equal(zAt(d, 50, 5, 7), 7);
});

import { valueOf, lines } from "./tools.ts";
test("measure values", () => {
  const sq = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }, { x: 0, y: 10, z: 0 }];
  assert.equal(valueOf("area", sq)!.value, 100);
  assert.equal(valueOf("perim", sq)!.value, 40);
  assert.equal(valueOf("dist", [sq[0], { x: 3, y: 4, z: 12 }])!.value, 5);
  assert.equal(valueOf("height", [sq[0], { ...sq[0], z: 30 }])!.value, 30);
  assert.equal(lines("circle", [sq[0], sq[1]])[0].length, 73);
});
