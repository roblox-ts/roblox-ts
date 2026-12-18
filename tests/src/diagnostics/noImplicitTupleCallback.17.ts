declare function pair(): LuaTuple<[number, number]>;
declare function run<T>(...callbacks: Array<() => T>): T;
const callbacks = new Set([pair]);
run(...callbacks);
export {};
