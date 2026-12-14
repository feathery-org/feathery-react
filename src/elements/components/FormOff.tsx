import React from 'react';
import { FormClosedIcon } from './icons';
import { openTab } from '../../utils/browser';

export const FILLED_OUT = 'filled_out';
export const CLOSED = 'closed';
export const COLLAB_DIRECT_DISABLED = 'direct_submission_disabled';
export const COLLAB_COMPLETED = 'collab_completed';
export const NO_BUSINESS_EMAIL = 'no_business_email';
export const LINK_REQUIRED = 'link_required';
// For a form that failed to load, which is not closed: a reload may fix it
export const LOAD_FAILED_MESSAGE =
  "We couldn't load this form. Please refresh the page.";
const messages: any = {
  [FILLED_OUT]: 'You have successfully filled out the form.',
  [CLOSED]: "This form isn't currently collecting responses.",
  [COLLAB_COMPLETED]: 'Someone from your role has completed this task.',
  [COLLAB_DIRECT_DISABLED]:
    'Please access this form from a collaborative submission.',
  [NO_BUSINESS_EMAIL]:
    'Activate forms by adding an email from a company domain to your Feathery account',
  [LINK_REQUIRED]: 'Please open this form from your personal link.'
};

export default function FormOff({
  width = 400,
  reason = CLOSED,
  showCTA = true,
  message
}: {
  width?: number;
  reason?: string;
  showCTA?: boolean;
  message?: string;
}) {
  return (
    <div
      css={{
        width: '100%',
        height: '100%',
        minHeight: '50vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'white'
      }}
    >
      <FormClosedIcon width={width} />
      <div
        css={{
          maxWidth: `${width}px`,
          fontWeight: 600,
          fontSize: '26px',
          lineHeight: '32px',
          textAlign: 'center',
          margin: '50px 0'
        }}
      >
        {message || messages[reason]}
      </div>
      {showCTA && (
        <button
          css={{
            border: '1px solid #e2626e',
            color: '#e2626e',
            outline: 'none',
            backgroundColor: 'white',
            padding: '10px 20px',
            cursor: 'pointer',
            borderRadius: '10px',
            fontSize: '18px'
          }}
          onClick={() => openTab('https://feathery.io')}
        >
          Create a Feathery form
        </button>
      )}
    </div>
  );
}
