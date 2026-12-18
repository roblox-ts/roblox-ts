type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
interface Box<T> {
	read(): T;
}
const source = {
	read() {
		return pair();
	},
};
const box: Box<Pair> = source;
export {};
