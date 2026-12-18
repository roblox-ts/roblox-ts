type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
function first<T>(callbacks: ReadonlyArray<() => T>): T {
	return callbacks[0]();
}
const callbacks = [pair];
first(callbacks);
export {};
