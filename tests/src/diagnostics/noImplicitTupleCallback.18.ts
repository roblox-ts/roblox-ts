declare function pair(): LuaTuple<[number, number]>;
declare function run<T>(key: number, read: () => T): T;
const args = [1, pair] as const;
run(...args);
export {};
