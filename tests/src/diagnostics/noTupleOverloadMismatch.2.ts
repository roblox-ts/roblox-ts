type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(fn: { (): T; (key: number): Pair }): T;
get(() => pair());
export {};
