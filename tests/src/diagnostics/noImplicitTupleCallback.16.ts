declare function pair(): LuaTuple<[number, number]>;
declare function run<T>(...callbacks: Array<() => T>): T;
const callbacks = [pair];
run(...callbacks);
export {};
