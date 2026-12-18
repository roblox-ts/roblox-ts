type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function get<T>(box: { read: () => T }): T;
function choose(flag: boolean) {
	return flag ? { read: pair, a: 1 } : { read: pair, b: 2 };
}
get(choose(true));
export {};
