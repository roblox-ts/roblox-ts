declare function pair(): LuaTuple<[number, number]>;
const args = [pair] as const;
[1].map(...args);
export {};
