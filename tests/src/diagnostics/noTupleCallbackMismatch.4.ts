type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: { inner: { read: () => T } }): T;
const box = { inner: { read: pair } };
get(box);
export {};
