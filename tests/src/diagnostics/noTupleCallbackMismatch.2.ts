type Pair = LuaTuple<[number, number]>;
declare function capture<T>(v: T): () => T;
declare const p: Pair;
const source = { read: capture(p) };
const target: { read: () => Pair } = { ...source };
export {};
