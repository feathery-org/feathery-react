import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { isNum, objectFromEntries } from '../../../utils/primitives';
import { ACTION_NEXT } from '../../../utils/elementActions';
import { isStepperStepReachable, toPercent } from '../../../utils/stepper';
import { replaceTextVariables } from '../../components/TextNodes';
import {
  getCompletedStepKeys,
  getFieldValues,
  loadCompletedSteps
} from '../../../utils/init';
import { featheryDoc } from '../../../utils/browser';
import useMobileViewport from '../../../hooks/useMobileViewport';
import SmoothBar from './components/SmoothBar';
import SegmentBar from './components/SegmentBar';
import StepperBar, { StepperStyle } from './components/StepperBar';
import ChecklistBar, { ChecklistStyle } from './components/ChecklistBar';
import {
  ChecklistEntry,
  getChecklistKeys,
  getChecklistStatus,
  getChecklistTarget
} from '../../../utils/checklist';

const DEFAULT_PROGRESS_TEXT = '{percent}% completed';

/**
 * The bar's percentage from its bound field, per row inside a repeat. A bound
 * field that's empty or not a number reads as 0.
 */
export function getFieldProgress(element: any): number | undefined {
  const key = element.properties?.progress_field_key;
  if (!key) return undefined;
  let val: unknown = getFieldValues()[key];
  if (Array.isArray(val)) val = val[element.repeat ?? 0];
  return toPercent(val) ?? 0;
}

/**
 * The percentage text, from the builder's template if one is set, else the
 * form's translation of the default
 */
export function getProgressText(element: any, percent: number): string {
  const template =
    element.properties?.progress_text ||
    element.properties?.translate?.progress_text ||
    DEFAULT_PROGRESS_TEXT;
  return replaceTextVariables(
    template.replace(/\{percent\}/g, String(percent)),
    element.repeat
  );
}

/**
 * The element's styles for the current viewport: on mobile, each mobile
 * override that's set wins over the desktop value, as the media queries do
 */
export function getViewportStyles(element: any, isMobile: boolean) {
  const styles = element.styles ?? {};
  if (!isMobile || !element.mobile_styles) return styles;
  const overrides = objectFromEntries(
    Object.entries(element.mobile_styles).filter(
      ([, value]) => value !== undefined && value !== null && value !== ''
    )
  );
  return { ...styles, ...overrides };
}

// Builder style keys read into a component's style overrides; unset ones are
// left undefined so the component's defaults apply
function pickStyles<T>(
  styles: any = {},
  keys: Partial<Record<keyof T, string>>
): T {
  const picked: Record<string, unknown> = {};
  Object.entries(keys).forEach(([prop, key]) => {
    picked[prop] = styles[key as string] || undefined;
  });
  return picked as T;
}

function getChecklistStyle(styles: any = {}): ChecklistStyle {
  return {
    ...pickStyles<ChecklistStyle>(styles, {
      completeColor: 'checklist_complete_color',
      partialColor: 'checklist_partial_color',
      emptyColor: 'checklist_empty_color'
    }),
    // 0 is a valid gap
    gap: isNum(styles.checklist_gap) ? Number(styles.checklist_gap) : undefined
  };
}

// DOM ids a field's first focusable control can have, most specific first.
// Fields with options put a hidden error input at the bare key, so their first
// option wins; most other fields render their input at the key.
const fieldTargetIds = (key: string) => [
  `${key}-0`, // button group, radio and checkbox group options, PIN input
  `${key}-0-0`, // matrix: first question's first option
  `${key}-1`, // rating: first star
  `${key}-swatch`, // color picker
  `${key}-add`, // file upload
  key
];

/** Scroll to and focus the first tracked field that's on the page */
function scrollToChecklistEntry(entry: ChecklistEntry) {
  const doc = featheryDoc();
  if (!doc.getElementById) return;
  for (const key of getChecklistKeys(entry)) {
    let target: HTMLElement | null = null;
    for (const id of fieldTargetIds(key)) {
      target = doc.getElementById(id);
      if (target) break;
    }
    if (!target) continue;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.focus?.({ preventScroll: true });
    return;
  }
}

function getStepperStyle(styles: any = {}): StepperStyle {
  return pickStyles<StepperStyle>(styles, {
    circleSize: 'stepper_circle_size',
    inactiveColor: 'stepper_inactive_color',
    inactiveTextColor: 'stepper_inactive_text_color',
    activeLabelColor: 'stepper_active_label_color',
    activeLabelWeight: 'stepper_active_label_weight'
  });
}

// How long a step click can take before the clicked step shows a spinner, so
// navigation that resolves right away doesn't flash one
const PENDING_SPINNER_DELAY_MS = 200;

function applyProgressBarStyles(responsiveStyles: any) {
  responsiveStyles.addTargets('barContainer', 'bar', 'barWrapper');

  responsiveStyles.applyFontStyles('barContainer');
  responsiveStyles.apply('barContainer', 'vertical_align', (a: any) => ({
    justifyContent: a
  }));
  responsiveStyles.apply('barContainer', 'horizontal_align', (a: any) => ({
    alignItems: a
  }));
  responsiveStyles.applyCorners('barWrapper');

  responsiveStyles.apply('bar', 'bar_color', (a: any) => ({
    backgroundColor: `#${a}`
  }));

  return responsiveStyles;
}

function ProgressBarElement({
  element,
  responsiveStyles,
  progress,
  curDepth = 1,
  maxDepth = 1,
  stepKey,
  runElementActions,
  client,
  elementProps = {},
  editMode,
  activeStep,
  visiblePositions,
  // The form's steps by key, to resolve fields and targets on other steps
  steps,
  // The form instance, to evaluate show/hide rules on other steps
  internalId,
  children
}: any) {
  const styles = useMemo(
    () => applyProgressBarStyles(responsiveStyles),
    [responsiveStyles]
  );

  // Stepper and checklist styles, the bar direction and the text placement are
  // resolved in JS rather than media queries, so read the mobile overrides
  // while under the form's breakpoint. The editor merges mobile styles itself
  // when previewing mobile, so a narrow editor window mustn't apply them.
  const isMobileViewport = useMobileViewport(
    responsiveStyles.getMobileBreakpoint()
  );
  const viewportStyles = getViewportStyles(
    element,
    !editMode && isMobileViewport
  );

  const [, rerender] = useReducer((x) => x + 1, 0);
  // Step whose click is still running (e.g. a slow action logic rule)
  const [pendingStepKey, setPendingStepKey] = useState<string>();
  const isStepper = !!element.properties?.stepper;
  const isChecklist = !!element.properties?.checklist;
  // Steppers and checklists both gate step jumps on prior completion: fetch it
  // once per form (deduped in loadCompletedSteps), then re-render to show it
  useEffect(() => {
    if (isStepper || isChecklist)
      loadCompletedSteps(client).then(() => rerender());
  }, [isStepper, isChecklist]);
  // Navigation to all steps makes any step reachable, otherwise only
  // already-completed steps are
  const allowAllNavigation = !!element.properties?.navigate_to_all_steps;

  const vertical = viewportStyles.bar_direction === 'vertical';
  // Without the step map every target is assumed to exist, as before
  const stepExists = (key?: string) => !!key && (!steps || !!steps[key]);

  const containerProps = {
    css: {
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      width: '100%',
      ...(vertical && { height: '100%' }),
      ...styles.getTarget('barContainer')
    },
    // Fixed name: there is no content to derive one from
    name: 'progress_bar',
    ...elementProps
  };

  if (isChecklist) {
    const entries: ChecklistEntry[] =
      element.properties?.checklist_entries ?? [];
    // Statuses are read on every render so they follow field changes
    const statuses = entries.map((entry) =>
      editMode
        ? 'empty'
        : getChecklistStatus(
            entry,
            activeStep,
            visiblePositions,
            steps,
            internalId
          )
    );
    const targets = entries.map((entry) =>
      editMode
        ? null
        : getChecklistTarget(
            entry,
            activeStep,
            visiblePositions,
            steps,
            internalId
          )
    );
    // Scrolling on the open step is always allowed; jumping to another step
    // follows the stepper's rule
    const completedStepKeys = getCompletedStepKeys();
    const reachable = targets.map(
      (target) =>
        target?.type === 'scroll' ||
        (target?.type === 'step' &&
          stepExists(target.stepKey) &&
          isStepperStepReachable(
            false,
            allowAllNavigation,
            completedStepKeys.has(target.stepKey)
          ))
    );
    const onEntryClick = (entry: ChecklistEntry, index: number) => {
      const target = targets[index];
      if (!reachable[index]) return;
      if (target?.type === 'scroll') scrollToChecklistEntry(entry);
      else if (target?.type === 'step')
        runElementActions({
          element,
          elementType: 'progress_bar',
          actions: [{ type: ACTION_NEXT, next_step_key: target.stepKey }],
          triggerPayload: { entryIndex: index, text: entry.label }
        });
    };
    return (
      <div {...containerProps}>
        {children}
        <ChecklistBar
          entries={entries}
          statuses={statuses}
          details={entries.map((entry, index) => {
            const template =
              statuses[index] === 'empty' && entry.empty_detail
                ? entry.empty_detail
                : entry.detail;
            return template
              ? replaceTextVariables(template, element.repeat)
              : '';
          })}
          checklistStyle={getChecklistStyle(viewportStyles)}
          clickable={reachable}
          onEntryClick={editMode ? undefined : onEntryClick}
        />
      </div>
    );
  }

  if (isStepper) {
    // Clicking a step navigates to it via a NEXT action without submitting
    // Display only; doesn't change the stored completion set.
    const resetCompletionOnBack =
      !!element.properties?.reset_completion_on_back;
    const stepConfigs = element.properties?.entries ?? [];
    const onStepClick = async (config: any) => {
      if (!stepExists(config.step_key)) return;
      const timer = setTimeout(
        () => setPendingStepKey(config.step_key),
        PENDING_SPINNER_DELAY_MS
      );
      try {
        await runElementActions({
          element,
          elementType: 'progress_bar',
          actions: [{ type: ACTION_NEXT, next_step_key: config.step_key }],
          triggerPayload: {
            entryIndex: stepConfigs.indexOf(config),
            text: config.label
          }
        });
      } finally {
        clearTimeout(timer);
        setPendingStepKey(undefined);
      }
    };
    return (
      <div {...containerProps}>
        {children}
        <StepperBar
          styles={styles}
          stepConfigs={stepConfigs}
          stepKey={stepKey}
          textPlacement={viewportStyles.percent_text_layout}
          onStepClick={onStepClick}
          pendingStepKey={pendingStepKey}
          allowAllNavigation={allowAllNavigation}
          resetCompletionOnBack={resetCompletionOnBack}
          vertical={vertical}
          style={vertical ? { flex: 1 } : undefined}
          stepperStyle={getStepperStyle(viewportStyles)}
        />
      </div>
    );
  }

  let userProgress, userSegments;
  if (![null, undefined].includes(progress)) {
    if (typeof progress === 'number') {
      userProgress = progress;
    } else {
      userProgress = progress.progress;
      userSegments = progress.segments ?? element.properties.num_segments;
    }
  }
  // A bound field wins over feathery.setProgress and the fixed value
  userProgress =
    getFieldProgress(element) ?? userProgress ?? element.properties?.progress;
  const percent = isNum(userProgress)
    ? userProgress
    : Math.round((100 * (curDepth + 1)) / ((maxDepth || 1) + 1));

  const textPlacement = viewportStyles.percent_text_layout;
  const showText = textPlacement && textPlacement !== 'none';

  const progressText = getProgressText(element, percent);
  const title = replaceTextVariables(
    element.properties?.progress_title ?? '',
    element.repeat
  );
  const BarComponent = userSegments ? SegmentBar : SmoothBar;
  const progressBarElements: React.ReactNode[] = [
    <BarComponent
      key='progress'
      styles={styles}
      percent={percent}
      numSegments={userSegments}
      vertical={vertical}
    />
  ];
  const completionPercentage = vertical ? (
    <div
      key='completionPercentage'
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '0 8px',
        whiteSpace: 'nowrap'
      }}
    >
      {progressText}
    </div>
  ) : title ? (
    // A title puts the label at the start and the percentage at the end
    <div
      key='completionPercentage'
      data-feathery-progress-title=''
      style={{
        width: '100%',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        gap: '8px',
        // Room between the title row and the bar
        ...(textPlacement === 'bottom'
          ? { marginTop: '10px' }
          : { marginBottom: '10px' })
      }}
    >
      <span style={{ minWidth: 0 }}>{title}</span>
      <span style={{ flexShrink: 0 }}>{progressText}</span>
    </div>
  ) : (
    <div
      key='completionPercentage'
      style={{ width: '100%', textAlign: 'center' }}
    >
      {progressText}
    </div>
  );
  if (textPlacement === 'top') {
    progressBarElements.unshift(completionPercentage);
  } else if (textPlacement === 'bottom') {
    progressBarElements.push(completionPercentage);
  }

  // When vertical with text beside the bar, switch to row layout
  const flexDirection =
    vertical && showText ? ('row' as const) : ('column' as const);

  return (
    <div
      {...containerProps}
      css={{
        ...containerProps.css,
        flexDirection
      }}
    >
      {children}
      {progressBarElements}
    </div>
  );
}

export default ProgressBarElement;
