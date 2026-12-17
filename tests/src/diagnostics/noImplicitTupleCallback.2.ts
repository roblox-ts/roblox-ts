type Pair = LuaTuple<[number, number]>;
declare function capture<T>(v: T): () => T;
declare const p: Pair;
const read: () => Pair = capture(p);
export {};
