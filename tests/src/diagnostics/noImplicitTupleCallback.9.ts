type Pair = LuaTuple<[number, number]>;
declare function capture<T>(value: T): () => T;
declare const p: Pair;
const stored = capture(p);
new Map<number, () => Pair>().set(1, stored);
export {};
