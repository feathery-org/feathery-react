let generation = 0;

export const sessionGeneration = (): number => generation;

export const startSessionGeneration = (): number => ++generation;

export const neverSettles = <T = never>(): Promise<T> =>
  new Promise<T>(() => {});
