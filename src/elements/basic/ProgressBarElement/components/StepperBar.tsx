import React from 'react';
import { getCompletedStepKeys } from '../../../../utils/init';
import {
  isStepperStepCompleted,
  isStepperStepReachable,
  isStepperStepVisible
} from '../../../../utils/stepper';
import { hex } from './color';

const DEFAULT_CIRCLE_SIZE = 28;
const VERTICAL_CONNECTOR_GAP = 4;
const DEFAULT_INACTIVE_COLOR = '#e9ecef';
const DEFAULT_INACTIVE_TEXT_COLOR = '#888';

type StepConfig = {
  label: string;
  step_key: string;
  visibility_field_key?: string;
  visibility_condition?: '' | 'show' | 'hide';
  also_active_step_keys?: string[];
};

// Steps an entry stays current on besides its own
const coveredStepKeys = (config: StepConfig) =>
  config.also_active_step_keys ?? [];

// Builder style overrides for the stepper; colors are hex without '#'
export type StepperStyle = {
  circleSize?: number;
  inactiveColor?: string;
  inactiveTextColor?: string;
  activeLabelColor?: string;
  activeLabelWeight?: number;
};

function StepperBar({
  styles,
  stepConfigs,
  stepKey,
  textPlacement = 'bottom',
  onStepClick,
  pendingStepKey,
  allowAllNavigation = false,
  resetCompletionOnBack = false,
  vertical = false,
  style,
  stepperStyle = {}
}: {
  styles: any;
  stepConfigs: StepConfig[];
  stepKey?: string;
  textPlacement?: string;
  onStepClick?: (config: StepConfig) => void;
  // Step whose navigation is in progress. It shows a spinner and no step can
  // be clicked until it finishes.
  pendingStepKey?: string;
  allowAllNavigation?: boolean;
  resetCompletionOnBack?: boolean;
  vertical?: boolean;
  style?: React.CSSProperties;
  stepperStyle?: StepperStyle;
}) {
  const CIRCLE_SIZE = stepperStyle.circleSize || DEFAULT_CIRCLE_SIZE;
  // The checkmark and spinner scale with the circle (14px at the default 28)
  const ICON_SIZE = Math.round(CIRCLE_SIZE / 2);
  const inactiveColor =
    hex(stepperStyle.inactiveColor) ?? DEFAULT_INACTIVE_COLOR;
  const inactiveTextColor =
    hex(stepperStyle.inactiveTextColor) ?? DEFAULT_INACTIVE_TEXT_COLOR;
  const barStyles = styles.getTarget('bar');
  const labelStyles = styles.getTarget('barContainer');
  const showLabels = textPlacement !== 'none';
  const visibleStepConfigs = stepConfigs.filter(isStepperStepVisible);
  const steps = visibleStepConfigs.map((s) => s.label);
  // An entry for the step itself wins over one that only covers it
  const findActiveStep = () => {
    if (!stepKey) return 0;
    const own = visibleStepConfigs.findIndex((s) => s.step_key === stepKey);
    if (own >= 0) return own;
    // An entry can span several steps, e.g. every page of a section
    return Math.max(
      0,
      visibleStepConfigs.findIndex((s) => coveredStepKeys(s).includes(stepKey))
    );
  };
  const activeStep = findActiveStep();

  const completedStepKeys = getCompletedStepKeys();

  // Connectors track progress to the active step: fill every connector
  // leading up to the active step, regardless of which steps were
  // completed vs skipped by navigation.
  const connectorStyle = (segmentIndex: number) =>
    segmentIndex < activeStep ? barStyles : { backgroundColor: inactiveColor };

  // Halo around the active step's circle so it reads as the current step even
  // though it shares the filled bar color with completed steps.
  const activeRingColor = barStyles.backgroundColor ?? '#888';
  const circleStyleFor = (isCompleted: boolean, isActive: boolean) => {
    if (isActive)
      return {
        ...barStyles,
        color: '#fff',
        boxShadow: `0 0 0 2px #fff, 0 0 0 4px ${activeRingColor}`
      };
    if (isCompleted) return { ...barStyles, color: '#fff' };
    return { backgroundColor: inactiveColor, color: inactiveTextColor };
  };

  // The current step's label color and weight overrides
  const activeLabelCss = (isActive: boolean) => ({
    ...(isActive && stepperStyle.activeLabelColor
      ? { color: hex(stepperStyle.activeLabelColor) }
      : {}),
    ...(isActive && stepperStyle.activeLabelWeight
      ? { fontWeight: stepperStyle.activeLabelWeight }
      : {})
  });

  const pendingSpinner = (
    <div
      aria-label='Loading'
      role='status'
      css={{
        width: `${ICON_SIZE}px`,
        height: `${ICON_SIZE}px`,
        borderRadius: '50%',
        border: '2px solid currentColor',
        borderTopColor: 'transparent',
        boxSizing: 'border-box',
        animation: 'feathery-stepper-spin 0.8s linear infinite',
        '@keyframes feathery-stepper-spin': {
          to: { transform: 'rotate(360deg)' }
        }
      }}
    />
  );

  const circleContent = (
    isCompleted: boolean,
    isPending: boolean,
    index: number
  ) =>
    isPending ? (
      pendingSpinner
    ) : isCompleted ? (
      <svg
        width={ICON_SIZE}
        height={ICON_SIZE}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth='2.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      >
        <polyline points='20 6 9 17 4 12' />
      </svg>
    ) : (
      index + 1
    );

  const renderCircle = (index: number) => {
    const isActive = index === activeStep;
    const sKey = visibleStepConfigs?.[index]?.step_key;
    // Only submitted steps are done; a step skipped past without submitting
    // stays undone. Also drives clickability via isStepperStepReachable below,
    // so with resetCompletionOnBack on a step ahead of the cursor can't be
    // jumped to either.
    const isCompleted = isStepperStepCompleted(
      !!sKey && completedStepKeys.has(sKey),
      index,
      activeStep,
      resetCompletionOnBack
    );
    // With all-step navigation on, any step other than the current one is
    // clickable; otherwise only completed (already-visited) steps are.
    const isPending = !!sKey && sKey === pendingStepKey;
    const isClickable =
      !!onStepClick &&
      !!sKey &&
      !pendingStepKey &&
      isStepperStepReachable(isActive, allowAllNavigation, isCompleted);

    return (
      <div
        css={{
          width: `${CIRCLE_SIZE}px`,
          height: `${CIRCLE_SIZE}px`,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: `${Math.round(CIRCLE_SIZE * 0.46)}px`,
          fontWeight: 600,
          flexShrink: 0,
          cursor: isClickable ? 'pointer' : 'default',
          transition: 'opacity 0.15s ease',
          '&:hover': isClickable ? { opacity: 0.7 } : {},
          ...circleStyleFor(isCompleted, isActive)
        }}
        onClick={
          isClickable ? () => onStepClick(visibleStepConfigs[index]) : undefined
        }
      >
        {circleContent(isCompleted && !isActive, isPending, index)}
      </div>
    );
  };

  const renderVerticalNodes = () =>
    steps.map((_, index) => {
      const isLast = index === steps.length - 1;
      return (
        <React.Fragment key={index}>
          {renderCircle(index)}
          {!isLast && (
            <div
              css={{
                width: '2px',
                flex: 1,
                marginTop: `${VERTICAL_CONNECTOR_GAP}px`,
                marginBottom: `${VERTICAL_CONNECTOR_GAP}px`,
                ...connectorStyle(index)
              }}
            />
          )}
        </React.Fragment>
      );
    });

  const renderVerticalLabelItems = () =>
    steps.map((label, index) => {
      const isLast = index === steps.length - 1;
      const isActive = index === activeStep;
      return (
        <React.Fragment key={index}>
          <div
            style={{
              height: `${CIRCLE_SIZE}px`,
              display: 'flex',
              alignItems: 'center',
              flexShrink: 0
            }}
          >
            <span
              css={{
                fontSize: '12px',
                whiteSpace: 'nowrap',
                ...labelStyles,
                ...activeLabelCss(isActive)
              }}
            >
              {label}
            </span>
          </div>
          {!isLast && (
            <div
              style={{
                flex: 1,
                marginTop: `${VERTICAL_CONNECTOR_GAP}px`,
                marginBottom: `${VERTICAL_CONNECTOR_GAP}px`
              }}
            />
          )}
        </React.Fragment>
      );
    });

  // Limit each step column to one equal share so long labels can wrap.
  const horizontalStepMaxWidth = `calc(100% / ${Math.max(steps.length, 1)})`;
  // Odd tracks hold the steps. The tracks between them stretch for connectors.
  const horizontalGridColumns =
    steps.length <= 1
      ? 'minmax(0, 1fr)'
      : steps
          .flatMap((_, index) => [
            `fit-content(${horizontalStepMaxWidth})`,
            ...(index < steps.length - 1 ? ['minmax(0, 1fr)'] : [])
          ])
          .join(' ');
  const renderHorizontalStepper = (labelsOnTop: boolean) => {
    const labelRow = labelsOnTop ? 1 : 2;
    const nodeRow = labelsOnTop && showLabels ? 2 : 1;
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: horizontalGridColumns,
          gridTemplateRows: showLabels
            ? labelsOnTop
              ? `auto ${CIRCLE_SIZE}px`
              : `${CIRCLE_SIZE}px auto`
            : `${CIRCLE_SIZE}px`,
          rowGap: showLabels ? '6px' : '0',
          alignItems: 'center',
          width: '100%'
        }}
      >
        {steps.map((label, index) => {
          const stepColumn = index * 2 + 1;
          const isLast = index === steps.length - 1;
          return (
            <React.Fragment key={index}>
              {showLabels && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'center',
                    minWidth: 0,
                    gridColumn: stepColumn,
                    gridRow: labelRow
                  }}
                >
                  <span
                    css={{
                      fontSize: '12px',
                      ...labelStyles,
                      ...activeLabelCss(index === activeStep),
                      minWidth: 0,
                      maxWidth: '100%',
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      textAlign: 'center'
                    }}
                  >
                    {label}
                  </span>
                </div>
              )}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `minmax(0, 1fr) ${CIRCLE_SIZE}px minmax(0, 1fr)`,
                  alignItems: 'center',
                  minWidth: 0,
                  gridColumn: stepColumn,
                  gridRow: nodeRow
                }}
              >
                {!index ? null : (
                  <div
                    css={{
                      gridColumn: 1,
                      height: '2px',
                      ...connectorStyle(index - 1)
                    }}
                  />
                )}
                <div
                  style={{
                    gridColumn: 2,
                    position: 'relative',
                    zIndex: 1
                  }}
                >
                  {renderCircle(index)}
                </div>
                {!isLast && (
                  <div
                    css={{
                      gridColumn: 3,
                      height: '2px',
                      ...connectorStyle(index)
                    }}
                  />
                )}
              </div>
              {!isLast && (
                <div
                  css={{
                    height: '2px',
                    alignSelf: 'center',
                    gridColumn: stepColumn + 1,
                    gridRow: nodeRow,
                    ...connectorStyle(index)
                  }}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  if (vertical) {
    // textPlacement 'bottom' → labels on left, 'top' → labels on right
    const labelsOnLeft = textPlacement === 'bottom';

    return (
      <div
        style={{
          display: 'flex',
          flexDirection: labelsOnLeft ? 'row-reverse' : 'row',
          height: '100%',
          gap: showLabels ? '10px' : '0',
          ...style
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            width: `${CIRCLE_SIZE}px`
          }}
        >
          {renderVerticalNodes()}
        </div>
        {showLabels && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minWidth: 0
            }}
          >
            {renderVerticalLabelItems()}
          </div>
        )}
      </div>
    );
  }

  // Horizontal layout
  const labelsOnTop = textPlacement === 'top';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
      {renderHorizontalStepper(labelsOnTop)}
    </div>
  );
}

export default StepperBar;
