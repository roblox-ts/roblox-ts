type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(callbacks: Record<string, () => T>): T;
const callbacks: Record<string, () => Pair> = { read: pair };
get(callbacks);
export {};
