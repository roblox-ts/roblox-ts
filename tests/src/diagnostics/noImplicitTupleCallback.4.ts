type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function capture<T>(v: T): () => T;
declare const flag: boolean;
const read = flag ? pair : capture(pair());
export {};
