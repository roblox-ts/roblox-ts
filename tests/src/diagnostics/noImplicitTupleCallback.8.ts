type Pair = LuaTuple<[number, number]>;
declare function capture<T>(value: T): () => T;
declare const p: Pair;
const stored = capture(p);
new Array<() => Pair>().push(stored);
export {};
