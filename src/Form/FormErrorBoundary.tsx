import React from 'react';
import FormOff, { LOAD_FAILED_MESSAGE } from '../elements/components/FormOff';

// A form that throws while rendering shows the load failure instead of an empty box
export default class FormErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Feathery: form failed to render', error);
  }

  render() {
    if (this.state.failed)
      return <FormOff message={LOAD_FAILED_MESSAGE} showCTA={false} />;
    return this.props.children;
  }
}
