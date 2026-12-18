declare function pair(): LuaTuple<[number, number]>;
const args = [pair, pair()] as const;
[1].reduce(...args);
export {};
