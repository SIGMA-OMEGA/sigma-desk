export const MIN_RIGHT_PANEL_WIDTH = 260;
export const MIN_CHAT_PANE_WIDTH = 340;
export const FULL_VIEW_DETENT_PX = 168;
export const FULL_VIEW_DETENT_MIN_PX = 110;
export const FULL_VIEW_DETENT_MAX_PX = 180;
export const FULL_VIEW_DETENT_HINT_PX = 16;
export const FULL_VIEW_DETENT_HOLD_MS = 160;
export const FULL_VIEW_EXIT_HYSTERESIS_PX = 36;
export const FULL_VIEW_EDGE_EXIT_PX = 72;
export const MAX_SAVED_RIGHT_PANEL_WIDTH = 1600;

export interface RightPanelResizeStepInput {
  startWidth: number;
  deltaX: number;
  containerWidth: number;
  allowFullView: boolean;
  startedExpanded: boolean;
  wasExpanded: boolean;
  detentHoldElapsedMs?: number;
}

export interface RightPanelResizeStepResult {
  width: number;
  expanded: boolean;
  atDetent: boolean;
  showDetentHint: boolean;
  detentDirection: 'expand' | 'restore' | null;
  detentProgress: number;
  maxSplitWidth: number;
  expandDetentPx: number;
}

export function computeMaxSplitWidth(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 620;
  if (containerWidth - MIN_RIGHT_PANEL_WIDTH < 200) {
    return Math.max(220, Math.round(containerWidth * 0.6));
  }
  return Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(containerWidth - MIN_CHAT_PANE_WIDTH));
}

export function computeExpandDetentPx(containerWidth: number, maxSplitWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return FULL_VIEW_DETENT_PX;
  const remaining = Math.max(0, containerWidth - maxSplitWidth);
  return Math.max(
    FULL_VIEW_DETENT_MIN_PX,
    Math.min(FULL_VIEW_DETENT_MAX_PX, Math.round(remaining * 0.52))
  );
}

export function stepRightPanelResize(input: RightPanelResizeStepInput): RightPanelResizeStepResult {
  const maxSplitWidth = computeMaxSplitWidth(input.containerWidth);
  const expandDetentPx = computeExpandDetentPx(input.containerWidth, maxSplitWidth);
  const holdElapsedMs = input.detentHoldElapsedMs ?? FULL_VIEW_DETENT_HOLD_MS;

  if (input.startedExpanded) {
    if (input.deltaX <= 0) {
      return {
        width: maxSplitWidth,
        expanded: true,
        atDetent: false,
        showDetentHint: false,
        detentDirection: null,
        detentProgress: 0,
        maxSplitWidth,
        expandDetentPx,
      };
    }
    if (input.deltaX < FULL_VIEW_EDGE_EXIT_PX) {
      const showHint = input.deltaX >= FULL_VIEW_DETENT_HINT_PX;
      return {
        width: maxSplitWidth,
        expanded: true,
        atDetent: showHint,
        showDetentHint: showHint,
        detentDirection: showHint ? 'restore' : null,
        detentProgress: Math.min(1, input.deltaX / FULL_VIEW_EDGE_EXIT_PX),
        maxSplitWidth,
        expandDetentPx,
      };
    }
    const targetBase =
      Number.isFinite(input.containerWidth) && input.containerWidth > 0
        ? input.containerWidth
        : maxSplitWidth + MIN_CHAT_PANE_WIDTH;
    const width = Math.max(
      MIN_RIGHT_PANEL_WIDTH,
      Math.min(maxSplitWidth, Math.round(targetBase - input.deltaX))
    );
    return {
      width,
      expanded: false,
      atDetent: false,
      showDetentHint: false,
      detentDirection: null,
      detentProgress: 0,
      maxSplitWidth,
      expandDetentPx,
    };
  }

  const rawWidth = input.startWidth - input.deltaX;
  if (!input.allowFullView) {
    return {
      width: Math.max(MIN_RIGHT_PANEL_WIDTH, Math.min(maxSplitWidth, Math.round(rawWidth))),
      expanded: false,
      atDetent: false,
      showDetentHint: false,
      detentDirection: null,
      detentProgress: 0,
      maxSplitWidth,
      expandDetentPx,
    };
  }

  if (input.wasExpanded) {
    if (rawWidth >= maxSplitWidth + expandDetentPx - FULL_VIEW_EXIT_HYSTERESIS_PX) {
      return {
        width: maxSplitWidth,
        expanded: true,
        atDetent: false,
        showDetentHint: false,
        detentDirection: null,
        detentProgress: 1,
        maxSplitWidth,
        expandDetentPx,
      };
    }
    if (rawWidth > maxSplitWidth) {
      const over = rawWidth - maxSplitWidth;
      const showHint = over >= FULL_VIEW_DETENT_HINT_PX;
      return {
        width: maxSplitWidth,
        expanded: false,
        atDetent: true,
        showDetentHint: showHint,
        detentDirection: showHint ? 'expand' : null,
        detentProgress: Math.min(1, over / expandDetentPx),
        maxSplitWidth,
        expandDetentPx,
      };
    }
    return {
      width: Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(rawWidth)),
      expanded: false,
      atDetent: false,
      showDetentHint: false,
      detentDirection: null,
      detentProgress: 0,
      maxSplitWidth,
      expandDetentPx,
    };
  }

  if (rawWidth <= maxSplitWidth) {
    return {
      width: Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(rawWidth)),
      expanded: false,
      atDetent: false,
      showDetentHint: false,
      detentDirection: null,
      detentProgress: 0,
      maxSplitWidth,
      expandDetentPx,
    };
  }

  const over = rawWidth - maxSplitWidth;
  if (over < expandDetentPx || holdElapsedMs < FULL_VIEW_DETENT_HOLD_MS) {
    const showHint = over >= FULL_VIEW_DETENT_HINT_PX;
    return {
      width: maxSplitWidth,
      expanded: false,
      atDetent: true,
      showDetentHint: showHint,
      detentDirection: showHint ? 'expand' : null,
      detentProgress: Math.min(1, over / expandDetentPx),
      maxSplitWidth,
      expandDetentPx,
    };
  }

  return {
    width: maxSplitWidth,
    expanded: true,
    atDetent: false,
    showDetentHint: false,
    detentDirection: null,
    detentProgress: 1,
    maxSplitWidth,
    expandDetentPx,
  };
}
