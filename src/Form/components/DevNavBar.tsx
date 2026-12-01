import React, { useMemo, useState } from 'react';
import { getStepNavigation } from '../../utils/stepNavigation';
import {
  DiagonalArrowIcon,
  LeftChevronIcon,
  RightChevronIcon
} from '../../elements/components/icons';
import { noTextSelectStyles } from '../../elements/styles';
import { DEV_NAV_BAR_Z_INDEX } from '../../utils/styles';

const lightGrey = 'rgb(235, 239, 242)';

export default function DevNavBar({
  allSteps,
  curStep,
  changeStep,
  formName,
  visible = true,
  draft
}: any) {
  const [activeNav, setActiveNav] = useState('');
  const [isVisible, setIsVisible] = useState(visible);

  const { previous: prevStepKeys, next: nextStepKeys } = useMemo(
    () => getStepNavigation(allSteps, curStep),
    [curStep.id]
  );

  const navigate = (stepKey: any) => {
    setActiveNav('');
    changeStep(stepKey);
  };

  const stepSelector = useMemo(() => {
    if (!activeNav) return null;
    const isForward = activeNav === 'forward';
    const stepKeys = isForward ? nextStepKeys : prevStepKeys;
    return (
      <div
        css={{
          position: 'absolute',
          bottom: '-10px',
          maxHeight: '300px',
          width: '200px',
          backgroundColor: 'white',
          color: 'black',
          boxShadow: '0 4px 14px #00000040',
          borderRadius: '6px',
          overflowY: 'scroll',
          ...(isForward ? { left: '300px' } : { right: '300px' })
        }}
      >
        {stepKeys.map((key) => (
          <div
            key={key}
            css={{
              minHeight: '38px',
              borderBottom: `1px solid ${lightGrey}`,
              display: 'flex',
              alignItems: 'center',
              padding: '5px 15px',
              cursor: 'pointer',
              '&:hover': { backgroundColor: lightGrey }
            }}
            onClick={() => navigate(key)}
          >
            {key}
          </div>
        ))}
      </div>
    );
  }, [prevStepKeys, nextStepKeys, activeNav]);

  return isVisible ? (
    <>
      <div
        css={{
          zIndex: DEV_NAV_BAR_Z_INDEX,
          position: 'fixed',
          left: '0',
          top: '0',
          height: '55px',
          width: '100%',
          backgroundColor: 'white',
          boxShadow: '-3px 3px 4px #575c8214',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center'
        }}
      >
        <span
          css={{
            fontWeight: 700
          }}
        >
          <span
            css={{
              color: '#e2626e',
              paddingRight: '8px',
              borderRight: '2px solid #cfd4dd'
            }}
          >
            {formName}
          </span>
          <span
            css={{
              paddingLeft: '8px'
            }}
          >
            {draft ? 'Draft Preview' : 'Test Form'}
          </span>
        </span>
        <div
          css={{
            position: 'absolute',
            top: '12px',
            right: '16px',
            width: '32px',
            height: '32px',
            border: '1px solid #DBDFE8',
            boxSizing: 'border-box',
            boxShadow: '0px 1px 2px #2b364726',
            borderRadius: '6px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'white'
          }}
          onClick={() => setIsVisible(false)}
        >
          <DiagonalArrowIcon />
        </div>
      </div>
      <div
        css={{
          zIndex: DEV_NAV_BAR_Z_INDEX,
          position: 'fixed',
          bottom: '30px',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '288px',
          height: '56px',
          backgroundColor: 'white',
          borderRadius: '6px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          boxShadow: '0 4px 14px #00000040'
        }}
      >
        <div
          css={navArrowCSS}
          onClick={() => {
            if (prevStepKeys.length === 1) navigate(prevStepKeys[0]);
            else setActiveNav(activeNav === 'back' ? '' : 'back');
          }}
          style={{
            visibility: prevStepKeys.length === 0 ? 'hidden' : 'visible'
          }}
        >
          <LeftChevronIcon />
        </div>
        <span
          css={{ marginBottom: '4px', color: 'black', ...noTextSelectStyles }}
        >
          {curStep.key}
        </span>
        <div
          css={navArrowCSS}
          onClick={() => {
            if (nextStepKeys.length === 1) navigate(nextStepKeys[0]);
            else setActiveNav(activeNav === 'forward' ? '' : 'forward');
          }}
          style={{
            visibility: nextStepKeys.length === 0 ? 'hidden' : 'visible'
          }}
        >
          <RightChevronIcon />
        </div>
        {stepSelector}
      </div>
    </>
  ) : (
    <div
      css={{
        zIndex: DEV_NAV_BAR_Z_INDEX,
        position: 'fixed',
        top: '0',
        backgroundColor: '#e2626e',
        // Specific values required for this to be the same height as the Preview header
        right: '-2px',
        width: '108px',
        height: '52px',
        transform: 'rotate(45deg) translate(4px,-42px)',
        boxShadow: '-3px 3px 4px #575c8214',
        cursor: 'pointer'
      }}
      onClick={() => setIsVisible(true)}
    >
      <div
        css={{
          transform: 'rotate(135deg)',
          position: 'fixed',
          right: '28px',
          bottom: '4px'
        }}
      >
        <DiagonalArrowIcon color='white' />
      </div>
    </div>
  );
}

const navArrowCSS = {
  width: '32px',
  height: '32px',
  margin: '8px',
  borderRadius: '6px',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  '&:hover': { backgroundColor: lightGrey }
};
