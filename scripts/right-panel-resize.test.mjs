import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/right-panel-resize.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});

const mod = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const {
  computeMaxSplitWidth,
  computeExpandDetentPx,
  stepRightPanelResize,
  MIN_RIGHT_PANEL_WIDTH,
  MIN_CHAT_PANE_WIDTH,
  FULL_VIEW_DETENT_HOLD_MS,
  FULL_VIEW_EXIT_HYSTERESIS_PX,
  FULL_VIEW_EDGE_EXIT_PX,
} = mod;

test('computeMaxSplitWidth and computeExpandDetentPx adapt to container widths', () => {
  assert.equal(computeMaxSplitWidth(0), 620);
  assert.equal(computeMaxSplitWidth(-100), 620);
  assert.equal(computeMaxSplitWidth(1400), 1400 - MIN_CHAT_PANE_WIDTH);
  assert.equal(computeMaxSplitWidth(900), 900 - MIN_CHAT_PANE_WIDTH);
  assert.equal(computeMaxSplitWidth(420), Math.round(420 * 0.6));

  const detentDesktop = computeExpandDetentPx(1000, 660);
  assert.ok(detentDesktop >= 160 && detentDesktop <= 180);
  const detentNarrow = computeExpandDetentPx(420, 252);
  assert.equal(detentNarrow, 110);
});

test('stepRightPanelResize requires deliberate distance and hold time before snapping to full view', () => {
  const containerWidth = 1000;
  const maxSplit = computeMaxSplitWidth(containerWidth); // 660
  const expandDetent = computeExpandDetentPx(containerWidth, maxSplit); // 177
  const startWidth = 340;

  // Normal resize below maxSplit
  const normal = stepRightPanelResize({
    startWidth,
    deltaX: -200,
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
  });
  assert.equal(normal.width, 540);
  assert.equal(normal.expanded, false);
  assert.equal(normal.atDetent, false);

  // Lower bound respected
  const clampedMin = stepRightPanelResize({
    startWidth,
    deltaX: 300,
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
  });
  assert.equal(clampedMin.width, MIN_RIGHT_PANEL_WIDTH);

  // Small overshoot (< 16px) holds at maxSplit without flashing hint pill
  const slightBump = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth + 10),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
    detentHoldElapsedMs: 300,
  });
  assert.equal(slightBump.width, maxSplit);
  assert.equal(slightBump.expanded, false);
  assert.equal(slightBump.showDetentHint, false);
  assert.equal(slightBump.detentDirection, null);

  // Mid detent overshoot (100px, previously snapped at 72px!) now stays firmly held in detent
  const midDetent = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth + 100),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
    detentHoldElapsedMs: 300,
  });
  assert.equal(midDetent.width, maxSplit);
  assert.equal(midDetent.expanded, false);
  assert.equal(midDetent.atDetent, true);
  assert.equal(midDetent.showDetentHint, true);
  assert.equal(midDetent.detentDirection, 'expand');

  // Fast flick past expandDetent within < FULL_VIEW_DETENT_HOLD_MS still holds (no accidental snap!)
  const fastFlick = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth + expandDetent + 30),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
    detentHoldElapsedMs: FULL_VIEW_DETENT_HOLD_MS - 40,
  });
  assert.equal(fastFlick.expanded, false);
  assert.equal(fastFlick.width, maxSplit);
  assert.equal(fastFlick.detentDirection, 'expand');

  // Deliberate pull past expandDetent after hold time -> snaps into full view
  const snapped = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth + expandDetent),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: false,
    detentHoldElapsedMs: FULL_VIEW_DETENT_HOLD_MS,
  });
  assert.equal(snapped.expanded, true);
  assert.equal(snapped.atDetent, false);

  // Small pull back inside hysteresis band stays expanded
  const slightBack = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth + expandDetent - (FULL_VIEW_EXIT_HYSTERESIS_PX - 6)),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: true,
  });
  assert.equal(slightBack.expanded, true);

  // Further pull back exits full view back to split
  const backToSplit = stepRightPanelResize({
    startWidth,
    deltaX: -(maxSplit - startWidth - 40),
    containerWidth,
    allowFullView: true,
    startedExpanded: false,
    wasExpanded: true,
  });
  assert.equal(backToSplit.expanded, false);
  assert.equal(backToSplit.width, maxSplit - 40);
});

test('stepRightPanelResize prevents full-view snap when allowFullView is false and exits from left edge', () => {
  const containerWidth = 1000;
  const maxSplit = computeMaxSplitWidth(containerWidth);

  const locked = stepRightPanelResize({
    startWidth: 340,
    deltaX: -600,
    containerWidth,
    allowFullView: false,
    startedExpanded: false,
    wasExpanded: false,
  });
  assert.equal(locked.width, maxSplit);
  assert.equal(locked.expanded, false);

  const edgeHold = stepRightPanelResize({
    startWidth: 340,
    deltaX: 32,
    containerWidth,
    allowFullView: true,
    startedExpanded: true,
    wasExpanded: true,
  });
  assert.equal(edgeHold.expanded, true);
  assert.equal(edgeHold.atDetent, true);
  assert.equal(edgeHold.detentDirection, 'restore');

  const edgeRestore = stepRightPanelResize({
    startWidth: 340,
    deltaX: 400,
    containerWidth,
    allowFullView: true,
    startedExpanded: true,
    wasExpanded: true,
  });
  assert.equal(edgeRestore.expanded, false);
  assert.equal(edgeRestore.width, containerWidth - 400);
  assert.ok(FULL_VIEW_EDGE_EXIT_PX < 400);
});
