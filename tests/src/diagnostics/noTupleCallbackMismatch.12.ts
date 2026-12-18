type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: { kind: "raw"; read: () => Pair } | { kind: "generic"; read: () => T }): T;
const box = { kind: "generic" as const, read: pair };
get(box);
export {};
