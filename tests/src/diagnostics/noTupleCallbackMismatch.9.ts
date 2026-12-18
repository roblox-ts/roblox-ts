type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: { read: () => T }): T;
const box: { tag: number } & { read: () => Pair } = { tag: 1, read: pair };
get(box);
export {};
