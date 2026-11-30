import {describe, expect, it} from 'vitest';
import {attachmentPoint, followAnchors, nearestAnchor, resolveAnchor} from '../anchors.ts';
import {applyAdvice, readAdvice} from '../case-handoff.ts';
import {newShape, rectCorners, translateShape} from '../geometry.ts';
import {demoProject, normalizeProject, newMark} from '../project.ts';
import {projectDocument, readProjectFile} from '../project-file.ts';
import {cantileverProject, reviewCase, solveCantilever} from '../structural-case.ts';
import {pasteClipboard} from '../clipboard.ts';

describe('physical features survive geometric editing and project handoff', () => {
  it('tracks a point on a rotated rectangle; deleting it leaves rebindable evidence', () => {
    const rect = newShape('rect', {a: [0, 0], b: [100, 50], rotation: 90, layerId: 'L'});
    const corners = rectCorners(rect);
    const mid: [number, number] = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
    const anchor = nearestAnchor([rect], mid, 1)!;
    expect(anchor.t).toBeCloseTo(0.5);
    const mark = newMark('arrow', {anchor, a: [23, 3], b: mid, kind: 'force'});
    const moved = translateShape(rect, 10, 20);
    const p = followAnchors({...demoProject(), shapes: [moved], marks: [mark]});
    expect(attachmentPoint(p.marks[0])).toEqual([mid[0] + 10, mid[1] + 20]);
    const orphan = {...p, shapes: []};
    expect(resolveAnchor(anchor, undefined)).toBeNull();
    expect(reviewCase(orphan).issues.some(i => i.message.includes('失效'))).toBe(true);
  });

  it('remaps a copied feature and requires confirmation of copied loads', () => {
    const p = cantileverProject(),
      a = p.marks[1];
    const pasted = pasteClipboard({shapes: p.shapes, marks: [a]}, {dx: 4, dy: 5, targetLayerId: 'L'});
    expect(pasted.marks[0].anchor?.shapeId).toBe(pasted.shapes[0].id);
    expect(pasted.marks[0].confirmed).toBe(false);
    expect(
      pasteClipboard({shapes: [], marks: [a]}, {dx: 0, dy: 0, targetLayerId: 'L'}).marks[0].anchor
    ).toBeUndefined();
  });

  it('round-trips the whole case and rejects unsupported versions and duplicate IDs', () => {
    const p = normalizeProject(cantileverProject()),
      file = projectDocument(p);
    expect(readProjectFile(JSON.parse(JSON.stringify(file)))).toEqual(p);
    expect(() => readProjectFile({...file, version: 1})).toThrow();
    expect(() => readProjectFile({...file, marks: [p.marks[0], p.marks[0]]})).toThrow();
  });
});

describe('LC1 cantilever', () => {
  it('resolves reactions and displacement in physical XY, independent of drawing size', () => {
    const p = cantileverProject();
    const {input, issues} = reviewCase(p);
    expect(issues).toEqual([]);
    expect(solveCantilever(input!)).toMatchObject({reactionY_N: 100, momentZ_Nm: 100, length_mm: 1000});
    expect(solveCantilever(input!).tipUy_mm).toBeCloseTo(-1.5625, 12);
    p.marks[1] = {...p.marks[1], value: 0.1, unit: 'kN', axis: '+Y'};
    expect(solveCantilever(reviewCase(p).input!).tipUy_mm).toBeCloseTo(1.5625, 12);
  });
  it('integrates a uniform load and respects a reversed fixed end', () => {
    const p = cantileverProject();
    p.marks[0].anchor!.t = 1;
    p.marks[1] = {...p.marks[1], role: 'line', value: 100, unit: 'N/m'};
    const r = solveCantilever(reviewCase(p).input!);
    expect(r.reactionY_N).toBe(100);
    expect(r.momentZ_Nm).toBe(-50);
    expect(r.tipUy_mm).toBeCloseTo(-0.5859375, 10);
  });
  it('keeps bracket evidence and refuses missing or unsupported physics', () => {
    expect(reviewCase(demoProject()).input).toBeNull();
    const p = cantileverProject();
    p.marks[1].confirmed = false;
    expect(reviewCase(p).input).toBeNull();
    p.marks[1].confirmed = true;
    p.marks[1].unit = 'Pa';
    expect(reviewCase(p).input).toBeNull();
    p.marks[1].unit = 'N';
    p.marks[1].axis = '-Z';
    expect(reviewCase(p).input).toBeNull();
  });
  it('validates a revision-bound suggestion and clears previous confirmation', () => {
    const p = normalizeProject(cantileverProject()),
      mark = p.marks[1];
    const data = {
      format: 'sim-sketch/advice',
      version: 1,
      revisionId: p.revisionId,
      changes: [{markId: mark.id, reason: '图中标注', set: {value: 50}}]
    };
    const advice = readAdvice(data, p);
    expect(mark.value).toBe(100);
    const next = applyAdvice(p, advice);
    expect(next.marks[1]).toMatchObject({value: 50, confirmed: false, source: 'ai'});
    expect(reviewCase(next).input).toBeNull();
    expect(() => applyAdvice({...p, revisionId: 'changed'}, advice)).toThrow();
    expect(() => readAdvice({...data, changes: [{...data.changes[0], set: {confirmed: true}}]}, p)).toThrow();
  });
});

import {planarLoad} from '../planar-load.ts';
it('flat-face pressure scales with area, group total and per-face force remain distinct', () => {
  const a = newShape('rect', {a: [0, 0], b: [10, 20], layerId: 'L'});
  const b = newShape('rect', {a: [30, 0], b: [50, 20], layerId: 'L'});
  const p = {...demoProject(), analysis: {mmPerUnit: 1}, shapes: [a, b]};
  const m = newMark('arrow', {
    a: [0, 5],
    b: [0, 0],
    role: 'pressure',
    value: 1,
    unit: 'MPa',
    anchor: {shapeType: 'rect', shapeId: a.id, edge: 0, t: 0},
    planarFaces: []
  });
  expect(planarLoad(p, m)).toMatchObject({totalN: 200, axis: '-Z'});
  expect(planarLoad({...p, shapes: [{...a, b: [20, 20]}]}, m)).toMatchObject({totalN: 400});
  const total = {
    ...m,
    role: 'surfaceTotal' as const,
    value: 600,
    unit: 'N',
    axis: '-Z' as const,
    planarFaces: [b.id]
  };
  expect(planarLoad(p, total)).toMatchObject({totalN: 600, faces: [{forceN: 200}, {forceN: 400}]});
  expect(planarLoad(p, {...total, role: 'surfaceEach'})).toMatchObject({totalN: 1200});
  expect(typeof planarLoad({...p, shapes: [a]}, total)).toBe('string');
});
