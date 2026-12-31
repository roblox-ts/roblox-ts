import { DiagnosticFactory, errors, getDiagnosticId } from "Shared/diagnostics";
import { DiagnosticError } from "Shared/errors/DiagnosticError";

import { createTestProject } from "./createTestProject";

const project = createTestProject();
const prelude = `
	type Row = [number, number];
	type Pair = LuaTuple<Row>;
	function pair(): Pair { return $tuple(7, 8); }
	function capture<T>(value: T) { return () => value; }
`;

it("awaits multiple results directly and stores them as a table", () => {
	const output = project.compileSource(`${prelude}
		const produce = async () => pair();
		async function forward() { return produce(); }
		async function read(row: Promise<Row>) {
			const [a, b] = await produce();
			const saved = await produce() as Row;
			const single = await row;
			const direct = await pair();
			print(...await produce());
			return await forward();
		}
	`);

	expect(output).toMatchSnapshot();
});

it("keeps scalar awaits single-valued in expanding positions", () => {
	const output = project.compileSource(`
		const fromCall = async (p: Promise<number>) => p.expect();
		async function read(p: Promise<number>) {
			await p;
			const n = await p;
			const sum = n + await p;
			const mask = n | await p;
			const last = (print(), await p);
			const max = math.max(1, await p);
			const values = [n, await p];
			print((await p));
			return await p;
		}
	`);

	expect(output).toMatchSnapshot();
});

it("captures a stored call once and forwards multiple returns directly", () => {
	const output = project.compileSource(`${prelude}
		function forward(): Pair { return (pair()); }
		function toRow(): Row { return pair(); }
		const row = capture<Row>(pair())();
		const [a, b] = pair();
		let x: number, y: number;
		[x, y] = (pair());
		print(...pair());
		const [] = pair();
		[] = pair();
		const literal = new Map([[1, 2]]);
		const computed = new Map([pair()]);
		identity(pair());
		print(...([7] as LuaTuple<[number]>));
	`);

	expect(output).toMatchSnapshot();
});

it("captures stored constructor results and uses multiple returns directly", () => {
	const output = project.compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare const C: new (n: number) => Pair;
		interface Box<T> { read: new () => T }
		declare const box: Box<Pair>;
		declare const Row: new (n: number) => [number, number];
		function forward(): Pair { return new C(25); }
		let [a, b] = new C(25);
		[a, b] = new C(35);
		const second = new C(45)[1];
		const stored = new C(55);
		print(...new C(65));
		[a, b] = new box.read();
		const [x, y] = new Row(75);
	`);

	expect(output).toMatchSnapshot();
});

it("forwards inferred LuaTuple unions directly with or without an alias", () => {
	const compile = (result: string) =>
		project.compileSource(`
		type Maybe = LuaTuple<[] | [number, number]>;
		type Read<X, T extends unknown[]> = (x: X) => LuaTuple<T>;
		function read(x: number): ${result} { return $tuple(x, 8); }
		function forward<T extends unknown[]>(fn: Read<number, T>): LuaTuple<T> { return fn(7); }
		print(select("#", ...forward(read)));
		print(select("#", ...pcall(read, 7)));
	`);

	const output = compile("Maybe");
	expect(output).toEqual(compile("LuaTuple<[] | [number, number]>"));
	expect(output).toMatchSnapshot();
});

it("bounds the expansion of recursive generic results", () => {
	const output = project.compileSource(`
		function create<T>(value: T) {
			const child = { read: () => value };
			return { left: child, right: child, next: () => create([value]) };
		}

		const obj = create(1);

		type List<T> = List<[T]>[];
		declare function list<T>(value: T): List<T>;
		const items = list(1);
	`);
	expect(output).toMatchSnapshot();
});

it("checks the constructor independently of a method call signature", () => {
	const output = project.compileSource(`
		interface Both {
			(this: object): number;
			new (): [number, number];
		}
		declare const both: Both;
		const C: new () => [number, number] = both;
		new C();
	`);

	expect(output).toMatchSnapshot();
});

function expectDiagnostic(source: string, expected: DiagnosticFactory) {
	try {
		project.compileSource(prelude + source);
		throw new Error("Expected a LuaTuple diagnostic");
	} catch (error) {
		if (!(error instanceof DiagnosticError)) {
			throw error;
		}
		expect(error.diagnostics.map(getDiagnosticId)).toEqual([expected.id]);
	}
}

it.each([
	["an inferred type argument", "capture(pair());"],
	["an explicit type argument", "capture<Pair>(pair());"],
	["a specialized function", "const fn = capture<Pair>;"],
	["an array constraint", "function hold<T extends number[]>(v: T) { return v; } hold(pair());"],
	[
		"a tuple callback sharing its type parameter with stored data",
		`
		type Maybe = LuaTuple<[] | Row>;
		function read(): Maybe { return pair(); }
		function run<T extends unknown[]>(fn: () => LuaTuple<T>, value: T) { return fn(); }
		run(read, read());
		`,
	],
	[
		"a tuple callback sharing its type parameter with an ordinary callback",
		`
		type Maybe = LuaTuple<[] | Row>;
		function read(): Maybe { return pair(); }
		function run<T extends unknown[]>(fn: () => LuaTuple<T>, other: () => T) { return fn(); }
		run(read, read);
		`,
	],
	[
		"a tuple callback that also accepts its type parameter as data",
		`
		type Read<T extends unknown[]> = (value: T) => LuaTuple<T>;
		function run<T extends unknown[]>(fn: Read<T>) {}
		run<Pair>(pair);
		`,
	],
	[
		"a single-value consumer on one member of a callable union",
		`
		interface Reader<T extends unknown[]> {
			(): LuaTuple<T>;
			send: (fn: () => T) => number;
		}
		declare const read: Reader<Pair>;
		function run<T extends unknown[]>(fn: Reader<T> | (() => LuaTuple<T>)) {
			const row: T = fn();
			return "send" in fn ? fn.send(() => row) : 0;
		}
		run<Pair>(read);
		`,
	],
	[
		"two specializations of a callable with a stored result",
		`
		interface Reader<T extends unknown[], K> {
			(): LuaTuple<T>;
			kind: K;
			get: () => T;
		}
		declare const read: Reader<Pair, "one">;
		function run<T extends unknown[]>(fn: Reader<T, "one"> | Reader<T, "two">) {
			return fn.get()[1];
		}
		run<Pair>(read);
		`,
	],
	["a specialized constructor", "class Box<T> { constructor(public value: T) {} } export const C = Box<Pair>;"],
	[
		"a specialized lookup signature",
		`
		type Read<T> = () => T;
		type Get<T, K extends keyof T> = Read<T[K]>;
		function make<T, K extends keyof T>(v: T, k: K): Get<T, K> { return () => v[k]; }
		export const read = make({ p: pair() }, "p");
		`,
	],
	[
		"a stored generic inside multiple returns",
		`
		interface Box<T> { read(): T }
		declare function make<T>(value: T): LuaTuple<[Box<T>]>;
		function bind<T, K extends keyof T>(v: T, k: K) { return make(v[k]); }
		const [box] = bind({ p: pair() }, "p");
		`,
	],
	[
		"a projected callback after a sibling uses the same factory",
		`
		function read<T, K extends keyof T>(v: T, k: K) { return () => v[k]; }
		function make<T, A extends keyof T, B extends keyof T>(v: T, a: A, b: B) {
			return { one: read(v, a), two: read(v, b) };
		}
		export const api = make({ p: pair(), n: 1 }, "n", "p");
		`,
	],
	[
		"an alias with a projected type argument",
		`
		interface Box<T> { read(): T }
		type Api<T, K extends keyof T> = Box<Box<T[K]>>;
		declare function make<T, K extends keyof T>(v: T, key: K): Api<T, K>;
		const box = make({ p: pair() }, "p");
		`,
	],
	[
		"an exported callback extracted from a generic interface",
		`
		interface Api<T, K extends keyof T> { read: () => T[K] }
		declare const api: Api<{ p: Pair }, "p">;
		export const { read: get } = api;
		`,
	],
	[
		"a projected callback in a discriminated union",
		`
		function make<T, K extends keyof T>(v: T, k: K, ok: boolean) {
			if (ok) { return { ok: true as const, read: () => v[k] }; }
			return { ok: false as const };
		}
		export const api = make({ p: pair() }, "p", true);
		`,
	],
	["a constructor", "class Box<T> { constructor(public value: T) {} } new Box(pair());"],
	["a default constructor", "class Box<T> { value?: T; } new Box<Pair>();"],
	["a native handler", "xpcall(() => 1, pair);"],
	["an array map", "[1].map(pair);"],
	["a filtered map", "[1].mapFiltered(() => pair());"],
	["a reducer", "[pair()].reduce((a, b) => a);"],
	["a callback constraint", "function read<F extends () => Row>(f: F) { return f(); } read(pair);"],
	[
		"a generic promise whose awaited result becomes a tuple",
		"async function via<P extends Promise<unknown>>(p: P) { return await p; } declare const p: Promise<Pair>; via(p);",
	],
	[
		"a generic async result",
		"async function read<T>(p: Promise<T>) { return await p; } declare const p: Promise<Pair>; read(p);",
	],
	[
		"a projected callback",
		`
		function get<T, K extends keyof T>(obj: T, k: K) { return { child: { read: () => obj[k] } }; }
		export const api = get({ p: pair() }, "p");
		`,
	],
	[
		"an optional callback",
		`
		function get<T, K extends keyof T>(obj: T, k: K) { return { read: true ? () => obj[k] : undefined }; }
		export const api = get({ p: pair() }, "p");
		`,
	],
])("rejects %s", (_, source) => {
	expectDiagnostic(source, errors.noLuaTupleTypeArgument);
});

it("allows mapped spreads of the original elements and rejects maps that store callbacks", () => {
	const code = `
		type Many = LuaTuple<Row | [number, number, number]>;
		type MapRow<A extends number[], V> = { [K in keyof A]: V };
		function read(): Many { return pair(); }
	`;
	const output = project.compileSource(
		prelude +
			code +
			`
		declare function copy<T extends number[]>(fn: () => LuaTuple<T>): LuaTuple<[...MapRow<T, T[number]>]>;
		print(select("#", ...copy(read)));
	`,
	);
	expect(output).toContain('select("#", copy(read))');

	expectDiagnostic(
		code +
			`
			declare function store<T extends number[]>(fn: () => LuaTuple<T>): LuaTuple<[...MapRow<T, () => T>]>;
			store(read);
		`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each([
	["a conditional spread", "T extends number[] ? [() => T] : never"],
	["a mapped spread", "{ [K in keyof U]: () => T }"],
	["a conditional first slot", '{ [K in keyof T]: K extends "0" ? () => T : T[number] }'],
	["a nested callback", "T extends number[] ? [() => LuaTuple<[() => T]>] : never"],
	["a callback property", "T extends number[] ? [{ read: () => T }] : never"],
])("rejects a stored row exposed through %s", (_, spread) => {
	expectDiagnostic(
		`
		type Maybe = LuaTuple<[] | Row>;
		function read(): Maybe { return pair(); }
		declare function wrap<T extends number[], U extends [number]>(
			fn: () => LuaTuple<T>, slots: U
		): LuaTuple<[true, ...(${spread})]>;
		wrap(read, [1]);
		`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each([
	[
		"the receiver",
		`
		function run<T extends unknown[]>(this: Sink<T>, fn: () => LuaTuple<T>) {
			const value: T = fn();
			return this.send(() => value);
		}
		const obj = { run, send };
		obj.run(read);
		`,
	],
	[
		"another type parameter's constraint",
		`
		function run<T extends unknown[], C extends Sink<T>>(fn: () => LuaTuple<T>, sink: C) {
			const value: T = fn();
			return sink.send(() => value);
		}
		run(read, { send });
		`,
	],
	[
		"a returned function's receiver",
		`
		function make<T extends unknown[]>(fn: () => LuaTuple<T>) {
			const value: T = fn();
			return function (this: Sink<T>): LuaTuple<T> {
				this.send(() => value);
				return fn();
			};
		}
		const obj = { run: make(read), send };
		obj.run();
		`,
	],
])("rejects a stored callback passed through %s", (_, code) => {
	expectDiagnostic(
		`
		type Maybe = LuaTuple<[] | Row>;
		type Sink<T> = { send: (load: () => T) => number };
		function read(): Maybe { return pair(); }
		function send(load: () => Maybe) { return select("#", ...load()); }
		${code}
		`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each([
	["get(): T", "fn.get()"],
	["[key: string]: () => T", 'fn["get"]()'],
	["[key: number]: () => T", "fn[1]()"],
])("rejects a tuple callback with a single-value member %s", (member, call) => {
	expectDiagnostic(
		`
		interface Read<T extends unknown[]> { (): LuaTuple<T>; ${member} }
		declare const read: Read<Pair>;
		function run<T extends unknown[]>(fn: Read<T>) { return ${call}[1]; }
		run<Pair>(read);
		`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each(["() => value", "send", "$tuple(send)"])("rejects a stored tuple escaping through %s", result => {
	expectDiagnostic(
		`
		function store<T extends unknown[]>(fn: () => LuaTuple<T>) {
			const value: T = fn();
			const send = (consume: (read: () => T) => number) => consume(() => value);
			return ${result};
		}
		store<Pair>(pair);
		`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each([
	["a method call", "read(): T", "print((api.read())[1]);"],
	["a constructor call", "read: new () => T", "new api.read();"],
	["a grouped computed call", "read(): T", "print(((api[name])())[1]);"],
	["a default binding", "read?: () => T", "export const { read: get = pair } = api;"],
	["a computed binding", "read?: () => T", "export const { [name]: get } = api;"],
])("checks inherited lookup types in %s", (_, member, use) => {
	expectDiagnostic(
		`
		interface Box<T> { ${member} }
		interface Api<T, K extends keyof T> extends Box<T[K]> {}
		declare const api: Api<{ p: Pair }, "p">;
		const name = "read";
		${use}
	`,
		errors.noLuaTupleTypeArgument,
	);
});

it.each([
	["a widened async callback", "const read: () => Promise<Row> = async () => pair();"],
	["an implicitly specialized parameter", "function show<T>(v: T) { print(v); } const fn: (v: Pair) => void = show;"],
	["a specialized generic with a narrower type parameter", "const fn: <T extends Pair>(p: T) => () => T = capture;"],
	[
		"an implicitly specialized constructor",
		`
		class Box<T> { constructor(public value: T) {} }
		const C: new (value: Pair) => { value: Pair } = Box;
		`,
	],
	[
		"an optional generic constructor",
		`
		class Box<T> {
			constructor(private value: T) {}
			read() { return this.value; }
		}
		declare function load(): typeof Box | undefined;
		const C: (new (value: Pair) => { read(): Pair }) | undefined = load();
		`,
	],
	[
		"a constructor with a separate call signature",
		"interface Both { (): Row; new (): Pair } declare const both: Both; const C: new () => Row = both;",
	],
	["a callback returning multiple values", "[1].map<Row>(pair);"],
	["a mismatched satisfies check", "const fn = pair satisfies () => Row;"],
	["a grouped callback only once", "const fn: () => Row = ((pair));"],
	["an overloaded callback", "interface Read { (): Row; (s: string): Pair } const f: Read = pair;"],
	[
		"inferred callbacks from different return statements",
		`
		function read(): Row { return [3, 4]; }
		function choose(first: boolean) {
			if (first) { return pair; }
			return read;
		}
		`,
	],
	[
		"an overloaded callback parameter",
		`
		function show(fn: () => Pair): number;
		function show(fn: () => Row): number { return fn()[1]; }
		print(show(pair));
		`,
	],
	["an inferred callback array", "const fns = [pair, (): Row => pair()];"],
	["a conditional callback", "const fn = true as boolean ? pair : (): Row => pair();"],
	["a returned callback", "const fn: (p: Pair) => () => Pair = capture;"],
	[
		"a callback factory",
		`
		function box<T>(p: T) { return { read: () => p }; }
		const fn: (p: Pair) => { read: () => Pair } = box;
		`,
	],
	["an overload", "function read(): Pair; function read(): Row { return pair(); }"],
	["an overloaded factory", "function get(v: Pair): () => Pair; function get<T>(v: T) { return () => v; }"],
])("rejects %s", (_, source) => {
	expectDiagnostic(source, errors.noLuaTupleCallback);
});

it.each([
	["a promise", "declare const p: Promise<Pair>; const q: Promise<Row> = p;"],
	["an optional promise", "declare const p: Promise<Pair> | undefined; const q: Promise<Row> | undefined = p;"],
	["an async return", "async function read(p: Promise<Pair>): Promise<Row> { return p; }"],
])("rejects widening %s to a promise of a table", (_, source) => {
	expectDiagnostic(source, errors.noPromiseTupleWidening);
});

it("keeps the tuple convention for constrained generics and whole-promise forwarding", () => {
	project.compileSource(`${prelude}
		declare const p: Promise<Pair>;
		function forward<P extends Promise<unknown>>(value: P) { return value; }
		async function read<T extends Pair>(value: Promise<T>) { return await value; }
		const pairPromise = read(forward(p));
		const opaque: Promise<unknown> = p;
	`);
});

it.each([
	["an async function", "const read = async () => $tuple(Promise.resolve(7), 8);"],
	["a generic call", "declare function read<T>(p: T): Promise<LuaTuple<[T, number]>>; read(Promise.resolve(7));"],
	["a union", "const read = async (p: Promise<number> | number) => $tuple(p, 8);"],
])("rejects a promise in the first tuple slot of %s", (_, source) => {
	expectDiagnostic(source, errors.noPromiseFirstLuaTuple);
});

it.each([
	[
		"a tuple or promise returned together",
		"async function read(p: Pair | Promise<Pair>): Promise<Pair> { return p; }",
	],
	["a mixed async return", "async function read(): Promise<Pair | undefined> { return pair(); }"],
	["a mixed awaited result", "async function read(p: Promise<Pair | undefined>) { const value = await p; }"],
	["a mixed return", "function read(): Pair | undefined { return pair(); }"],
	["an external mixed return", "declare function read(): Pair | undefined; read();"],
	["a mixed constructor return", "declare const C: new () => Pair | undefined; new C();"],
])("rejects %s", (_, source) => {
	expectDiagnostic(source, errors.noMixedLuaTupleReturn);
});
