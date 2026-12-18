type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function first<T>(callbacks: Array<() => T>): T;
const callbacks = [pair];
first([...callbacks]);
export {};
