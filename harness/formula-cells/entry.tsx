// Harness entry: the real DocxEditor with bindings on, opened on the costs
// fixture, so editable formula cells can be tried without a form or backend.
// Not part of the package build.

import React from 'react';
import { createRoot } from 'react-dom/client';
import DocxEditor from '../../src/elements/components/DocxEditor';
import { featheryDoc } from '../../src/utils/browser';
import { buildCostsFixture } from '../../src/elements/components/DocxEditor/bindings/core/tests/fixtures/costsFixture';

// Feathery's init() normally sets this up; the editor loads Syncfusion through it.
(globalThis as any).scriptjsLoadPromise = import('scriptjs');

const sfdt = JSON.stringify(buildCostsFixture());

createRoot(featheryDoc().getElementById('root') as HTMLElement).render(
  <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
    <DocxEditor
      source={{ sfdt }}
      fileName='proposal'
      bindings={{ enabled: true }}
      onSave={() => undefined}
    />
  </div>
);
