declare function run<T>(read: () => T): T;
declare function pair(): LuaTuple<[number, number]>;
// prettier-ignore
run((pair));
export {};
