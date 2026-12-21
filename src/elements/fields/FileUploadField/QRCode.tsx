import React, { useEffect, useState } from 'react';
import { qrModulePath, qrPixelSize } from './phoneCapture';

type Matrix = { path: string; size: number };

// Loaded on first use like the SDK's other optional libraries. A failed load
// is forgotten so the next code tries again.
let qrLib: Promise<any> | null = null;
const loadQrLib = () => {
  if (!qrLib) {
    qrLib = import(
      /* webpackChunkName: "qrcode-generator" */ 'qrcode-generator'
    ).catch((error) => {
      qrLib = null;
      throw error;
    });
  }
  return qrLib;
};

async function buildMatrix(value: string): Promise<Matrix> {
  const mod: any = await loadQrLib();
  const qrcode = mod.default ?? mod;
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  return qrModulePath(qr.getModuleCount(), (row, col) => qr.isDark(row, col));
}

export default function QRCode({
  value,
  size
}: {
  value: string;
  /** The largest side in pixels the code can take */
  size: number;
}) {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setMatrix(null);
    setFailed(false);
    buildMatrix(value)
      .then((built) => {
        if (live) setMatrix(built);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [value]);

  if (failed) {
    return (
      <div
        css={{
          width: size,
          maxHeight: size,
          overflowY: 'auto',
          fontSize: '13px'
        }}
      >
        <div>Couldn&apos;t draw the code. Open this link on your phone:</div>
        <div
          css={{
            marginTop: '8px',
            userSelect: 'all',
            wordBreak: 'break-all',
            fontWeight: 600
          }}
        >
          {value}
        </div>
      </div>
    );
  }
  if (!matrix) return <div css={{ width: size, height: size }} />;
  // `size` is the most room there is; each module gets whole pixels within it
  const side = qrPixelSize(size, matrix.size);
  return (
    <svg
      viewBox={`0 0 ${matrix.size} ${matrix.size}`}
      width={side}
      height={side}
      role='img'
      aria-label='QR code'
    >
      <path d={matrix.path} fill='currentColor' shapeRendering='crispEdges' />
    </svg>
  );
}
