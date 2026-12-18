type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: { tag: number } & { read: () => T }): T;
const box = { tag: 1, read: pair };
get(box);
export {};
