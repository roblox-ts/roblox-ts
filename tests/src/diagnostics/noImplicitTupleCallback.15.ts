declare function pair(): LuaTuple<[number, number]>;
declare function run<T>(n: number, read: () => T): T;
const args = [pair] as const;
run(1, ...args);
export {};
