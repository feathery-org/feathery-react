import { installGlobals } from './define';
import { loadDefinition, loadDefinitionFromCode } from './loader';
import { ElementHost } from './ElementHost';
import { resolveProperties } from './resolve';
import { compilePartStyles, scopeDefinitionCss } from './styles';
import { mountElementFrame } from './frame';

/** The runtime for versioned, author-defined elements. */
export const ElementRuntime = {
  installGlobals,
  loadDefinition,
  loadDefinitionFromCode,
  ElementHost,
  resolveProperties,
  compilePartStyles,
  scopeDefinitionCss,
  mountElementFrame
};

export type {
  ElementManifest,
  PropertyDef,
  ElementInstanceData,
  ElementHostProps,
  LoadedElement,
  ElementFrameMessage
} from './contract';
