type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: false | { read: () => T }): T;
declare const box: false | { read: () => Pair };
get(box);
export {};
