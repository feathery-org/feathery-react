export interface SharedCodeInfo {
  id: string;
  key: string;
  code: string;
  valid: boolean;
  created_at: string;
  updated_at: string;
}

// A top-level declaration of a shared code module
export interface SharedCodeDeclaration {
  // Code that recreates the declaration, without any `export`
  code: string;
  // Indices of the module's other declarations it may read
  dependencies: number[];
  // Whether it awaits at the module's top level
  awaits: boolean;
}

export interface ExtractedSharedCodeInfo {
  key: string;
  // The module's declarations in source order
  declarations: SharedCodeDeclaration[];
  // Index of the declaration behind each exported name
  exports: Record<string, number>;
}
