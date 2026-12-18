type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
interface Box<T> {
	read(): T;
}
class Concrete implements Box<Pair> {
	read() {
		return pair();
	}
}
export {};
