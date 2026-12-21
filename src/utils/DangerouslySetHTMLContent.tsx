import React, { useEffect, useRef, useState } from 'react';
import { featheryDoc } from './browser';
import { removeCustomErrorHandler, setCustomErrorHandler } from './error';

// Allows running scripts in dangerous HTML
function DangerouslySetHtmlContent({
  html = '',
  createFragment,
  ...rest
}: any) {
  const divRef = useRef<any>(null);
  const isFirstRender = useRef(true);
  const [removeScriptHandler, setRemoveScriptHandler] = useState(false);

  useEffect(() => {
    if (!isFirstRender.current) return;
    isFirstRender.current = false;

    setCustomErrorHandler();
    // Create a 'tiny' document and parse the html string, unless the caller
    // builds the fragment itself
    const slotHtml = createFragment
      ? createFragment()
      : featheryDoc().createRange().createContextualFragment(html);
    divRef.current.innerHTML = ''; // Clear the container
    divRef.current.appendChild(slotHtml); // Append the new content
    setRemoveScriptHandler(true);
  }, [html, divRef]);

  useEffect(() => {
    if (removeScriptHandler) {
      // Remove error handler on next render. Only used to catch script errors
      // on first render
      removeCustomErrorHandler();
    }
  }, [removeScriptHandler]);

  return <div {...rest} ref={divRef} />;
}

export default DangerouslySetHtmlContent;
